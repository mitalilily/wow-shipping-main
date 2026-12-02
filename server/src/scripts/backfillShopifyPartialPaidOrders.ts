import { and, eq, inArray, isNull } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import logger from "../config/logger.js";
import { orders, storeIntegrations, storeOrders } from "../db/schema.js";
import { normalizedShopifyItems, normalizedShopifyTotal, shopifyOrderMismatch } from "../services/stores/orderReconciliation.js";

const TAG = "[BackfillShopifyPartialPaidOrders]";
const apply = process.argv.includes("--apply");
const DRAFT_STATUSES = ["ready_to_ship", "draft"] as const;
type JsonRecord = Record<string, unknown>;

function amount(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : null;
}

function rawOf(normalized: unknown): JsonRecord {
  return ((normalized ?? {}) as JsonRecord).raw as JsonRecord ?? {};
}

function collectableAmount(normalized: unknown, total: number): number {
  const snapshot = (normalized ?? {}) as JsonRecord;
  const raw = rawOf(normalized);
  return amount(raw.total_outstanding ?? snapshot.collectableAmount) ?? total;
}

function explicitCollectableAmount(normalized: unknown): number | null {
  const snapshot = (normalized ?? {}) as JsonRecord;
  const raw = rawOf(normalized);
  return amount(raw.total_outstanding ?? snapshot.collectableAmount);
}

async function main() {
  await connectDB();
  try {
    const rows = await db
      .select({
        externalOrderNumber: storeOrders.externalOrderNumber,
        normalized: storeOrders.normalized,
        orderId: orders.id,
        status: orders.status,
        awb: orders.awb,
        paymentMode: orders.paymentMode,
        codAmount: orders.codAmount,
        declaredValue: orders.declaredValue,
        items: orders.items,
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
    let skippedBooked = 0;
    let skippedIncomplete = 0;
    let financialOnlyChanged = 0;

    for (const row of rows) {
      const total = normalizedShopifyTotal(row.normalized);
      const sourceItems = normalizedShopifyItems(row.normalized);
      if (total == null || !sourceItems) {
        skippedIncomplete += 1;
        logger.warn(`${TAG} Missing normalized total/items for ${row.externalOrderNumber ?? row.orderId}`);
        continue;
      }

      const mismatch = shopifyOrderMismatch(row.normalized, row.items, row.declaredValue);
      const expectedCod = collectableAmount(row.normalized, total);
      const explicitExpectedCod = explicitCollectableAmount(row.normalized);
      const needsFinancialFix = row.paymentMode !== "cod" || Number(row.codAmount ?? 0) !== expectedCod;
      if (!mismatch && !needsFinancialFix) {
        unchanged += 1;
        continue;
      }

      const isDraft = DRAFT_STATUSES.includes(row.status as (typeof DRAFT_STATUSES)[number]);
      if (!isDraft || row.awb) {
        // A booked shipment must never have its products or declared total
        // rewritten. If Shopify explicitly supplied the outstanding balance,
        // however, correcting only the payment mode/COD amount is safe and
        // keeps remittance and reports aligned with the store.
        if (explicitExpectedCod != null && needsFinancialFix) {
          financialOnlyChanged += 1;
          logger.info(`${TAG} ${apply ? "Updating financial fields" : "Would update financial fields"} ${row.externalOrderNumber ?? row.orderId}: COD ${row.codAmount ?? 0} -> ${explicitExpectedCod}`);
          if (apply) {
            await db
              .update(orders)
              .set({
                paymentMode: "cod",
                codAmount: String(explicitExpectedCod),
                updatedAt: new Date(),
              })
              .where(and(eq(orders.id, row.orderId), isNull(orders.deletedAt)));
          }
          continue;
        }
        skippedBooked += 1;
        logger.warn(`${TAG} Skipping booked ${row.externalOrderNumber ?? row.orderId}: ${mismatch ?? "partial COD amount mismatch"}`);
        continue;
      }

      changed += 1;
      logger.info(`${TAG} ${apply ? "Updating" : "Would update"} ${row.externalOrderNumber ?? row.orderId}: quantity/value source restored; COD ${row.codAmount ?? 0} -> ${expectedCod}`);
      if (apply) {
        await db
          .update(orders)
          .set({
            items: sourceItems,
            declaredValue: String(total),
            paymentMode: "cod",
            codAmount: String(expectedCod),
            updatedAt: new Date(),
          })
          .where(and(
            eq(orders.id, row.orderId),
            inArray(orders.status, [...DRAFT_STATUSES]),
            isNull(orders.awb),
            isNull(orders.deletedAt),
          ));
      }
    }

    logger.info(`${TAG} ${apply ? "Applied" : "Dry run"}: candidates=${rows.length}, changed=${changed}, financialOnlyChanged=${financialOnlyChanged}, unchanged=${unchanged}, skippedBooked=${skippedBooked}, skippedIncomplete=${skippedIncomplete}`);
  } finally {
    await disconnectDB();
  }
}

main().catch((error) => {
  logger.error(`${TAG} Failed: ${(error as Error).stack ?? (error as Error).message}`);
  process.exitCode = 1;
});
