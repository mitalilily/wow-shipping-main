/**
 * Rewrite wallet-ledger entries that recorded the aggregator slug as the
 * courier.
 *
 * Refunds, RTO charges and lost-shipment credits used to store
 * `meta.courier_name = order.serviceProvider`, so the seller's wallet — and the
 * "Courier" filter built from those values — showed "shiprocket" instead of the
 * courier that actually carried the shipment. The writers now go through
 * resolveCourierLabel(); this repairs the rows written before that.
 *
 *   npx tsx src/scripts/backfillWalletCourierNames.ts          # report only
 *   npx tsx src/scripts/backfillWalletCourierNames.ts --apply
 *
 * Rows whose order has no courier row (manual orders) are left alone — the
 * provider slug is the only label there is for those.
 */
import "dotenv/config";
import { eq, sql } from "drizzle-orm";
import { connectDB, disconnectDB, db } from "../config/db.js";
import { walletTransactions, orders, couriers } from "../db/schema.js";
import logger from "../config/logger.js";

const TAG = "[BackfillWalletCourierNames]";

async function main() {
  const apply = process.argv.includes("--apply");
  await connectDB();

  const rows = await db
    .select({
      id: walletTransactions.id,
      stored: sql<string>`${walletTransactions.meta}->>'courier_name'`,
      courierName: couriers.name,
    })
    .from(walletTransactions)
    .innerJoin(orders, sql`${orders.id}::text = ${walletTransactions.ref}`)
    .innerJoin(couriers, eq(couriers.id, orders.courierId))
    .where(sql`${walletTransactions.meta}->>'courier_name' = ${orders.serviceProvider}`);

  logger.info(`${TAG} ${rows.length} ledger entr(ies) hold the provider slug and have a real courier`);
  for (const r of rows) {
    logger.info(`${TAG} ${r.id}: "${r.stored}" → "${r.courierName}"`);
  }

  if (!apply) {
    logger.info(`${TAG} Dry run. Re-run with --apply to rewrite them.`);
    return;
  }

  for (const r of rows) {
    await db
      .update(walletTransactions)
      .set({
        meta: sql`jsonb_set(${walletTransactions.meta}, '{courier_name}', to_jsonb(${r.courierName}::text))`,
      })
      .where(eq(walletTransactions.id, r.id));
  }
  logger.info(`${TAG} Updated ${rows.length} entr(ies).`);
}

main()
  .then(async () => {
    await disconnectDB();
    process.exit(0);
  })
  .catch(async (err) => {
    logger.error(`${TAG} Failed`, err);
    await disconnectDB().catch(() => {});
    process.exit(1);
  });
