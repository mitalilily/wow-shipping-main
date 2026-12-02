import { and, eq, inArray, isNull } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import logger from "../config/logger.js";
import { orders, storeIntegrations, storeOrders } from "../db/schema.js";

const TAG = "[BackfillShopifyBookingDiscounts]";
const apply = process.argv.includes("--apply");
const DRAFT_STATUSES = ["ready_to_ship", "draft"] as const;
type JsonRecord = Record<string, unknown>;

function numeric(value: unknown): number {
  const result = Number(value);
  return Number.isFinite(result) ? result : 0;
}

function hasStorefrontDiscount(metadata: unknown): boolean {
  const row = (metadata ?? {}) as JsonRecord;
  return numeric(row.discount) > 0;
}

async function main() {
  await connectDB();
  try {
    const rows = await db
      .select({
        orderId: orders.id,
        sellerOrderId: orders.orderId,
        status: orders.status,
        awb: orders.awb,
        metadata: orders.metadata,
      })
      .from(orders)
      .innerJoin(storeOrders, eq(storeOrders.orderId, orders.id))
      .innerJoin(storeIntegrations, eq(storeIntegrations.id, storeOrders.integrationId))
      .where(and(
        eq(storeIntegrations.platform, "shopify"),
        inArray(orders.status, [...DRAFT_STATUSES]),
        isNull(orders.awb),
        isNull(orders.deletedAt),
      ));

    const candidates = rows.filter((row) => hasStorefrontDiscount(row.metadata));
    const changed: string[] = [];
    const unchanged: string[] = [];

    for (const row of candidates) {
      const metadata = { ...((row.metadata as JsonRecord | null) ?? {}) };
      if (metadata.discountIncludedInTotal === true && metadata.bookingDiscount === 0) {
        unchanged.push(row.sellerOrderId);
        continue;
      }

      changed.push(row.sellerOrderId);
      logger.info(`${TAG} ${apply ? "Updating" : "Would update"} ${row.sellerOrderId}`);
      if (apply) {
        await db.update(orders).set({
          metadata: {
            ...metadata,
            discountIncludedInTotal: true,
            bookingDiscount: 0,
          },
          updatedAt: new Date(),
        }).where(and(
          eq(orders.id, row.orderId),
          inArray(orders.status, [...DRAFT_STATUSES]),
          isNull(orders.awb),
          isNull(orders.deletedAt),
        ));
      }
    }

    console.log(JSON.stringify({
      mode: apply ? "apply" : "dry-run",
      candidates: candidates.length,
      changed: changed.length,
      unchanged: unchanged.length,
      orderIds: changed,
    }));
  } finally {
    await disconnectDB();
  }
}

main().catch((error) => {
  logger.error(`${TAG} Failed: ${(error as Error).stack ?? (error as Error).message}`);
  process.exitCode = 1;
});
