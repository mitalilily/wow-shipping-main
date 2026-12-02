/**
 * Repairs RTO scans that were previously classified as forward OFD.
 *
 * Dry run:
 *   npm run backfill:rto-ofd
 * Apply:
 *   npm run backfill:rto-ofd -- --apply
 */
import "dotenv/config";
import { and, eq, inArray, ne } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import { orders, rtoEvents, trackingEvents } from "../db/schema.js";
import { isRto, resolveOrderStatus } from "../config/courierStatusMap.js";
import logger from "../config/logger.js";

const APPLY = process.argv.includes("--apply");
const RTO_STATUSES = new Set(["rto_initiated", "rto_in_transit", "rto_delivered"]);

function eventTime(row: { eventTimestamp: Date | null; createdAt: Date }): number {
  return (row.eventTimestamp ?? row.createdAt).getTime();
}

async function main() {
  await connectDB();
  const candidates = await db
    .select({ id: orders.id, awb: orders.awb, serviceProvider: orders.serviceProvider, status: orders.status })
    .from(orders)
    .where(eq(orders.status, "out_for_delivery"));

  if (candidates.length === 0) {
    logger.info(`[BackfillRtoOFD] ${APPLY ? "APPLY" : "DRY RUN"} candidates=0`);
    await disconnectDB();
    return;
  }

  const orderIds = candidates.map((row) => row.id);
  const [events, historicalRto] = await Promise.all([
    db
      .select({
        id: trackingEvents.id,
        orderId: trackingEvents.orderId,
        statusCode: trackingEvents.statusCode,
        statusText: trackingEvents.statusText,
        remarks: trackingEvents.remarks,
        courierEventCode: trackingEvents.courierEventCode,
        eventTimestamp: trackingEvents.eventTimestamp,
        createdAt: trackingEvents.createdAt,
      })
      .from(trackingEvents)
      .where(inArray(trackingEvents.orderId, orderIds)),
    db
      .select({ orderId: rtoEvents.orderId })
      .from(rtoEvents)
      .where(and(inArray(rtoEvents.orderId, orderIds), ne(rtoEvents.phase, "voided_exception"))),
  ]);

  const providerByOrder = new Map(candidates.map((row) => [row.id, row.serviceProvider ?? ""]));
  const rtoEventOrders = new Set(historicalRto.map((row) => row.orderId));
  const eventsByOrder = new Map<string, typeof events>();
  for (const event of events) {
    const list = eventsByOrder.get(event.orderId) ?? [];
    list.push(event);
    eventsByOrder.set(event.orderId, list);
  }

  let correctedOrders = 0;
  let correctedEvents = 0;
  for (const candidate of candidates) {
    const rows = eventsByOrder.get(candidate.id) ?? [];
    const mappedRtoRows = rows.flatMap((row) => {
      const mappedStatus = resolveOrderStatus(
        providerByOrder.get(candidate.id) ?? "",
        row.statusText ?? row.statusCode ?? "",
        row.remarks ?? "",
        row.courierEventCode ?? row.statusCode ?? undefined,
      );
      if (RTO_STATUSES.has(mappedStatus ?? "")) return [{ row, status: mappedStatus as string }];
      if (isRto(row.courierEventCode ?? "", "")) return [{ row, status: "rto_initiated" }];
      return [];
    });

    const hasRtoEvidence = mappedRtoRows.length > 0 || rtoEventOrders.has(candidate.id);
    if (!hasRtoEvidence) continue;

    const latestMappedRto = [...mappedRtoRows].sort((a, b) => eventTime(b.row) - eventTime(a.row))[0];
    const targetStatus = latestMappedRto?.status ?? "rto_in_transit";
    correctedOrders++;
    logger.info(`[BackfillRtoOFD] ${APPLY ? "Correcting" : "Would correct"} AWB=${candidate.awb ?? ""} to ${targetStatus}`);
    if (APPLY) {
      await db.update(orders).set({ status: targetStatus, updatedAt: new Date() }).where(eq(orders.id, candidate.id));
    }

    const eventStatuses = new Map(mappedRtoRows.map(({ row, status }) => [row.id, status]));
    // If historical RTO data exists but the courier's latest scan was a bare
    // OFD label, repair that latest scan too; earlier forward-leg scans remain
    // unchanged.
    if (eventStatuses.size === 0 && rtoEventOrders.has(candidate.id)) {
      const latest = [...rows].sort((a, b) => eventTime(b) - eventTime(a))[0];
      if (latest && resolveOrderStatus(candidate.serviceProvider ?? "", latest.statusText ?? latest.statusCode ?? "", latest.remarks ?? "", latest.courierEventCode ?? latest.statusCode ?? undefined) === "out_for_delivery") {
        eventStatuses.set(latest.id, "rto_in_transit");
      }
    }

    for (const [eventId, status] of eventStatuses) {
      correctedEvents++;
      if (APPLY) {
        await db.update(trackingEvents).set({ statusCode: status }).where(eq(trackingEvents.id, eventId));
      }
    }
  }

  logger.info(`[BackfillRtoOFD] ${APPLY ? "Applied" : "Would apply"} orders=${correctedOrders} events=${correctedEvents}`);
  await disconnectDB();
}

main().catch(async (error) => {
  logger.error(`[BackfillRtoOFD] Failed: ${(error as Error).message}`);
  await disconnectDB();
  process.exit(1);
});
