import { and, eq, inArray, isNull } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import logger from "../config/logger.js";
import { orders, storeIntegrations, storeOrders } from "../db/schema.js";

const TAG = "[BackfillShopifyPartialPaidDraftTotals]";
const apply = process.argv.includes("--apply");
const DRAFT_STATUSES = ["ready_to_ship", "draft"] as const;
type JsonRecord = Record<string, unknown>;

function amount(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : null;
}

function sameAmount(left: unknown, right: number | null): boolean {
  const parsed = amount(left);
  return parsed != null && right != null && Math.abs(parsed - right) <= 0.01;
}

function snapshotValue(snapshot: JsonRecord, raw: JsonRecord, key: string): unknown {
  return raw[key] ?? snapshot[key];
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
        inArray(orders.status, [...DRAFT_STATUSES]),
        isNull(orders.awb),
        isNull(orders.deletedAt),
      ));

    const seen = new Set<string>();
    let candidates = 0;
    let changed = 0;
    let unchanged = 0;
    let skippedIncomplete = 0;

    for (const row of rows) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);

      const snapshot = (row.normalized ?? {}) as JsonRecord;
      const raw = (snapshot.raw ?? {}) as JsonRecord;
      const total = amount(snapshot.totalAmount ?? raw.total_price);
      const outstanding = amount(snapshotValue(snapshot, raw, "total_outstanding") ?? snapshot.collectableAmount) ?? total;
      if (total == null || outstanding == null) {
        skippedIncomplete += 1;
        logger.warn(`${TAG} Skipping incomplete ${row.orderId ?? row.externalOrderNumber}`);
        continue;
      }

      candidates += 1;
      const currentMetadata = (row.metadata ?? {}) as JsonRecord;
      const currentStoreOrder = (currentMetadata.storeOrder ?? {}) as JsonRecord;
      const expectedStoreOrder = {
        ...currentStoreOrder,
        currency: snapshot.currency ?? currentStoreOrder.currency,
        paymentStatus: snapshot.paymentStatus ?? currentStoreOrder.paymentStatus,
        fulfillmentStatus: snapshot.fulfillmentStatus ?? currentStoreOrder.fulfillmentStatus,
        orderStatus: snapshot.orderStatus ?? currentStoreOrder.orderStatus,
        subtotal: snapshot.subtotal ?? raw.subtotal_price ?? currentStoreOrder.subtotal,
        shippingAmount: snapshot.shippingAmount ?? currentStoreOrder.shippingAmount,
        taxAmount: snapshot.taxAmount ?? currentStoreOrder.taxAmount,
        discountAmount: snapshot.discountAmount ?? raw.total_discounts ?? currentStoreOrder.discountAmount,
        totalAmount: snapshot.totalAmount ?? raw.total_price ?? currentStoreOrder.totalAmount,
        outstandingAmount: snapshot.collectableAmount ?? raw.total_outstanding ?? currentStoreOrder.outstandingAmount,
      };
      const metadataNeedsFix = JSON.stringify(currentStoreOrder) !== JSON.stringify(expectedStoreOrder);
      const orderNeedsFix =
        row.paymentMode !== "cod" ||
        !sameAmount(row.declaredValue, total) ||
        !sameAmount(row.codAmount, outstanding);

      logger.info(`${TAG} ${apply ? "Candidate" : "Would repair"} ${row.orderId ?? row.externalOrderNumber}: total=${total}, cod=${outstanding}, orderFix=${orderNeedsFix}, metadataFix=${metadataNeedsFix}`);
      if (!apply) continue;

      if (!orderNeedsFix && !metadataNeedsFix) {
        unchanged += 1;
        continue;
      }

      await db.update(orders)
        .set({
          ...(orderNeedsFix
            ? { declaredValue: String(total), paymentMode: "cod", codAmount: String(outstanding) }
            : {}),
          ...(metadataNeedsFix
            ? { metadata: { ...currentMetadata, storeOrder: expectedStoreOrder } }
            : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(orders.id, row.id), inArray(orders.status, [...DRAFT_STATUSES]), isNull(orders.awb)));
      changed += 1;
    }

    logger.info(`${TAG} ${apply ? "Applied" : "Dry run"}: candidates=${candidates}, changed=${changed}, unchanged=${unchanged}, skippedIncomplete=${skippedIncomplete}`);
  } finally {
    await disconnectDB();
  }
}

main().catch((error) => {
  logger.error(`${TAG} Failed: ${(error as Error).stack ?? (error as Error).message}`);
  process.exitCode = 1;
});
