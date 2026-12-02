import { and, eq, inArray, isNull } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import logger from "../config/logger.js";
import { orders, storeIntegrations, storeOrders } from "../db/schema.js";

const TAG = "[BackfillShopifyPartialPaidCod]";
const apply = process.argv.includes("--apply");
const DRAFT_STATUSES = ["ready_to_ship", "draft"] as const;
type JsonRecord = Record<string, unknown>;

function amount(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : null;
}

function outstandingFrom(normalized: unknown): number | null {
  const snapshot = (normalized ?? {}) as JsonRecord;
  const raw = (snapshot.raw ?? {}) as JsonRecord;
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
    let skippedBooked = 0;
    let skippedMissingBalance = 0;
    let unchanged = 0;

    for (const row of rows) {
      const outstanding = outstandingFrom(row.normalized);
      if (outstanding == null) {
        skippedMissingBalance += 1;
        logger.warn(`${TAG} Missing total_outstanding for ${row.externalOrderNumber ?? row.orderId}`);
        continue;
      }

      const isDraft = DRAFT_STATUSES.includes(row.status as (typeof DRAFT_STATUSES)[number]);
      if (!isDraft || row.awb) {
        skippedBooked += 1;
        logger.info(`${TAG} Skipping booked ${row.externalOrderNumber ?? row.orderId} (status=${row.status}, awb=${row.awb ?? "none"})`);
        continue;
      }

      const alreadyCorrect = row.paymentMode === "cod" && Number(row.codAmount ?? 0) === outstanding;
      if (alreadyCorrect) {
        unchanged += 1;
        continue;
      }

      changed += 1;
      logger.info(`${TAG} ${apply ? "Updating" : "Would update"} ${row.externalOrderNumber ?? row.orderId}: COD ${row.codAmount ?? 0} -> ${outstanding}; declared ${row.declaredValue ?? "null"} unchanged`);
      if (apply) {
        await db
          .update(orders)
          .set({ paymentMode: "cod", codAmount: String(outstanding), updatedAt: new Date() })
          .where(and(
            eq(orders.id, row.orderId),
            inArray(orders.status, [...DRAFT_STATUSES]),
            isNull(orders.awb),
            isNull(orders.deletedAt),
          ));
      }
    }

    logger.info(`${TAG} ${apply ? "Applied" : "Dry run"}: candidates=${rows.length}, changed=${changed}, unchanged=${unchanged}, skippedBooked=${skippedBooked}, skippedMissingBalance=${skippedMissingBalance}`);
  } finally {
    await disconnectDB();
  }
}

main().catch((error) => {
  logger.error(`${TAG} Failed: ${(error as Error).stack ?? (error as Error).message}`);
  process.exitCode = 1;
});
