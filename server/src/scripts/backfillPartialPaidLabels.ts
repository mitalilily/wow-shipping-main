import { and, eq, isNull, isNotNull, lt, sql } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import logger from "../config/logger.js";
import { orders, storeIntegrations, storeOrders } from "../db/schema.js";
import { getOrderLabel } from "../services/documents/index.js";

const TAG = "[BackfillPartialPaidLabels]";
const apply = process.argv.includes("--apply");
type JsonRecord = Record<string, unknown>;

function isCarrierLabel(metadata: unknown): boolean {
  return ((metadata ?? {}) as JsonRecord).labelSource === "carrier";
}

function isCorrectedLabel(metadata: unknown): boolean {
  return ((metadata ?? {}) as JsonRecord).partialPaidLabelVersion === 1;
}

async function main() {
  await connectDB();
  try {
    const rows = await db
      .select({
        id: orders.id,
        orderId: orders.orderId,
        awb: orders.awb,
        labelUrl: orders.labelUrl,
        metadata: orders.metadata,
        declaredValue: orders.declaredValue,
        codAmount: orders.codAmount,
      })
      .from(orders)
      .innerJoin(storeOrders, eq(storeOrders.orderId, orders.id))
      .innerJoin(storeIntegrations, eq(storeIntegrations.id, storeOrders.integrationId))
      .where(and(
        eq(storeIntegrations.platform, "shopify"),
        eq(storeOrders.financialStatus, "partially_paid"),
        eq(orders.paymentMode, "cod"),
        isNotNull(orders.awb),
        isNotNull(orders.labelUrl),
        isNull(orders.deletedAt),
        lt(orders.codAmount, orders.declaredValue),
      ));

    const seen = new Set<string>();
    let candidates = 0;
    let regenerated = 0;
    let skippedCarrier = 0;
    let skippedCorrected = 0;
    let failed = 0;

    for (const row of rows) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      candidates += 1;

      if (isCarrierLabel(row.metadata)) {
        skippedCarrier += 1;
        logger.info(`${TAG} Skipping carrier-issued label ${row.orderId} AWB=${row.awb}`);
        continue;
      }
      if (isCorrectedLabel(row.metadata)) {
        skippedCorrected += 1;
        continue;
      }

      logger.info(`${TAG} ${apply ? "Regenerating" : "Would regenerate"} ${row.orderId} AWB=${row.awb}: declared=${row.declaredValue} cod=${row.codAmount}`);
      if (!apply) continue;

      try {
        await db.update(orders)
          .set({ labelUrl: null, updatedAt: new Date() })
          .where(eq(orders.id, row.id));
        const current = await db.query.orders.findFirst({ where: eq(orders.id, row.id) });
        if (!current?.awb) throw new Error("Order no longer has an AWB");
        await getOrderLabel(current);
        await db.update(orders)
          .set({
            metadata: sql`COALESCE(${orders.metadata}, '{}'::jsonb) || ${JSON.stringify({ partialPaidLabelVersion: 1 })}::jsonb`,
            updatedAt: new Date(),
          })
          .where(and(eq(orders.id, row.id), eq(orders.awb, current.awb)));
        regenerated += 1;
      } catch (error) {
        failed += 1;
        logger.error(`${TAG} Failed ${row.orderId} AWB=${row.awb}: ${(error as Error).message}`);
      }
    }

    logger.info(`${TAG} ${apply ? "Applied" : "Dry run"}: candidates=${candidates}, regenerated=${regenerated}, skippedCarrier=${skippedCarrier}, skippedCorrected=${skippedCorrected}, failed=${failed}`);
    if (failed > 0) process.exitCode = 1;
  } finally {
    await disconnectDB();
  }
}

main().catch((error) => {
  logger.error(`${TAG} Failed: ${(error as Error).stack ?? (error as Error).message}`);
  process.exitCode = 1;
});
