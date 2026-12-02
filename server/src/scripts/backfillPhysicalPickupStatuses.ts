import "dotenv/config";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import { isPickupSchedulingScan, resolveOrderStatus } from "../config/courierStatusMap.js";
import { orders, trackingEvents } from "../db/schema.js";
import logger from "../config/logger.js";

const APPLY = process.argv.includes("--apply");
const TAG = "[BackfillPhysicalPickupStatuses]";

function text(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ");
}

async function main() {
  await connectDB();
  logger.info(`${TAG} ${APPLY ? "APPLY" : "DRY RUN"} promoting genuine pickup scans`);

  const candidates = await db
    .select({
      id: orders.id,
      orderId: orders.orderId,
      awb: orders.awb,
      serviceProvider: orders.serviceProvider,
      status: orders.status,
      courierStatus: orders.courierStatus,
      metadata: orders.metadata,
      userId: orders.userId,
    })
    .from(orders)
    .where(and(eq(orders.status, "pickup_initiated"), isNull(orders.deletedAt)));

  const promoted: Array<{ orderId: string; awb: string; scan: string }> = [];
  let skipped = 0;

  for (const order of candidates) {
    if (!order.awb || !order.serviceProvider) {
      skipped++;
      continue;
    }

    const latest = await db
      .select({
        id: trackingEvents.id,
        statusCode: trackingEvents.statusCode,
        statusText: trackingEvents.statusText,
        remarks: trackingEvents.remarks,
        courierEventCode: trackingEvents.courierEventCode,
        eventTimestamp: trackingEvents.eventTimestamp,
        createdAt: trackingEvents.createdAt,
      })
      .from(trackingEvents)
      .where(eq(trackingEvents.orderId, order.id))
      .orderBy(desc(sql`coalesce(${trackingEvents.eventTimestamp}, ${trackingEvents.createdAt})`), desc(trackingEvents.createdAt))
      .limit(1);

    const scan = latest[0];
    if (!scan || !scan.statusText) {
      skipped++;
      continue;
    }

    const resolved = resolveOrderStatus(
      order.serviceProvider,
      scan.statusText,
      scan.remarks ?? "",
      scan.courierEventCode ?? scan.statusCode ?? undefined,
    );

    // Do not promote manifest/scheduling scans. Only the new physical-pickup
    // mapping is eligible for this historical repair.
    if (resolved !== "in_transit" || isPickupSchedulingScan(scan.statusText)) {
      skipped++;
      continue;
    }

    promoted.push({ orderId: order.orderId, awb: order.awb, scan: text(scan.statusText) });

    if (APPLY) {
      const metadata = {
        ...((order.metadata ?? {}) as Record<string, unknown>),
        physicalPickupBackfill: {
          appliedAt: new Date().toISOString(),
          previousStatus: order.status,
          scan: text(scan.statusText),
          scanAt: scan.eventTimestamp?.toISOString() ?? scan.createdAt.toISOString(),
        },
      };

      await db
        .update(orders)
        .set({
          status: "in_transit",
          courierStatus: scan.statusText,
          pickedUpAt: scan.eventTimestamp ?? scan.createdAt,
          metadata,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, order.id));
    }
  }

  logger.info(`${TAG} candidates=${candidates.length} ${APPLY ? "promoted" : "wouldPromote"}=${promoted.length} skipped=${skipped}`);
  for (const row of promoted) logger.info(`${TAG} ${row.orderId} AWB=${row.awb} scan="${row.scan}"`);
  await disconnectDB();
}

main().catch(async (err) => {
  logger.error(`${TAG} Failed`, err);
  await disconnectDB();
  process.exit(1);
});
