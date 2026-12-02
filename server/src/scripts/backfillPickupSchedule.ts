import "dotenv/config";
import { and, eq } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import { orders, trackingEvents } from "../db/schema.js";
import logger from "../config/logger.js";

const AWB = process.env.PICKUP_AWB ?? "39598688835083";
const APPLY = process.argv.includes("--apply");
const TAG = "[BackfillPickupSchedule]";

async function main(): Promise<void> {
await connectDB();
const order = await db.query.orders.findFirst({ where: eq(orders.awb, AWB) });
if (!order) throw new Error(`No order found for AWB ${AWB}`);

const events = await db.query.trackingEvents.findMany({
  where: and(eq(trackingEvents.orderId, order.id), eq(trackingEvents.statusCode, "booked")),
  orderBy: (table, { asc }) => [asc(table.eventTimestamp), asc(table.createdAt)],
});
const pickupEvent = events.find((event) =>
  /out for pickup|pickup generated|manifested/i.test(`${event.statusText ?? ""} ${event.remarks ?? ""}`),
);
if (!pickupEvent) throw new Error(`No pickup scheduling scan found for AWB ${AWB}`);

const existing = (order.metadata as Record<string, unknown> | null) ?? {};
const pickupRequestedAt = existing.pickupRequestedAt ?? pickupEvent.eventTimestamp ?? pickupEvent.createdAt;
const patch = {
  pickupRequestedAt: new Date(pickupRequestedAt as string | Date).toISOString(),
  pickupReconciledAt: new Date().toISOString(),
  pickupReconciledFrom: "courier_out_for_pickup_scan",
};
const result = {
  apply: APPLY,
  awb: AWB,
  orderId: order.orderId,
  previousStatus: order.status,
  nextStatus: "pickup_initiated",
  eventTimestamp: pickupEvent.eventTimestamp ?? pickupEvent.createdAt,
  metadataPatch: patch,
};

if (APPLY) {
  await db.update(orders).set({
    status: "pickup_initiated",
    metadata: { ...existing, ...patch },
    updatedAt: new Date(),
  }).where(eq(orders.id, order.id));
}

logger.info(`${TAG} ${JSON.stringify(result)}`);
console.log(JSON.stringify(result));
await disconnectDB();
}

main().catch(async (error) => {
  logger.error(`${TAG} ${error instanceof Error ? error.message : String(error)}`);
  await disconnectDB();
  process.exitCode = 1;
});
