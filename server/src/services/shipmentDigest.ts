import { and, eq, ne } from "drizzle-orm";
import { db } from "../config/db.js";
import { shipmentDigestEvents, shipmentDigestRuns, users } from "../db/schema.js";
import logger from "../config/logger.js";
import { sendEmail } from "./mailer.js";
import { formatIstDateTime } from "../utils/istDate.js";

const TAG = "[ShipmentDigest]";
const IST = "Asia/Kolkata";

export const SHIPMENT_DIGEST_EVENTS = new Set([
  "order.booked",
  "order.pickup_initiated",
  "order.shipped",
  "order.in_transit",
  "order.out_for_delivery",
  "order.delivered",
  "order.ndr",
  "order.rto_initiated",
  "order.rto_in_transit",
  "order.rto_delivered",
  "order.cancelled",
  "order.lost",
]);

type DigestData = Record<string, unknown>;

function istDate(value?: unknown): string {
  const date = value ? new Date(String(value)) : new Date();
  const safe = Number.isNaN(date.getTime()) ? new Date() : date;
  return new Intl.DateTimeFormat("en-CA", { timeZone: IST }).format(safe);
}

function asString(value: unknown): string | null {
  return value === undefined || value === null || value === "" ? null : String(value);
}

/** Add one status transition to the seller's single daily digest. */
export async function enqueueShipmentDigest(input: {
  userId: string;
  event: string;
  data: DigestData;
}): Promise<void> {
  if (!SHIPMENT_DIGEST_EVENTS.has(input.event)) return;
  const orderId = asString(input.data.orderObjectId);
  if (!orderId) {
    logger.warn(`${TAG} Skipping ${input.event}: missing orderObjectId`);
    return;
  }

  const eventTimestamp = asString(input.data.eventTimestamp);
  const digestDate = istDate(eventTimestamp ?? undefined);
  await db.transaction(async (tx) => {
    await tx.insert(shipmentDigestRuns).values({ userId: input.userId, digestDate }).onConflictDoNothing();
    const [run] = await tx
      .select({ id: shipmentDigestRuns.id })
      .from(shipmentDigestRuns)
      .where(and(eq(shipmentDigestRuns.userId, input.userId), eq(shipmentDigestRuns.digestDate, digestDate)))
      .limit(1);
    if (!run) throw new Error(`Digest run was not created for ${input.userId}/${digestDate}`);

    await tx.insert(shipmentDigestEvents).values({
      runId: run.id,
      userId: input.userId,
      orderId,
      event: input.event,
      orderNumber: asString(input.data.orderId),
      awb: asString(input.data.awb),
      courier: asString(input.data.courier),
      previousStatus: asString(input.data.previousStatus),
      newStatus: asString(input.data.newStatus ?? input.event.replace("order.", "")),
      location: asString(input.data.location),
      reason: asString(input.data.reason),
      eventTimestamp: eventTimestamp ? new Date(eventTimestamp) : new Date(),
    }).onConflictDoNothing();
  });
}

function csv(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function formatStatus(value: string | null): string {
  return (value ?? "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function buildCsv(rows: Array<typeof shipmentDigestEvents.$inferSelect>): Buffer {
  const header = ["Order ID", "AWB", "Courier", "Event", "Previous Status", "New Status", "Location", "Reason", "Event Time (IST)"];
  const lines = rows.map((row) => [
    row.orderNumber,
    row.awb,
    row.courier,
    formatStatus(row.event.replace("order.", "")),
    formatStatus(row.previousStatus),
    formatStatus(row.newStatus),
    row.location,
    row.reason,
    formatIstDateTime(row.eventTimestamp),
  ].map(csv).join(","));
  return Buffer.from([header.join(","), ...lines].join("\n"), "utf8");
}

function buildHtml(name: string, date: string, rows: Array<typeof shipmentDigestEvents.$inferSelect>): string {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.newStatus ?? row.event, (counts.get(row.newStatus ?? row.event) ?? 0) + 1);
  const summary = [...counts.entries()].map(([status, count]) => `<li><b>${formatStatus(status)}</b>: ${count}</li>`).join("");
  return `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#17233c">
    <h2>WOW Shipping shipment update digest</h2><p>Hi ${name || "there"},</p>
    <p>Here is your consolidated shipment update file for <b>${date}</b> (IST).</p>
    <ul>${summary}</ul><p>The complete shipment-wise CSV is attached to this email.</p>
    <p style="color:#667085;font-size:12px">Shipment status emails are consolidated daily to keep delivery reliable. Your dashboard remains the source of truth.</p>
  </body></html>`;
}

/** Send all pending seller/day digests. Safe to retry after a failed send. */
export async function sendPendingShipmentDigests(): Promise<{ sent: number; failed: number; skipped: number }> {
  const runs = await db
    .select()
    .from(shipmentDigestRuns)
    .where(ne(shipmentDigestRuns.status, "sent"))
    .limit(500);
  let sent = 0; let failed = 0; let skipped = 0;

  for (const run of runs) {
    const rows = await db.select().from(shipmentDigestEvents).where(eq(shipmentDigestEvents.runId, run.id));
    if (!rows.length) {
      await db.update(shipmentDigestRuns).set({ status: "sent", sentAt: new Date(), updatedAt: new Date() }).where(eq(shipmentDigestRuns.id, run.id));
      skipped++;
      continue;
    }
    const seller = await db.query.users.findFirst({ where: eq(users.id, run.userId), columns: { email: true, name: true, firstName: true } });
    if (!seller?.email) {
      await db.update(shipmentDigestRuns).set({ status: "failed", lastError: "Seller has no email address", updatedAt: new Date() }).where(eq(shipmentDigestRuns.id, run.id));
      failed++;
      continue;
    }
    await db.update(shipmentDigestRuns).set({ status: "sending", attempts: run.attempts + 1, updatedAt: new Date() }).where(eq(shipmentDigestRuns.id, run.id));
    const ok = await sendEmail({
      to: seller.email,
      subject: `Shipment update digest for ${run.digestDate}`,
      html: buildHtml(seller.name ?? seller.firstName ?? "there", run.digestDate, rows),
      attachments: [{ filename: `shipment-updates-${run.digestDate}.csv`, content: buildCsv(rows), contentType: "text/csv" }],
    });
    if (ok) {
      await db.update(shipmentDigestRuns).set({ status: "sent", sentAt: new Date(), lastError: null, updatedAt: new Date() }).where(eq(shipmentDigestRuns.id, run.id));
      sent++;
    } else {
      await db.update(shipmentDigestRuns).set({ status: "failed", lastError: "Email transport rejected the digest", updatedAt: new Date() }).where(eq(shipmentDigestRuns.id, run.id));
      failed++;
    }
  }
  logger.info(`${TAG} sent=${sent} failed=${failed} skipped=${skipped}`);
  return { sent, failed, skipped };
}
