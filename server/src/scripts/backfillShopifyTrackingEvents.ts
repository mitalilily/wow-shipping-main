import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import { orders, storeOrders } from "../db/schema.js";
import { notifyStoreOfShipment } from "../services/stores/tracking.js";
import logger from "../config/logger.js";

const TAG = "[BackfillShopifyTrackingEvents]";
const apply = process.argv.includes("--apply");
const failedOnly = process.argv.includes("--failed-only");
const targetStatus = process.argv.find((arg) => arg.startsWith("--status="))?.split("=")[1]?.trim().toLowerCase();
const orderId = process.argv.find((arg) => arg.startsWith("--order-id="))?.split("=")[1]?.trim();
const batchSize = Number(process.argv.find((arg) => arg.startsWith("--limit="))?.split("=")[1] ?? 500);
const offset = Number(process.argv.find((arg) => arg.startsWith("--offset="))?.split("=")[1] ?? 0);

async function main() {
  await connectDB();

  const where = and(
    eq(storeOrders.platform, "shopify"),
    isNotNull(orders.awb),
    isNull(orders.deletedAt),
    ...(failedOnly ? [isNotNull(storeOrders.trackingPushError)] : []),
    ...(targetStatus ? [eq(orders.status, targetStatus)] : []),
    ...(orderId ? [eq(orders.id, orderId)] : []),
  );

  const rows = await db
    .select({
      linkId: storeOrders.id,
      orderId: orders.id,
      orderNumber: orders.orderId,
      externalOrderId: storeOrders.externalOrderId,
      awb: orders.awb,
      status: orders.status,
      courierId: orders.courierId,
      serviceProvider: orders.serviceProvider,
      deliveredAt: orders.deliveredAt,
    })
    .from(storeOrders)
    .innerJoin(orders, eq(storeOrders.orderId, orders.id))
    .where(where)
    .orderBy(asc(storeOrders.createdAt), asc(storeOrders.id))
    .limit(Number.isFinite(batchSize) && batchSize > 0 ? batchSize : 500)
    .offset(Number.isFinite(offset) && offset > 0 ? offset : 0);

  const selectedRows = rows;

  let attempted = 0;
  let succeeded = 0;
  let failed = 0;

  for (const row of selectedRows) {
    if (!row.awb || !row.status) continue;
    attempted += 1;
    if (!apply) {
      logger.info(`${TAG} Would push ${row.orderNumber} (${row.status}) to Shopify ${row.externalOrderId}`);
      continue;
    }

    try {
      await notifyStoreOfShipment(
        {
          id: row.orderId,
          awb: row.awb,
          status: row.status,
          courierId: row.courierId,
          serviceProvider: row.serviceProvider,
        },
        row.status,
        // A backfill must preserve the courier's actual delivery instant. Using
        // the time of the repair would make the merchant timeline misleading.
        {
          notifyCustomer: false,
          ...(row.status === "delivered" && row.deliveredAt
            ? { eventTimestamp: row.deliveredAt }
            : {}),
        },
      );
      succeeded += 1;
    } catch (err) {
      failed += 1;
      logger.warn(
        `${TAG} Failed ${row.orderNumber} (${row.status}) to Shopify ${row.externalOrderId}: ${(err as Error).message}`,
      );
    }

    if (attempted % 25 === 0 || attempted === selectedRows.length) {
      logger.info(`${TAG} Progress: attempted=${attempted}/${selectedRows.length}, succeeded=${succeeded}, failed=${failed}`);
    }
  }

  logger.info(
    `${TAG} ${apply ? "Applied" : "Dry run"}: rows=${selectedRows.length}, attempted=${attempted}, succeeded=${succeeded}, failed=${failed}`,
  );
  if (!apply) logger.info(`${TAG} Re-run with --apply to push the current status for existing Shopify shipments.`);
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((err) => {
    logger.error(`${TAG} Failed`, err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDB();
  });
