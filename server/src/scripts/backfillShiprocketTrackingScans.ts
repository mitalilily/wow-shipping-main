import "dotenv/config";
import { and, eq, sql } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import { orders, trackingEvents } from "../db/schema.js";
import { resolveOrderStatus } from "../config/courierStatusMap.js";
import {
  normalizeShiprocketTrackingEvents,
  normalizeShiprocketWebhook,
  normalizeShiprocketWebhookEvents,
  type NormalizedWebhookPayload,
} from "../services/webhookProcessor.js";
import { parseCourierTimestamp } from "../utils/courierTime.js";
import logger from "../config/logger.js";

const APPLY = process.argv.includes("--apply");
const ORDER_FILTER = process.argv.find((arg) => arg.startsWith("--order="))?.slice("--order=".length);
const TAG = "[BackfillShiprocketTrackingScans]";

type Raw = Record<string, unknown>;
type Candidate = {
  id: string;
  orderId: string;
  userId: string;
  awb: string | null;
  status: string;
  eventId: string;
  source: string | null;
  rawPayload: unknown;
};

function text(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ");
}

function keyFor(statusCode: string | null, payload: NormalizedWebhookPayload): string {
  const ts = parseCourierTimestamp(payload.eventTimestamp)?.toISOString() ?? "";
  return [
    text(statusCode),
    text(payload.courierStatus),
    text(payload.remark),
    text(payload.location),
    text(payload.courierStatusCode),
    ts,
  ].join("|").toLowerCase();
}

function extractPayloads(row: Candidate): NormalizedWebhookPayload[] {
  const raw = (row.rawPayload ?? {}) as Raw;
  if (row.source === "webhook") return normalizeShiprocketWebhookEvents(raw);
  if (row.source === "polling") return normalizeShiprocketTrackingEvents(row.awb ?? "", raw);
  return [];
}

function currentPayload(row: Candidate): NormalizedWebhookPayload | null {
  if (row.source !== "webhook") return null;
  return normalizeShiprocketWebhook((row.rawPayload ?? {}) as Raw);
}

async function existingKeys(orderId: string): Promise<Set<string>> {
  const rows = await db
    .select({
      statusCode: trackingEvents.statusCode,
      statusText: trackingEvents.statusText,
      remarks: trackingEvents.remarks,
      location: trackingEvents.location,
      courierEventCode: trackingEvents.courierEventCode,
      eventTimestamp: trackingEvents.eventTimestamp,
    })
    .from(trackingEvents)
    .where(eq(trackingEvents.orderId, orderId));

  return new Set(rows.map((row) => [
    text(row.statusCode),
    text(row.statusText),
    text(row.remarks),
    text(row.location),
    text(row.courierEventCode),
    row.eventTimestamp?.toISOString?.() ?? "",
  ].join("|").toLowerCase()));
}

async function main() {
  await connectDB();
  logger.info(`${TAG} ${APPLY ? "APPLY" : "DRY RUN"} repairing Shiprocket scan timelines`);

  const filters = [eq(orders.serviceProvider, "shiprocket"), sql`${trackingEvents.rawPayload} is not null`];
  if (ORDER_FILTER) filters.push(eq(orders.orderId, ORDER_FILTER));

  const rows = await db
    .select({
      id: orders.id,
      orderId: orders.orderId,
      userId: orders.userId,
      awb: orders.awb,
      status: orders.status,
      eventId: trackingEvents.id,
      source: trackingEvents.source,
      rawPayload: trackingEvents.rawPayload,
    })
    .from(trackingEvents)
    .innerJoin(orders, eq(trackingEvents.orderId, orders.id))
    .where(and(...filters));

  const seenEventIds = new Set<string>();
  const keyCache = new Map<string, Set<string>>();
  let examined = 0;
  let updatedRows = 0;
  let insertedRows = 0;

  for (const row of rows) {
    examined++;
    const keys = keyCache.get(row.id) ?? await existingKeys(row.id);
    keyCache.set(row.id, keys);

    const current = currentPayload(row);
    if (current && !seenEventIds.has(row.eventId)) {
      seenEventIds.add(row.eventId);
      const correctedTs = parseCourierTimestamp(current.eventTimestamp);
      const statusCode = resolveOrderStatus("shiprocket", current.courierStatus, current.remark ?? "", current.courierStatusCode) ?? current.courierStatusCode ?? current.courierStatus;
      if (correctedTs && APPLY) {
        await db
          .update(trackingEvents)
          .set({
            statusCode,
            statusText: current.courierStatus,
            location: current.location,
            remarks: current.remark,
            courierEventCode: current.courierStatusCode,
            eventTimestamp: correctedTs,
          })
          .where(eq(trackingEvents.id, row.eventId));
      }
      if (correctedTs) {
        updatedRows++;
        keys.add(keyFor(statusCode, current));
      }
    }

    for (const payload of extractPayloads(row)) {
      const correctedTs = parseCourierTimestamp(payload.eventTimestamp);
      if (!correctedTs || !row.awb) continue;
      const statusCode = resolveOrderStatus("shiprocket", payload.courierStatus, payload.remark ?? "", payload.courierStatusCode) ?? payload.courierStatusCode ?? payload.courierStatus;
      const key = keyFor(statusCode, payload);
      if (keys.has(key)) continue;
      keys.add(key);
      insertedRows++;

      if (APPLY) {
        await db.insert(trackingEvents).values({
          orderId: row.id,
          userId: row.userId,
          awb: row.awb,
          statusCode,
          statusText: payload.courierStatus,
          location: payload.location,
          remarks: payload.remark,
          source: row.source ?? "backfill",
          rawPayload: payload.rawPayload,
          courierEventCode: payload.courierStatusCode,
          eventTimestamp: correctedTs,
        });
      }
    }
  }

  logger.info(
    `${TAG} examined=${examined} ${APPLY ? "updated" : "wouldUpdate"}=${updatedRows} ${APPLY ? "inserted" : "wouldInsert"}=${insertedRows}`,
  );
  await disconnectDB();
}

main().catch(async (err) => {
  logger.error(`${TAG} Failed: ${(err as Error).message}`);
  await disconnectDB();
  process.exit(1);
});
