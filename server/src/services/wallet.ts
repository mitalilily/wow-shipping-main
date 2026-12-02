import { and, asc, desc, eq, gte, lte, sql, ilike, or, isNotNull, count } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, wallets, walletTransactions, users } from "../db/schema.js";
import type { Pagination } from "../types/index.js";
import { AppError } from "../utils/AppError.js";
import logger from "../config/logger.js";
import { parseDateFilterBoundary } from "../utils/dateFilters.js";
import { createHash } from "node:crypto";
import { synchronizeWalletCredit, walletMoney } from "./walletCredit.js";

// Wallet transaction type enum (inlined from old model)
export enum TransactionType {
  CREDIT = "credit",
  DEBIT = "debit",
}
export const TRANSACTION_TYPES = Object.values(TransactionType);

export type IWallet = typeof wallets.$inferSelect;
export type IWalletTransaction = typeof walletTransactions.$inferSelect;

export class WalletError extends AppError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = "WalletError";
  }
}

// numeric columns come back as strings — helper to coerce
function toNum(v: string | number | null | undefined): number {
  if (v === null || v === undefined) return 0;
  return typeof v === "number" ? v : Number(v);
}

// ── Wallet lifecycle ──

/**
 * Creates a wallet for a user. Idempotent — returns existing wallet if one exists.
 */
export async function createWallet(userId: string): Promise<IWallet> {
  const existing = await db.query.wallets.findFirst({ where: eq(wallets.userId, userId) });
  if (existing) return existing;

  const [wallet] = await db.insert(wallets).values({ userId }).returning();
  logger.info(`[Wallet] Created wallet for userId=${userId} walletId=${wallet.id}`);
  return wallet;
}

/**
 * Get wallet by userId. Throws if not found.
 */
export async function getWalletByUserId(userId: string): Promise<IWallet> {
  const wallet = await db.query.wallets.findFirst({ where: eq(wallets.userId, userId) });
  if (!wallet) throw new WalletError(404, "Wallet not found for this user");
  return wallet;
}

/**
 * Get wallet balance for a user.
 */
export async function getBalance(userId: string): Promise<{ balance: number; currency: string }> {
  const wallet = await getWalletByUserId(userId);
  return { balance: toNum(wallet.balance), currency: wallet.currency };
}

// ── Core mutation: single point of wallet balance change ──

export interface CreateTransactionInput {
  walletId: string;
  amount: number;
  type: TransactionType;
  reason: string;
  ref?: string;
  meta?: Record<string, unknown>;
  idempotencyKey?: string;
}

type WalletTransactionExecutor = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type WalletMutation = {
  transaction: IWalletTransaction;
  wallet: IWallet;
  replayed?: boolean;
};

/** Use this form when the debit must be committed with another record update. */
export async function createWalletTransactionInTransaction(
  executor: WalletTransactionExecutor,
  input: CreateTransactionInput,
): Promise<WalletMutation> {
  return mutateWalletTransaction(executor, input, false);
}

// Only the trusted admin adjustment service may request an unbounded debit.
// Never derive this policy from request payloads or caller-supplied metadata.
async function mutateWalletTransaction(
  executor: WalletTransactionExecutor,
  input: CreateTransactionInput,
  allowAdminOverdraft: boolean,
): Promise<WalletMutation> {
  const { walletId, type, reason, ref, meta } = input;
  if (!Number.isFinite(input.amount) || input.amount <= 0) throw new WalletError(400, "Transaction amount must be positive");
  const amount = walletMoney(input.amount);
  if (amount <= 0) throw new WalletError(400, "Transaction amount must be at least one paisa");
  if (!TRANSACTION_TYPES.includes(type)) throw new WalletError(400, "Invalid wallet transaction type");
  const fingerprint = createHash("sha256").update(JSON.stringify({ amount, type, reason, ref, adjustedBy: meta?.adjustedBy, notes: meta?.notes })).digest("hex");
  if (input.idempotencyKey) {
    await executor.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`wallet:${walletId}:${input.idempotencyKey}`},0))`);
    const existing = await executor.query.walletTransactions.findFirst({ where: and(eq(walletTransactions.walletId,walletId),sql`${walletTransactions.meta}->>'idempotencyKey'=${input.idempotencyKey}`) });
    if (existing) {
      if ((existing.meta as any)?.requestFingerprint !== fingerprint) throw new WalletError(409,"This adjustment reference was already used with different details");
      const current = await executor.query.wallets.findFirst({ where:eq(wallets.id,walletId) });
      if (!current) throw new WalletError(404,"Wallet not found");
      return { transaction: existing, wallet: current, replayed: true };
    }
  }

  const isDebit = type === TransactionType.DEBIT;
  const delta = isDebit ? -amount : amount;
  const whereClause = isDebit && !allowAdminOverdraft
    ? and(eq(wallets.id, walletId), gte(wallets.balance, String(amount)))
    : eq(wallets.id, walletId);
  const [wallet] = await executor.update(wallets).set({
    balance: sql`${wallets.balance} + ${delta}`,
    updatedAt: new Date(),
  }).where(whereClause).returning();

  if (!wallet) {
    if (isDebit && !allowAdminOverdraft) throw new WalletError(400, "Insufficient wallet balance");
    throw new WalletError(404, "Wallet not found");
  }

  const [transaction] = await executor.insert(walletTransactions).values({
    walletId,
    amount: String(amount),
    currency: wallet.currency,
    type,
    reason,
    ref,
    meta: { ...meta, walletBalanceBefore: walletMoney(Number(wallet.balance)-delta), walletBalanceAfter: Number(wallet.balance), creditSyncVersion: 1, ...(allowAdminOverdraft && isDebit ? { debitPolicy: "admin_manual_unbounded", bookingCreditLimitUnchanged: true } : {}), ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey, requestFingerprint: fingerprint } : {}) },
  }).returning();
  const isWeight = meta?.source === "weight_discrepancy";
  await synchronizeWalletCredit(executor, { userId: wallet.userId, beforeBalance: walletMoney(Number(wallet.balance)-delta), afterBalance: Number(wallet.balance), walletTransactionId: transaction.id,
    type: isWeight ? "weight_credit" : meta?.adjustedBy ? "manual_adjustment" : undefined,
    referenceType: isWeight ? "weight_discrepancy" : "wallet_transaction", referenceId: isWeight ? String(meta?.discrepancy_id) : transaction.id,
    reason: isWeight ? "Weight adjustment repaid wallet overdraft" : `Credit usage synchronized: ${reason}`, metadata: meta });
  return { transaction, wallet };
}

/**
 * The single point of mutation for all wallet balance changes.
 *
 * Uses atomic SQL `balance + delta` to avoid read-then-write race conditions.
 * Generic debits require sufficient cash; only adjustWallet can bypass that rule.
 *
 * Every call creates an immutable wallet_transaction record.
 */
export async function createWalletTransaction(
  input: CreateTransactionInput,
): Promise<IWalletTransaction> {
  return recordWalletTransaction(input, false);
}

async function recordWalletTransaction(
  input: CreateTransactionInput,
  allowAdminOverdraft: boolean,
): Promise<IWalletTransaction> {
  const { walletId, type, reason } = input;

  const { transaction: txn, wallet: updated, replayed } = await db.transaction((tx) => mutateWalletTransaction(tx,input,allowAdminOverdraft));
  const amount = Number(txn.amount);
  const isDebit = type === TransactionType.DEBIT;

  const newBalance = toNum(updated.balance);
  logger.info(
    `[Wallet] ${type} ₹${amount} walletId=${walletId} reason="${reason}" newBalance=${newBalance}`,
  );

  // Low-balance alert — fires once when the balance crosses the threshold downward.
  const LOW_BALANCE_THRESHOLD = Number(process.env.WALLET_LOW_BALANCE_THRESHOLD ?? 250);
  if (
    !replayed && isDebit &&
    newBalance < LOW_BALANCE_THRESHOLD &&
    newBalance + amount >= LOW_BALANCE_THRESHOLD
  ) {
    (async () => {
      const { notifyAsync, notifyAdmins } = await import("./notificationService.js");
      const userId = updated.userId;
      notifyAsync({
        userId,
        event: "wallet.low_balance",
        data: { balance: newBalance },
      });
      const seller = await db.query.users.findFirst({
        where: eq(users.id, userId),
        columns: { name: true, firstName: true, email: true },
      });
      notifyAdmins("admin.low_wallet_alert", {
        balance: newBalance,
        sellerName: seller?.name ?? seller?.firstName ?? "A seller",
      });
    })().catch(() => {});
  }

  return txn;
}

// ── Cancellation refund (idempotent) ──

/** Ledger reason used for every freight refund on a cancelled order. */
export const CANCELLATION_REFUND_REASON = "Freight Refund - Order Cancelled";

/**
 * Credits the freight refund for a cancelled order **at most once**.
 *
 * Two independent paths can cancel the same shipment — the seller pressing
 * "Cancel", and the courier later reporting the shipment as cancelled over a
 * webhook / tracking poll. Both used to credit the wallet, so a single order
 * could be refunded twice. Whichever path runs first now issues the credit and
 * the other one no-ops, keyed on (ref = order id, reason).
 *
 * Returns true when a refund was actually credited.
 */
export async function refundCancellationFreightOnce(input: {
  userId: string;
  /** Internal order UUID — stored as the ledger `ref`. */
  orderId: string;
  amount: number;
  meta?: Record<string, unknown>;
}): Promise<boolean> {
  const { userId, orderId, amount, meta } = input;
  if (amount <= 0) return false;

  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT id FROM wallets WHERE user_id=${userId} FOR UPDATE`);
    const wallet = await tx.query.wallets.findFirst({ where: eq(wallets.userId, userId) });
    if (!wallet) {
      logger.warn(`[Wallet] Cancellation refund skipped — no wallet for userId=${userId}`);
      return false;
    }

    // Serialize cancellation refunds for this wallet. The wallet refund is
    // also the idempotency marker shared by seller cancellation and courier
    // cancellation webhooks.
    await tx.execute(sql`SELECT id FROM wallets WHERE id = ${wallet.id} FOR UPDATE`);
    const alreadyRefunded = await tx.query.walletTransactions.findFirst({
      where: and(
        eq(walletTransactions.walletId, wallet.id),
        eq(walletTransactions.ref, orderId),
        eq(walletTransactions.type, TransactionType.CREDIT),
        eq(walletTransactions.reason, CANCELLATION_REFUND_REASON),
      ),
    });
    if (alreadyRefunded) {
      logger.info(
        `[Wallet] Cancellation refund already issued for orderId=${orderId} (txn=${alreadyRefunded.id}) — skipping`,
      );
      return false;
    }

    const currentBalance = toNum(wallet.balance);
    const nextBalance = Math.round((currentBalance + amount) * 100) / 100;
    await tx.update(wallets).set({ balance: String(nextBalance), updatedAt: new Date() }).where(eq(wallets.id, wallet.id));
    const [refundTransaction] = await tx.insert(walletTransactions).values({
      walletId: wallet.id,
      amount: String(amount),
      currency: wallet.currency,
      type: TransactionType.CREDIT,
      reason: CANCELLATION_REFUND_REASON,
      ref: orderId,
      meta,
    }).returning();
    await synchronizeWalletCredit(tx,{ userId, beforeBalance: currentBalance, afterBalance: nextBalance, walletTransactionId: refundTransaction.id, type: "reversal", referenceType: "order", referenceId: orderId, reason: "Prepaid credit restored after order cancellation", metadata: { ...meta, cancellationRefund: amount } });
    return true;
  });
}

// ── Transaction history ──

export interface TransactionStats {
  totalCredits: number;
  totalDebits: number;
}

export interface ListTransactionsResult {
  transactions: IWalletTransaction[];
  pagination: Pagination;
  stats: TransactionStats;
  courierOptions: string[];
}

interface TransactionFilterOptions {
  walletId: string;
  type?: TransactionType;
  serviceProvider?: string;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
}

function transactionWhere(opts: TransactionFilterOptions) {
  const conditions = [eq(walletTransactions.walletId, opts.walletId)];

  if (opts.type) conditions.push(eq(walletTransactions.type, opts.type));
  if (opts.serviceProvider) {
    conditions.push(sql`${walletTransactions.meta}->>'courier_name' = ${opts.serviceProvider}`);
  }
  if (opts.search?.trim()) {
    const query = `%${opts.search.trim()}%`;
    const searchClause = or(
      ilike(walletTransactions.reason, query),
      ilike(walletTransactions.ref, query),
      ilike(walletTransactions.type, query),
      sql`${walletTransactions.amount}::text ILIKE ${query}`,
      sql`${walletTransactions.meta}::text ILIKE ${query}`,
      // Legacy booking debits stored the seller order reference but not the
      // AWB. Resolve that reference through the seller's order so AWB search
      // works for both old and new transactions.
      sql`EXISTS (
        SELECT 1
        FROM orders o
        JOIN wallets w ON w.user_id = o.user_id
        WHERE w.id = ${walletTransactions.walletId}
          AND o.awb ILIKE ${query}
          AND (
            ${walletTransactions.ref} = o.order_id
            OR ${walletTransactions.ref} = o.id::text
            OR ${walletTransactions.meta}->>'order_number' = o.order_id
          )
      )`,
    );
    if (searchClause) conditions.push(searchClause);
  }
  const dateFrom = parseDateFilterBoundary(opts.dateFrom, "start");
  const dateTo = parseDateFilterBoundary(opts.dateTo, "end");
  if (dateFrom) conditions.push(gte(walletTransactions.createdAt, dateFrom));
  if (dateTo) conditions.push(lte(walletTransactions.createdAt, dateTo));

  return and(...conditions);
}

export async function listTransactions(opts: {
  walletId: string;
  type?: TransactionType;
  serviceProvider?: string;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  limit?: number;
  sort?: Record<string, 1 | -1>;
}): Promise<ListTransactionsResult> {
  const page = opts.page ?? 1;
  const limit = opts.limit ?? 20;
  const skip = (page - 1) * limit;

  const whereClause = transactionWhere(opts);

  // Determine sort
  const sortEntries = Object.entries(opts.sort ?? { createdAt: -1 });
  const [sortField, sortDir] = sortEntries[0] ?? ["createdAt", -1];
  const sortCol =
    sortField === "amount" ? walletTransactions.amount : walletTransactions.createdAt;
  const sortOrderFn = sortDir === 1 ? asc : desc;

  const [totalRow, transactions, statsResult, courierOptionsRows] = await Promise.all([
    db.select({ value: count() }).from(walletTransactions).where(whereClause),
    db
      .select()
      .from(walletTransactions)
      .where(whereClause)
      .orderBy(sortOrderFn(sortCol))
      .offset(skip)
      .limit(limit),
    // Stats scoped to the same filters as the list query
    db
      .select({
        totalCredits: sql<number>`coalesce(sum(case when ${walletTransactions.type} = 'credit' and coalesce((${walletTransactions.meta}->>'nonCashCreditAdjustment')::boolean, false) = false then ${walletTransactions.amount}::numeric else 0 end), 0)`,
        totalDebits: sql<number>`coalesce(sum(case when ${walletTransactions.type} = 'debit' and coalesce((${walletTransactions.meta}->>'nonCashCreditAdjustment')::boolean, false) = false then ${walletTransactions.amount}::numeric else 0 end), 0)`,
      })
      .from(walletTransactions)
      .where(whereClause),
    // Distinct courier names across all wallet transactions for this wallet (unfiltered)
    db
      .selectDistinct({
        sp: sql<string>`${walletTransactions.meta}->>'courier_name'`,
      })
      .from(walletTransactions)
      .where(
        and(
          eq(walletTransactions.walletId, opts.walletId),
          sql`${walletTransactions.meta}->>'courier_name' IS NOT NULL`,
        ),
      ),
  ]);

  const total = totalRow[0]?.value ?? 0;

  const stats: TransactionStats = {
    totalCredits: Number(statsResult[0]?.totalCredits ?? 0),
    totalDebits: Number(statsResult[0]?.totalDebits ?? 0),
  };

  const courierOptions = courierOptionsRows
    .map((r) => r.sp)
    .filter((s): s is string => !!s)
    .sort();

  return {
    transactions,
    courierOptions,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
    stats,
  };
}

export async function exportTransactions(opts: TransactionFilterOptions): Promise<IWalletTransaction[]> {
  return db
    .select()
    .from(walletTransactions)
    .where(transactionWhere(opts))
    .orderBy(desc(walletTransactions.createdAt));
}

// ── Admin: list all wallets ──

export interface WalletListItem {
  id: string;
  userId: string;
  userName: string | null;
  userEmail: string | null;
  userPhone: string | null;
  businessName: string | null;
  balance: number;
  currency: string;
  plan: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ListWalletsResult {
  wallets: WalletListItem[];
  pagination: Pagination;
  stats: {
    totalWallets: number;
    totalBalance: number;
    walletsWithBalance: number;
    walletsEmpty: number;
  };
}

export async function listWallets(opts?: {
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  limit?: number;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
}): Promise<ListWalletsResult> {
  const page = opts?.page ?? 1;
  const limit = opts?.limit ?? 20;
  const skip = (page - 1) * limit;
  const sortOrderFn = opts?.sortOrder === "asc" ? asc : desc;

  // Build conditions for search
  const conditions: ReturnType<typeof eq>[] = [];
  if (opts?.search) {
    const like = `%${opts.search}%`;
    const searchClause = or(
      ilike(users.name, like),
      ilike(users.email, like),
      ilike(users.phone, like),
      ilike(users.businessName, like),
    );
    if (searchClause) conditions.push(searchClause as unknown as ReturnType<typeof eq>);
  }
  const dateFrom = parseDateFilterBoundary(opts?.dateFrom, "start");
  const dateTo = parseDateFilterBoundary(opts?.dateTo, "end");
  if (dateFrom) conditions.push(gte(wallets.createdAt, dateFrom) as unknown as ReturnType<typeof eq>);
  if (dateTo) conditions.push(lte(wallets.createdAt, dateTo) as unknown as ReturnType<typeof eq>);
  const whereClause = conditions.length ? and(...conditions) : undefined;

  // Determine sort column
  const sortCol =
    opts?.sortBy === "balance"
      ? wallets.balance
      : opts?.sortBy === "userName"
        ? users.name
        : wallets.createdAt;

  const [rows, totalRow, statsRow] = await Promise.all([
    db
      .select({
        id: wallets.id,
        userId: wallets.userId,
        balance: wallets.balance,
        currency: wallets.currency,
        createdAt: wallets.createdAt,
        updatedAt: wallets.updatedAt,
        userName: users.name,
        userEmail: users.email,
        userPhone: users.phone,
        businessName: users.businessName,
        plan: users.plan,
        isActive: users.isActive,
      })
      .from(wallets)
      .innerJoin(users, eq(users.id, wallets.userId))
      .where(whereClause)
      .orderBy(sortOrderFn(sortCol))
      .offset(skip)
      .limit(limit),
    db
      .select({ value: count() })
      .from(wallets)
      .innerJoin(users, eq(users.id, wallets.userId))
      .where(whereClause),
    db
      .select({
        totalWallets: count(),
        totalBalance: sql<number>`coalesce(sum(${wallets.balance}::numeric), 0)`,
        walletsWithBalance: sql<number>`coalesce(sum(case when ${wallets.balance}::numeric > 0 then 1 else 0 end), 0)`,
        walletsEmpty: sql<number>`coalesce(sum(case when ${wallets.balance}::numeric = 0 then 1 else 0 end), 0)`,
      })
      .from(wallets),
  ]);

  const walletsOut: WalletListItem[] = rows.map((w) => ({
    id: w.id,
    userId: w.userId,
    userName: w.userName ?? null,
    userEmail: w.userEmail ?? null,
    userPhone: w.userPhone ?? null,
    businessName: w.businessName ?? null,
    balance: toNum(w.balance),
    currency: w.currency,
    plan: w.plan ?? "basic",
    isActive: w.isActive ?? true,
    createdAt: w.createdAt,
    updatedAt: w.updatedAt,
  }));

  const total = totalRow[0]?.value ?? 0;
  const stats = statsRow[0] ?? {
    totalWallets: 0,
    totalBalance: 0,
    walletsWithBalance: 0,
    walletsEmpty: 0,
  };

  return {
    wallets: walletsOut,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
    stats: {
      totalWallets: Number(stats.totalWallets) || 0,
      totalBalance: Number(stats.totalBalance) || 0,
      walletsWithBalance: Number(stats.walletsWithBalance) || 0,
      walletsEmpty: Number(stats.walletsEmpty) || 0,
    },
  };
}

// ── Admin: manual adjustment ──

export async function adjustWallet(opts: {
  userId: string;
  type: TransactionType;
  amount: number;
  reason: string;
  notes?: string;
  adminId: string;
  idempotencyKey?: string;
}): Promise<{ wallet: IWallet; transaction: IWalletTransaction }> {
  const wallet = await getWalletByUserId(opts.userId);

  const transaction = await recordWalletTransaction({
    walletId: wallet.id,
    amount: opts.amount,
    type: opts.type,
    reason: opts.reason,
    ref: `admin_adjustment_${opts.idempotencyKey ?? Date.now()}`,
    idempotencyKey: opts.idempotencyKey,
    meta: {
      adjustedBy: opts.adminId,
      notes: opts.notes,
      timestamp: new Date().toISOString(),
    },
  }, true);

  const updatedWallet = await db.query.wallets.findFirst({ where: eq(wallets.id, wallet.id) });
  return { wallet: updatedWallet!, transaction };
}
// Suppress unused isNotNull import warning — kept for symmetry with cheat-sheet patterns
void isNotNull;
