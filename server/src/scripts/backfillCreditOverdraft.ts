import "dotenv/config";
import { and, eq, sql } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import { creditAccounts, creditTransactions, wallets, walletTransactions } from "../db/schema.js";

const TAG = "[BackfillCreditOverdraft]";
const money = (value: unknown) => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};

async function main() {
  const apply = process.argv.includes("--apply");
  await connectDB();
  const accounts = await db.select().from(creditAccounts).where(sql`${creditAccounts.creditLimit} > 0`);
  const pending = [] as Array<{ account: typeof accounts[number]; wallet: typeof wallets.$inferSelect; newBalance: number }>;
  for (const account of accounts) {
    const marker = await db.query.creditTransactions.findFirst({
      where: and(eq(creditTransactions.accountId, account.id), eq(creditTransactions.type, "overdraft_migration")),
    });
    const wallet = await db.query.wallets.findFirst({ where: eq(wallets.userId, account.userId) });
    if (!marker && wallet) pending.push({ account, wallet, newBalance: money(wallet.balance) - money(account.usedCredit) });
  }
  console.log(`${TAG} ${pending.length} account(s) require overdraft backfill`);
  for (const item of pending) console.log(`${TAG} user=${item.account.userId} balance=${money(item.wallet.balance)} used=${money(item.account.usedCredit)} -> ${item.newBalance}`);
  if (!apply) {
    console.log(`${TAG} Dry run only. Re-run with --apply to convert these accounts.`);
    return;
  }
  for (const item of pending) {
    await db.transaction(async (tx) => {
      const account = await tx.query.creditAccounts.findFirst({ where: eq(creditAccounts.id, item.account.id) });
      const wallet = await tx.query.wallets.findFirst({ where: eq(wallets.id, item.wallet.id) });
      if (!account || !wallet) return;
      const oldBalance = money(wallet.balance);
      const oldUsed = money(account.usedCredit);
      const newBalance = Math.round((oldBalance - oldUsed) * 100) / 100;
      await tx.update(wallets).set({ balance: String(newBalance), updatedAt: new Date() }).where(eq(wallets.id, wallet.id));
      await tx.update(creditAccounts).set({ usedCredit: String(Math.max(0, -newBalance)), updatedAt: new Date() }).where(eq(creditAccounts.id, account.id));

      const draws = await tx.select().from(creditTransactions).where(and(eq(creditTransactions.accountId, account.id), eq(creditTransactions.type, "draw")));
      for (const draw of draws) {
        const already = await tx.query.walletTransactions.findFirst({ where: sql`${walletTransactions.walletId} = ${wallet.id} AND ${walletTransactions.meta}->>'migratedCreditTransactionId' = ${draw.id}` });
        if (!already) {
          await tx.insert(walletTransactions).values({
            walletId: wallet.id,
            amount: draw.amount,
            currency: wallet.currency,
            type: "debit",
            reason: "Booking charge (migrated prepaid credit)",
            ref: draw.referenceId,
            meta: { ...(draw.metadata as Record<string, unknown> | null ?? {}), migratedCreditTransactionId: draw.id, walletOverdraft: true, historicalBackfill: true },
          });
        }
      }
      await tx.insert(creditTransactions).values({ accountId: account.id, userId: account.userId, type: "overdraft_migration", amount: String(oldUsed), balanceBefore: String(oldBalance), balanceAfter: String(newBalance), referenceType: "wallet", referenceId: wallet.id, reason: "Converted prepaid credit usage to wallet overdraft", metadata: { historicalBackfill: true } });
    });
  }
  console.log(`${TAG} Backfill complete for ${pending.length} account(s).`);
}

main().finally(() => disconnectDB().catch(() => {}));
