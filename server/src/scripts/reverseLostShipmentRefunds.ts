/**
 * Removes the legacy automatic lost-shipment wallet refunds.
 *
 * These credits were issued by tracking ingestion even though lost/damaged
 * shipments are not wallet-refund events. The correction deliberately removes
 * the invalid ledger rows (rather than adding visible debit rows), restores
 * each wallet balance, and synchronizes prepaid-credit usage with that balance.
 *
 * Safe to run repeatedly: after a successful run no matching rows remain.
 * Defaults to a dry run; pass --apply to make the correction.
 */
import "dotenv/config";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import { creditAccounts, walletTransactions, wallets } from "../db/schema.js";

const TAG = "[ReverseLostShipmentRefunds]";
const REASON = "Shipment Lost - Platform Refund";
const CREDIT = "credit";

const money = (value: unknown): number => {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
};

type RefundRow = {
  id: string;
  walletId: string;
  amount: string;
};

function groupRefunds(rows: RefundRow[]) {
  const grouped = new Map<string, RefundRow[]>();
  for (const row of rows) grouped.set(row.walletId, [...(grouped.get(row.walletId) ?? []), row]);
  return grouped;
}

async function loadRefundRows() {
  return db
    .select({ id: walletTransactions.id, walletId: walletTransactions.walletId, amount: walletTransactions.amount })
    .from(walletTransactions)
    .where(and(eq(walletTransactions.reason, REASON), eq(walletTransactions.type, CREDIT)));
}

async function main() {
  const apply = process.argv.includes("--apply");
  await connectDB();

  const preview = await loadRefundRows();
  const previewGroups = groupRefunds(preview);
  const previewTotal = preview.reduce((sum, row) => sum + money(row.amount), 0);
  console.log(`${TAG} Found ${preview.length} invalid refund row(s) across ${previewGroups.size} wallet(s), total ₹${previewTotal.toFixed(2)}.`);
  for (const [walletId, rows] of [...previewGroups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    console.log(`${TAG} wallet=${walletId} rows=${rows.length} remove=₹${rows.reduce((sum, row) => sum + money(row.amount), 0).toFixed(2)}`);
  }

  if (!apply) {
    console.log(`${TAG} Dry run only. Re-run with --apply to correct balances and remove the invalid history.`);
    return;
  }
  if (!preview.length) {
    console.log(`${TAG} Nothing to correct.`);
    return;
  }

  await db.transaction(async (tx) => {
    const walletIds = [...previewGroups.keys()].sort();
    // Match the normal credit-settlement lock ordering: accounts first, then
    // wallets. This makes the correction safe alongside live bookings.
    const affectedWallets = await tx
      .select({ id: wallets.id, userId: wallets.userId })
      .from(wallets)
      .where(inArray(wallets.id, walletIds));
    const userIds = [...new Set(affectedWallets.map((wallet) => wallet.userId))].sort();
    if (userIds.length) {
      await tx.execute(sql`SELECT id FROM credit_accounts WHERE user_id IN (${sql.join(userIds.map((id) => sql`${id}::uuid`), sql`, `)}) AND deleted_at IS NULL ORDER BY user_id FOR UPDATE`);
    }
    await tx.execute(sql`SELECT id FROM wallets WHERE id IN (${sql.join(walletIds.map((id) => sql`${id}::uuid`), sql`, `)}) ORDER BY id FOR UPDATE`);

    // Re-read after locking. If a legacy process wrote a matching row while
    // this task was waiting for the wallet lock, it is included in the same
    // atomic correction rather than being left behind.
    const rows = await tx
      .select({ id: walletTransactions.id, walletId: walletTransactions.walletId, amount: walletTransactions.amount })
      .from(walletTransactions)
      .where(and(inArray(walletTransactions.walletId, walletIds), eq(walletTransactions.reason, REASON), eq(walletTransactions.type, CREDIT)));
    const groups = groupRefunds(rows);

    for (const [walletId, refundRows] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const wallet = await tx.query.wallets.findFirst({ where: eq(wallets.id, walletId) });
      if (!wallet) throw new Error(`Wallet ${walletId} disappeared during reversal`);

      const amountToRemove = refundRows.reduce((sum, row) => sum + money(row.amount), 0);
      const correctedBalance = Math.round((money(wallet.balance) - amountToRemove) * 100) / 100;
      await tx.update(wallets).set({ balance: String(correctedBalance), updatedAt: new Date() }).where(eq(wallets.id, wallet.id));

      const account = await tx.query.creditAccounts.findFirst({
        where: and(eq(creditAccounts.userId, wallet.userId), isNull(creditAccounts.deletedAt)),
      });
      if (account) {
        // Wallet overdraft is the source of truth for prepaid-credit usage.
        // No credit-transaction row is added: the removed lost-refund rows
        // never created one, and this repair must leave no seller-facing trace.
        await tx.update(creditAccounts).set({ usedCredit: String(Math.max(0, -correctedBalance)), updatedAt: new Date() }).where(eq(creditAccounts.id, account.id));
      }
    }

    await tx.delete(walletTransactions).where(inArray(walletTransactions.id, rows.map((row) => row.id)));
    console.log(`${TAG} Applied correction: removed ${rows.length} invalid refund row(s) totaling ₹${rows.reduce((sum, row) => sum + money(row.amount), 0).toFixed(2)}.`);
  });
}

main().finally(() => disconnectDB().catch(() => {}));
