import { and, eq, isNull, sql } from "drizzle-orm";
import { creditAccounts, creditTransactions } from "../db/schema.js";

export function walletMoney(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error("Invalid wallet amount");
  return Math.sign(n) * Math.round((Math.abs(n) + Number.EPSILON) * 100) / 100;
}

export function overdraftUsed(balance: unknown): number { return Math.max(0, -walletMoney(balance)); }

/** Caller must hold the wallet row lock in this transaction. Always wallet -> credit. */
export async function synchronizeWalletCredit(tx: any, input: {
  userId: string; beforeBalance: number; afterBalance: number; walletTransactionId?: string;
  type?: string; reason?: string; referenceType?: string; referenceId?: string; metadata?: Record<string, unknown>;
}) {
  await tx.execute(sql`SELECT id FROM credit_accounts WHERE user_id=${input.userId} AND deleted_at IS NULL FOR UPDATE`);
  const account = await tx.query.creditAccounts.findFirst({ where: and(eq(creditAccounts.userId, input.userId), isNull(creditAccounts.deletedAt)) });
  if (!account) return null;
  const before = overdraftUsed(input.beforeBalance), after = overdraftUsed(input.afterBalance), stored = walletMoney(account.usedCredit);
  const metadata = { ...input.metadata, walletTransactionId: input.walletTransactionId ?? null, walletBalanceBefore: input.beforeBalance, walletBalanceAfter: input.afterBalance, creditSyncVersion: 1 };
  if (stored !== before) {
    await tx.insert(creditTransactions).values({ accountId: account.id, userId: input.userId, type: "usage_reconciliation", amount: String(Math.abs(stored - before)), balanceBefore: String(stored), balanceAfter: String(before), referenceType: "wallet_reconciliation", referenceId: input.walletTransactionId ?? account.id, reason: "Stored credit usage reconciled to the locked wallet overdraft; no wallet cash moved", metadata: { ...metadata, reconciliationOnly: true } });
  }
  if (before !== after) {
    await tx.insert(creditTransactions).values({ accountId: account.id, userId: input.userId, type: input.type ?? (after > before ? "draw" : "wallet_repayment"), amount: String(Math.abs(after - before)), balanceBefore: String(before), balanceAfter: String(after), referenceType: input.referenceType ?? "wallet_transaction", referenceId: input.referenceId ?? input.walletTransactionId ?? account.id, reason: input.reason ?? "Wallet movement synchronized with prepaid credit usage", metadata });
  }
  if (stored !== after) await tx.update(creditAccounts).set({ usedCredit: String(after), updatedAt: new Date() }).where(eq(creditAccounts.id, account.id));
  return { account, before, after, reconciled: stored !== before };
}
