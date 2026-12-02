import "dotenv/config";
import { and, desc, eq, ilike, or } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import { ndrEvents, orders, trackingEvents } from "../db/schema.js";
import { holdCodRemittanceForDeliveryCorrection } from "../services/codRemittance.js";
import { parseCourierTimestamp } from "../utils/courierTime.js";
import logger from "../config/logger.js";

const APPLY = process.argv.includes("--apply");
const AWB = process.argv.find((arg) => arg.startsWith("--awb="))?.slice("--awb=".length);
const TAG = "[BackfillDeliveryCorrection]";

async function main(): Promise<void> {
  if (!AWB) throw new Error("Usage: npm run backfill:delivery-correction -- --awb=... [--apply]");
  await connectDB();

  const order = await db.query.orders.findFirst({ where: eq(orders.awb, AWB) });
  if (!order) throw new Error(`No order found for AWB ${AWB}`);

  const correction = await db.query.trackingEvents.findFirst({
    where: and(
      eq(trackingEvents.orderId, order.id),
      or(eq(trackingEvents.statusCode, "ndr"), ilike(trackingEvents.statusText, "%UNDELIVERED%")),
    ),
    orderBy: [desc(trackingEvents.eventTimestamp), desc(trackingEvents.createdAt)],
  });
  if (!correction) throw new Error(`No undelivered correction event found for AWB ${AWB}`);

  const correctionAt = correction.eventTimestamp ?? correction.createdAt;
  const existingNdr = await db.query.ndrEvents.findFirst({
    where: and(eq(ndrEvents.orderId, order.id), eq(ndrEvents.attemptDate, correctionAt)),
    columns: { id: true },
  });

  const preview = {
    awb: AWB,
    orderId: order.orderId,
    previousStatus: order.status,
    correctedStatus: "ndr",
    previousDeliveredAt: order.deliveredAt?.toISOString() ?? null,
    correctionAt: correctionAt.toISOString(),
    courierStatus: correction.statusText,
    reason: correction.remarks ?? correction.statusText,
    ndrAlreadyPresent: Boolean(existingNdr),
    mode: APPLY ? "apply" : "dry-run",
  };
  logger.info(`${TAG} ${JSON.stringify(preview)}`);

  if (APPLY) {
    const existingMetadata = (order.metadata ?? {}) as Record<string, unknown>;
    await db.update(orders).set({
      status: "ndr",
      courierStatus: correction.statusText,
      deliveredAt: null,
      metadata: {
        ...existingMetadata,
        deliveryCorrection: {
          previousStatus: order.status,
          correctedStatus: "ndr",
          correctedAt: correctionAt.toISOString(),
          courierStatus: correction.statusText,
          reason: correction.remarks ?? correction.statusText,
          source: "backfill",
          originalDeliveredAt: order.deliveredAt?.toISOString() ?? null,
        },
      },
      updatedAt: new Date(),
    }).where(eq(orders.id, order.id));

    if (!existingNdr) {
      await db.insert(ndrEvents).values({
        orderId: order.id,
        userId: order.userId,
        awb: order.awb,
        status: correction.statusText,
        reason: correction.remarks ?? correction.statusText ?? "Delivery corrected by courier",
        remarks: correction.remarks,
        location: correction.location,
        attemptDate: correctionAt,
        source: "backfill",
        rawPayload: correction.rawPayload,
      });
    }

    await holdCodRemittanceForDeliveryCorrection({
      orderId: order.id,
      awb: AWB,
      reason: correction.remarks ?? correction.statusText ?? "Delivery corrected by courier",
      correctedAt: parseCourierTimestamp(correctionAt) ?? correctionAt,
    });
  }

  await disconnectDB();
}

main().catch(async (error) => {
  logger.error(`${TAG} Failed: ${(error as Error).message}`);
  await disconnectDB();
  process.exit(1);
});
