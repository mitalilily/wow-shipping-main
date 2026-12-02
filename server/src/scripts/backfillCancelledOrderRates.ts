import { and, eq, isNotNull, sql } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import logger from "../config/logger.js";
import { orders } from "../db/schema.js";
import { preserveOriginalRateInMetadata, zeroCancelledRateSnapshot } from "../utils/rateSnapshot.js";

const TAG = "[BackfillCancelledOrderRates]";

const dryRun = process.argv.includes("--dry-run");

async function main() {
  await connectDB();

  const rows = await db
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.status, "cancelled"),
        isNotNull(orders.rateSnapshot),
        sql`coalesce((${orders.rateSnapshot}->>'totalCharge')::numeric, 0) <> 0`,
      ),
    );

  logger.info(`${TAG} ${rows.length} cancelled order(s) need zeroed freight display`);
  if (dryRun || rows.length === 0) return;

  let updated = 0;
  for (const order of rows) {
    await db
      .update(orders)
      .set({
        rateSnapshot: zeroCancelledRateSnapshot(order.rateSnapshot),
        metadata: preserveOriginalRateInMetadata(order.metadata, order.rateSnapshot),
        updatedAt: new Date(),
      })
      .where(eq(orders.id, order.id));
    updated += 1;
  }

  logger.info(`${TAG} Updated ${updated}/${rows.length}`);
}

main()
  .catch((err) => {
    logger.error(`${TAG} Failed`, err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDB();
  });
