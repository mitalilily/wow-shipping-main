/**
 * Backfill the booking timestamp from the debit written by the booking flow.
 *
 * The debit is created in the same transaction as the booked order, after the
 * courier has returned an AWB. This is the reliable historical signal for
 * older Shopify and bulk bookings. The operation is idempotent and never
 * overwrites an existing timestamp.
 *
 *   npm run backfill:awb-assigned-at -- --apply
 */
import "dotenv/config";
import { sql } from "drizzle-orm";
import { connectDB, disconnectDB, db } from "../config/db.js";
import logger from "../config/logger.js";

const TAG = "[BackfillAwbAssignedAt]";
const APPLY = process.argv.includes("--apply");

async function main() {
  await connectDB();

  // This guard makes deployment safe even when the host has not run Drizzle
  // migrations separately.
  await db.execute(sql`
    ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS awb_assigned_at timestamptz
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS orders_awb_assigned_at_idx
    ON orders (awb_assigned_at)
  `);

  const result = await db.execute(sql`
    SELECT COUNT(*)::int AS value
    FROM orders o
    WHERE o.awb IS NOT NULL
      AND o.awb_assigned_at IS NULL
      AND EXISTS (
        SELECT 1
        FROM wallets w
        JOIN wallet_transactions wt ON wt.wallet_id = w.id
        WHERE w.user_id = o.user_id
          AND wt.type = 'debit'
          AND (wt.ref = o.order_id OR wt.meta->>'order_number' = o.order_id)
      )
  `);
  const rows = ((result as unknown as { rows?: Array<{ value: number }> }).rows ?? result) as Array<{ value: number }>;
  const eligible = rows[0]?.value ?? 0;
  logger.info(`${TAG} ${APPLY ? "APPLY" : "DRY RUN"} — ${eligible} order(s) eligible`);

  if (APPLY) {
    const updated = await db.execute(sql`
      UPDATE orders o
      SET awb_assigned_at = (
        SELECT MIN(wt.created_at)
        FROM wallets w
        JOIN wallet_transactions wt ON wt.wallet_id = w.id
        WHERE w.user_id = o.user_id
          AND wt.type = 'debit'
          AND (wt.ref = o.order_id OR wt.meta->>'order_number' = o.order_id)
      )
      WHERE o.awb IS NOT NULL
        AND o.awb_assigned_at IS NULL
        AND EXISTS (
          SELECT 1
          FROM wallets w
          JOIN wallet_transactions wt ON wt.wallet_id = w.id
          WHERE w.user_id = o.user_id
            AND wt.type = 'debit'
            AND (wt.ref = o.order_id OR wt.meta->>'order_number' = o.order_id)
        )
    `);
    logger.info(`${TAG} Updated ${(updated as unknown as { rowCount?: number }).rowCount ?? 0} order(s)`);
  } else {
    logger.info(`${TAG} Dry run only; rerun with --apply to write timestamps`);
  }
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
