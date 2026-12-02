import { and, eq, isNull } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import logger from "../config/logger.js";
import { orders, storeIntegrations, storeOrders } from "../db/schema.js";

const TAG = "[BackfillShopifyPartialPaidFinancials]";
const apply = process.argv.includes("--apply");
type JsonRecord = Record<string, unknown>;

function amount(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : null;
}

function snapshotOf(value: unknown): JsonRecord {
  return (value ?? {}) as JsonRecord;
}

function rawOf(snapshot: JsonRecord): JsonRecord {
  return (snapshot.raw ?? {}) as JsonRecord;
}

function value(snapshot: JsonRecord, raw: JsonRecord, key: string): unknown {
  return snapshot[key] ?? raw[key];
}

async function main() {
  await connectDB();
  try {
    const rows = await db
      .select({
        id: orders.id,
        orderId: orders.orderId,
        status: orders.status,
        awb: orders.awb,
        paymentMode: orders.paymentMode,
        declaredValue: orders.declaredValue,
        codAmount: orders.codAmount,
        metadata: orders.metadata,
        normalized: storeOrders.normalized,
        externalOrderNumber: storeOrders.externalOrderNumber,
      })
      .from(storeOrders)
      .innerJoin(storeIntegrations, eq(storeIntegrations.id, storeOrders.integrationId))
      .innerJoin(orders, eq(orders.id, storeOrders.orderId))
      .where(and(
        eq(storeIntegrations.platform, "shopify"),
        eq(storeOrders.financialStatus, "partially_paid"),
        isNull(orders.deletedAt),
      ));

    let changed = 0;
    let unchanged = 0;
    let skipped = 0;
    let bookedReconciled = 0;

    for (const row of rows) {
      const snapshot = snapshotOf(row.normalized);
      const raw = rawOf(snapshot);
      const total = amount(value(snapshot, raw, "totalAmount") ?? raw.total_price);
      const outstanding = amount(
        raw.total_outstanding ?? snapshot.collectableAmount ?? snapshot.totalAmount ?? raw.total_price,
      );
      if (total == null || outstanding == null) {
        skipped += 1;
        logger.warn(`${TAG} Skipping incomplete ${row.orderId ?? row.externalOrderNumber}`);
        continue;
      }

      const currentMetadata = snapshotOf(row.metadata);
      const currentStoreOrder = snapshotOf(currentMetadata.storeOrder);
      const expectedStoreOrder = {
        ...currentStoreOrder,
        currency: snapshot.currency ?? currentStoreOrder.currency,
        paymentStatus: snapshot.paymentStatus ?? currentStoreOrder.paymentStatus,
        fulfillmentStatus: snapshot.fulfillmentStatus ?? currentStoreOrder.fulfillmentStatus,
        orderStatus: snapshot.orderStatus ?? currentStoreOrder.orderStatus,
        subtotal: snapshot.subtotal ?? raw.subtotal_price ?? currentStoreOrder.subtotal,
        shippingAmount: snapshot.shippingAmount ?? currentStoreOrder.shippingAmount,
        discountAmount: snapshot.discountAmount ?? raw.total_discounts ?? currentStoreOrder.discountAmount,
        taxAmount: snapshot.taxAmount ?? currentStoreOrder.taxAmount,
        totalAmount: snapshot.totalAmount ?? raw.total_price ?? currentStoreOrder.totalAmount,
        outstandingAmount: outstanding,
      };

      const metadata = {
        ...currentMetadata,
        storeOrder: expectedStoreOrder,
        financialSnapshot: {
          ...snapshotOf(currentMetadata.financialSnapshot),
          productSubtotal: amount(snapshot.subtotal ?? raw.subtotal_price),
          shipping: amount(snapshot.shippingAmount),
          discount: amount(snapshot.discountAmount ?? raw.total_discounts),
          tax: amount(snapshot.taxAmount ?? raw.total_tax),
          total,
          cod: outstanding,
        },
      };

      const isBooked = Boolean(row.awb);
      const financialNeedsFix =
        row.paymentMode !== "cod" ||
        Math.abs(Number(row.codAmount ?? 0) - outstanding) > 0.01 ||
        Math.abs(Number(row.declaredValue ?? 0) - total) > 0.01;
      const metadataNeedsFix = JSON.stringify(row.metadata ?? {}) !== JSON.stringify(metadata);

      if (!financialNeedsFix && !metadataNeedsFix) {
        unchanged += 1;
        continue;
      }

      changed += 1;
      if (isBooked && financialNeedsFix) bookedReconciled += 1;
      logger.info(`${TAG} ${apply ? "Updating" : "Would update"} ${row.orderId ?? row.externalOrderNumber}: total=${total}, cod=${outstanding}, booked=${isBooked}`);
      if (!apply) continue;

      await db.update(orders)
        .set({
          ...(financialNeedsFix
            ? {
                paymentMode: "cod",
                codAmount: String(outstanding),
                declaredValue: String(total),
              }
            : {}),
          ...(metadataNeedsFix ? { metadata } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(orders.id, row.id), isNull(orders.deletedAt)));
    }

    logger.info(`${TAG} ${apply ? "Applied" : "Dry run"}: candidates=${rows.length}, changed=${changed}, unchanged=${unchanged}, bookedReconciled=${bookedReconciled}, skipped=${skipped}`);
  } finally {
    await disconnectDB();
  }
}

main().catch((error) => {
  logger.error(`${TAG} Failed: ${(error as Error).stack ?? (error as Error).message}`);
  process.exitCode = 1;
});
