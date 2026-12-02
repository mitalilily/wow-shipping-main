import { and, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { creditAccounts, creditTransactions, codRemittances, codSettlementAllocations, users, wallets, walletTransactions } from "../db/schema.js";
import { synchronizeCodRemittanceBatch } from "./codRemittanceBatches.js";
import { AppError } from "../utils/AppError.js";
import { TransactionType } from "./wallet.js";
import { synchronizeWalletCredit, overdraftUsed } from "./walletCredit.js";
import { consumeBookingFunds } from "./bookingFunds.js";

function money(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function available(limit: unknown, used: unknown): number {
  return Math.max(0, money(limit) - money(used));
}

export async function listCreditAccounts(search?: string, sellerIds?: string[] | null) {
  const rows = await db
    .select({
      id: creditAccounts.id,
      userId: creditAccounts.userId,
      creditLimit: creditAccounts.creditLimit,
      usedCredit: creditAccounts.usedCredit,
      isActive: creditAccounts.isActive,
      dueDate: creditAccounts.dueDate,
      statementFrequency: creditAccounts.statementFrequency,
      statementDay: creditAccounts.statementDay,
      usageAlertThresholdPercent: creditAccounts.usageAlertThresholdPercent,
      settlementModes: creditAccounts.settlementModes,
      updatedAt: creditAccounts.updatedAt,
      sellerName: users.businessName,
      name: users.name,
      email: users.email,
      sellerCode: users.sellerCode,
    })
    .from(creditAccounts)
    .innerJoin(users, eq(users.id, creditAccounts.userId))
    .where(and(isNull(creditAccounts.deletedAt), sellerIds?.length ? inArray(creditAccounts.userId, sellerIds) : undefined, search ? sql`${users.businessName} ILIKE ${`%${search}%`} OR ${users.name} ILIKE ${`%${search}%`} OR ${users.email} ILIKE ${`%${search}%`} OR ${users.sellerCode} ILIKE ${`%${search}%`}` : undefined))
    .orderBy(desc(creditAccounts.updatedAt));
  return rows.map((row) => ({ ...row, availableCredit: available(row.creditLimit, row.usedCredit) }));
}

export async function upsertCreditAccount(input: {
  userId: string;
  creditLimit: number;
  actorId?: string;
  dueDate?: string | null;
  statementFrequency?: string;
  statementDay?: number;
  usageAlertThresholdPercent?: number;
  settlementModes?: string[];
  isActive?: boolean;
}) {
  if (!Number.isFinite(input.creditLimit) || input.creditLimit < 0) throw new AppError(400, "Credit limit must be zero or greater");
  const existing = await db.query.creditAccounts.findFirst({ where: eq(creditAccounts.userId, input.userId) });
  if (existing && money(existing.usedCredit) > input.creditLimit) throw new AppError(400, "Credit limit cannot be lower than used credit");
  return db.transaction(async (tx) => {
    const [account] = await tx
      .insert(creditAccounts)
      .values({
        userId: input.userId,
        creditLimit: String(input.creditLimit),
        dueDate: input.dueDate ? new Date(input.dueDate) : null,
        statementFrequency: input.statementFrequency ?? "monthly",
        statementDay: input.statementDay ?? 1,
        usageAlertThresholdPercent: input.usageAlertThresholdPercent ?? 80,
        settlementModes: input.settlementModes ?? ["cod_deduction", "manual"],
        isActive: input.isActive ?? true,
        deletedAt: null,
      })
      .onConflictDoUpdate({
        target: creditAccounts.userId,
        set: {
          creditLimit: String(input.creditLimit),
          dueDate: input.dueDate ? new Date(input.dueDate) : null,
          statementFrequency: input.statementFrequency ?? "monthly",
          statementDay: input.statementDay ?? 1,
          usageAlertThresholdPercent: input.usageAlertThresholdPercent ?? 80,
          settlementModes: input.settlementModes ?? ["cod_deduction", "manual"],
          isActive: input.isActive ?? (existing?.isActive ?? true),
          deletedAt: null,
          updatedAt: new Date(),
        },
      })
      .returning();
    if (!account) throw new AppError(500, "Credit account could not be saved");

    const oldLimit = money(existing?.creditLimit);
    const newLimit = money(account.creditLimit);
    if (!existing || oldLimit !== newLimit) {
      await tx.insert(creditTransactions).values({
        accountId: account.id,
        userId: input.userId,
        type: existing ? "limit_updated" : "limit_assigned",
        amount: String(newLimit),
        balanceBefore: String(oldLimit),
        balanceAfter: String(newLimit),
        referenceType: "credit_account",
        referenceId: account.id,
        reason: existing ? "Prepaid credit limit updated" : "Prepaid credit limit assigned",
        metadata: {
          previousLimit: oldLimit,
          newLimit,
          assignedBy: input.actorId ?? null,
        },
      });
    }
    return { ...account, availableCredit: available(account.creditLimit, account.usedCredit) };
  });
}

export async function setCreditAccountActive(input: { userId: string; isActive: boolean; actorId?: string }) {
  return db.transaction(async (tx) => {
    const account = await tx.query.creditAccounts.findFirst({ where: and(eq(creditAccounts.userId, input.userId), isNull(creditAccounts.deletedAt)) });
    if (!account) throw new AppError(404, "Credit limit not found");
    if (account.isActive === input.isActive) return { ...account, availableCredit: available(account.creditLimit, account.usedCredit) };
    const [updated] = await tx.update(creditAccounts).set({ isActive: input.isActive, updatedAt: new Date() }).where(and(eq(creditAccounts.id, account.id), isNull(creditAccounts.deletedAt))).returning();
    if (!updated) throw new AppError(409, "Credit limit changed; please refresh and retry");
    await tx.insert(creditTransactions).values({
      accountId: account.id,
      userId: input.userId,
      type: "status_changed",
      amount: "0",
      balanceBefore: account.usedCredit,
      balanceAfter: account.usedCredit,
      referenceType: "credit_account",
      referenceId: account.id,
      reason: `Prepaid credit limit ${input.isActive ? "activated" : "deactivated"}`,
      metadata: { isActive: input.isActive, changedBy: input.actorId ?? null },
    });
    return { ...updated, availableCredit: available(updated.creditLimit, updated.usedCredit) };
  });
}

export async function deleteCreditAccount(input: { userId: string; actorId?: string }) {
  return db.transaction(async (tx) => {
    const account = await tx.query.creditAccounts.findFirst({ where: and(eq(creditAccounts.userId, input.userId), isNull(creditAccounts.deletedAt)) });
    if (!account) throw new AppError(404, "Credit limit not found");
    const wallet = await tx.query.wallets.findFirst({ where: eq(wallets.userId, input.userId) });
    const used = money(account.usedCredit);
    const walletBalance = money(wallet?.balance);
    if (used > 0 || walletBalance < 0) {
      throw new AppError(400, "Credit limit cannot be deleted while credit is outstanding; settle or recharge the seller first");
    }
    const [deleted] = await tx.update(creditAccounts).set({ isActive: false, deletedAt: new Date(), updatedAt: new Date() }).where(and(eq(creditAccounts.id, account.id), isNull(creditAccounts.deletedAt), sql`${creditAccounts.usedCredit} = ${account.usedCredit}`)).returning({ id: creditAccounts.id });
    if (!deleted) throw new AppError(409, "Credit limit changed; please refresh and retry");
    await tx.insert(creditTransactions).values({
      accountId: account.id,
      userId: input.userId,
      type: "account_deleted",
      amount: "0",
      balanceBefore: account.usedCredit,
      balanceAfter: account.usedCredit,
      referenceType: "credit_account",
      referenceId: account.id,
      reason: "Prepaid credit limit deleted by admin",
      metadata: { deletedBy: input.actorId ?? null, preservedAsAudit: true },
    });
    return { id: account.id, deleted: true };
  });
}

export async function getCreditSummary(userId: string) {
  const account = await db.query.creditAccounts.findFirst({ where: and(eq(creditAccounts.userId, userId), isNull(creditAccounts.deletedAt)) });
  const transactions = account
    ? await db.select().from(creditTransactions).where(eq(creditTransactions.accountId, account.id)).orderBy(desc(creditTransactions.createdAt))
    : [];
  return {
    account: account
      ? { ...account, availableCredit: available(account.creditLimit, account.usedCredit) }
      : { creditLimit: 0, usedCredit: 0, availableCredit: 0, isActive: false },
    transactions,
  };
}

export async function listCreditTransactions(userId?: string) {
  const conditions = userId ? eq(creditTransactions.userId, userId) : undefined;
  return db
    .select({
      id: creditTransactions.id,
      accountId: creditTransactions.accountId,
      userId: creditTransactions.userId,
      type: creditTransactions.type,
      amount: creditTransactions.amount,
      balanceBefore: creditTransactions.balanceBefore,
      balanceAfter: creditTransactions.balanceAfter,
      referenceType: creditTransactions.referenceType,
      referenceId: creditTransactions.referenceId,
      reason: creditTransactions.reason,
      metadata: creditTransactions.metadata,
      createdAt: creditTransactions.createdAt,
      sellerName: users.businessName,
      sellerCode: users.sellerCode,
      email: users.email,
    })
    .from(creditTransactions)
    .innerJoin(users, eq(users.id, creditTransactions.userId))
    .where(conditions)
    .orderBy(desc(creditTransactions.createdAt));
}

/** Booking debit using the seller's assigned wallet overdraft floor. */
export async function debitWalletOrCredit(
  tx: any,
  input: { userId: string; amount: number; reason: string; ref: string; meta?: Record<string, unknown>; bookingAttemptId?: string },
) {
  if (input.amount <= 0) return { walletAmount: 0, creditAmount: 0 };
  await tx.execute(sql`SELECT id FROM wallets WHERE user_id=${input.userId} FOR UPDATE`);
  const wallet = await tx.query.wallets.findFirst({ where: eq(wallets.userId, input.userId) });
  if (!wallet) throw new AppError(404, "Wallet not found for user");
  await tx.execute(sql`SELECT id FROM credit_accounts WHERE user_id=${input.userId} AND deleted_at IS NULL FOR UPDATE`);
  const account = await tx.query.creditAccounts.findFirst({ where: and(eq(creditAccounts.userId, input.userId), isNull(creditAccounts.deletedAt)) });
  const walletBalance = money(wallet.balance);
  const limit = account?.isActive ? money(account.creditLimit) : 0;
  const nextBalance = Math.round((walletBalance - input.amount) * 100) / 100;
  if (input.bookingAttemptId) await consumeBookingFunds(tx, input.bookingAttemptId, input.userId, input.amount);
  if (!input.bookingAttemptId && nextBalance < -limit) {
    throw new AppError(400, "Insufficient wallet balance and prepaid credit limit");
  }
  const [updated] = await tx.update(wallets).set({ balance: String(nextBalance), updatedAt: new Date() }).where(and(eq(wallets.id, wallet.id), sql`${wallets.balance} = ${wallet.balance}`)).returning();
  if (!updated) throw new AppError(409, "Wallet balance changed; please retry booking");
  const [walletTransaction] = await tx.insert(walletTransactions).values({ walletId: wallet.id, amount: String(input.amount), currency: updated.currency, type: TransactionType.DEBIT, reason: input.reason, ref: input.ref, meta: { ...input.meta, walletOverdraft: nextBalance < 0, walletBalanceBefore: walletBalance, walletBalanceAfter: nextBalance, creditSyncVersion: 1 } }).returning();
  const beforeUsed = Math.max(0, -walletBalance);
  const afterUsed = Math.max(0, -nextBalance);
  await synchronizeWalletCredit(tx,{ userId: input.userId, beforeBalance: walletBalance, afterBalance: nextBalance, walletTransactionId: walletTransaction.id, type: "draw", referenceType: "order", referenceId: input.ref, reason: "Wallet overdraft used for booking", metadata: { ...input.meta, walletOverdraft: true } });
  return { walletAmount: input.amount, creditAmount: Math.max(0, afterUsed - beforeUsed) };
}

export async function getCreditSettlementPreview(remittanceIds: string[]) {
  const ids = [...new Set(remittanceIds.filter((id) => typeof id === "string" && id.trim()).map((id) => id.trim()))];
  if (!ids.length) throw new AppError(400, "Select at least one remittance");
  const rows = await db.select({ id: codRemittances.id, userId: codRemittances.userId, remittableAmount: codRemittances.remittableAmount, status: codRemittances.status, sellerName: users.businessName, name: users.name, email: users.email, sellerCode: users.sellerCode }).from(codRemittances).innerJoin(users, eq(users.id, codRemittances.userId)).where(inArray(codRemittances.id, ids));
  if (!rows.length) throw new AppError(404, "Selected remittances were not found or are no longer available");
  const grouped = new Map<string, typeof rows>();
  for (const row of rows) (grouped.get(row.userId) ?? (grouped.set(row.userId, []), grouped.get(row.userId)!)).push(row);
  const result: Array<{
    userId: string;
    seller: { name: string | null; email: string | null; sellerCode: string | null };
    remittanceIds: string[];
    totalRemittance: number;
    assignedLimit: number;
    usedCredit: number;
    availableCredit: number;
    usedCreditAfterSettlement: number;
    availableCreditAfterSettlement: number;
    creditAdjustment: number;
    bankPayout: number;
    hasInvalidRows: boolean;
  }> = [];
  for (const [userId, sellerRows] of grouped) {
    const account = await db.query.creditAccounts.findFirst({ where: and(eq(creditAccounts.userId, userId), isNull(creditAccounts.deletedAt)) });
    const total = sellerRows.reduce((sum, row) => sum + money(row.remittableAmount), 0);
    const wallet = await db.query.wallets.findFirst({ where:eq(wallets.userId,userId) });
    const used = account ? overdraftUsed(wallet?.balance ?? 0) : 0;
    const adjustment = Math.min(total, used);
    const limit = money(account?.creditLimit);
    const usedAfterSettlement = Math.max(0, used - adjustment);
    result.push({ userId, seller: { name: sellerRows[0]?.sellerName ?? sellerRows[0]?.name, email: sellerRows[0]?.email, sellerCode: sellerRows[0]?.sellerCode }, remittanceIds: sellerRows.map((row) => row.id), totalRemittance: total, assignedLimit: limit, usedCredit: used, availableCredit: available(limit, used), usedCreditAfterSettlement: usedAfterSettlement, availableCreditAfterSettlement: available(limit, usedAfterSettlement), creditAdjustment: adjustment, bankPayout: Math.max(0, total - adjustment), hasInvalidRows: sellerRows.some((row) => row.status !== "pending") });
  }
  return result;
}

export async function settleRemittancesAgainstCredit(input: { remittanceIds: string[]; utrNumber?: string; adminId: string }) {
  const remittanceIds = [...new Set(input.remittanceIds.filter((id) => typeof id === "string" && id.trim()).map((id) => id.trim()))];
  if (!remittanceIds.length) throw new AppError(400, "Select at least one remittance");
  return db.transaction(async (tx) => {
    // Do not interpolate a JavaScript array into `ANY(...::uuid[])`: Drizzle
    // expands it as a SQL record, which PostgreSQL cannot cast to uuid[]. Bind
    // every UUID as its own typed value, lock the exact remittance rows, then
    // read their current state inside the same transaction.
    const lockedIds = sql.join(remittanceIds.map((id) => sql`${id}::uuid`), sql`, `);
    await tx.execute(sql`SELECT id FROM cod_remittances WHERE id IN (${lockedIds}) FOR UPDATE`);
    const rows = await tx.select().from(codRemittances).where(inArray(codRemittances.id, remittanceIds));
    if (rows.length !== remittanceIds.length) throw new AppError(404, "One or more remittances were not found");
    if (rows.some((row) => row.status !== "pending")) throw new AppError(400, "Only pending remittances can be credit-adjusted");
    const userIds = [...new Set(rows.map((row) => row.userId))].sort();
    const results: Array<{ userId: string; totalRemittance: number; creditAdjustment: number; bankPayout: number; usedCreditAfterSettlement: number; availableCreditAfterSettlement: number }> = [];
    for (const userId of userIds) {
      const sellerRows = rows.filter((row) => row.userId === userId);
      const total = sellerRows.reduce((sum, row) => sum + money(row.remittableAmount), 0);
      // Lock the seller's ledger sources before calculating the adjustment.
      // A booking or recharge cannot otherwise change the balance between this
      // read and the settlement write.
      await tx.execute(sql`SELECT id FROM wallets WHERE user_id = ${userId} FOR UPDATE`);
      await tx.execute(sql`SELECT id FROM credit_accounts WHERE user_id = ${userId} AND deleted_at IS NULL FOR UPDATE`);
      const account = await tx.query.creditAccounts.findFirst({ where: and(eq(creditAccounts.userId, userId), isNull(creditAccounts.deletedAt)) });
      const wallet = await tx.query.wallets.findFirst({ where:eq(wallets.userId,userId) });
      const used = account ? overdraftUsed(wallet?.balance ?? 0) : 0;
      if (wallet && account) await synchronizeWalletCredit(tx,{ userId, beforeBalance:Number(wallet.balance), afterBalance:Number(wallet.balance), reason:"Credit usage reconciled before COD settlement" });
      const adjustment = Math.min(total, used);
      const payout = Math.max(0, total - adjustment);
      const limit = money(account?.creditLimit);
      const usedAfterSettlement = Math.max(0, used - adjustment);
      if (payout > 0 && !input.utrNumber?.trim()) throw new AppError(400, "UTR is required when a bank payout is due");
      if (adjustment > 0) {
        if (!account) throw new AppError(400, "Credit account not found");
        if (!wallet) throw new AppError(404, "Wallet not found for seller");
        const currentWalletBalance = money(wallet?.balance);
        const afterWalletBalance = Math.round((currentWalletBalance + adjustment) * 100) / 100;
        await tx.update(wallets).set({ balance: String(afterWalletBalance), updatedAt: new Date() }).where(eq(wallets.id, wallet.id));
        const [settlementWalletTransaction] = await tx.insert(walletTransactions).values({ walletId: wallet.id, amount: String(adjustment), currency: wallet.currency, type: TransactionType.CREDIT, reason: "COD remittance repayment of wallet overdraft", ref: sellerRows[0].id, meta: { remittanceIds: sellerRows.map((row) => row.id), bankPayout: payout, walletOverdraftRepayment: true } }).returning();
        const settlementRef = sellerRows[0].id;
        await synchronizeWalletCredit(tx,{ userId, beforeBalance:currentWalletBalance, afterBalance:afterWalletBalance, walletTransactionId:settlementWalletTransaction.id, type:"cod_adjustment", referenceType:"cod_settlement", referenceId:settlementRef, reason:"COD remittance adjusted against prepaid credit", metadata:{ remittanceIds:sellerRows.map((row)=>row.id),bankPayout:payout } });
      }
      await tx.insert(codSettlementAllocations).values({ userId, remittanceIds: sellerRows.map((row) => row.id), totalRemittance: String(total), creditAdjusted: String(adjustment), bankPayout: String(payout), utrNumber: input.utrNumber?.trim() || null, adminId: input.adminId, mode: "credit_adjustment" });
      for (const row of sellerRows) {
        await tx.update(codRemittances).set({ status: "remitted", creditedAt: new Date(), utrNumber: input.utrNumber?.trim() || null, notes: `Credit adjustment ₹${adjustment.toFixed(2)}; bank payout ₹${payout.toFixed(2)}`, updatedAt: new Date() }).where(eq(codRemittances.id, row.id));
        // Keep CRF reporting in lockstep with the financial settlement. This
        // moves the row out of Upcoming COD and into its completed UTR/date
        // batch before the same transaction commits.
        await synchronizeCodRemittanceBatch(row.id, tx, "Credit adjustment");
      }
      results.push({ userId, totalRemittance: total, creditAdjustment: adjustment, bankPayout: payout, usedCreditAfterSettlement: usedAfterSettlement, availableCreditAfterSettlement: available(limit, usedAfterSettlement) });
    }
    return { results, credited: rows.length, failed: 0 };
  });
}
