import { and, asc, desc, eq, gte, lte, ilike, or, sql, inArray, count, ne } from "drizzle-orm";
import { db } from "../config/db.js";
import { codRemittanceBatches, codRemittances, users, walletTransactions } from "../db/schema.js";
import type { Pagination } from "../types/index.js";
import { AppError } from "../utils/AppError.js";
import logger from "../config/logger.js";
import {
  linkCodRemittanceToUpcomingBatch,
  refreshCodRemittanceBatch,
  synchronizeCodRemittanceBatch,
} from "./codRemittanceBatches.js";
import { expectedRemittanceDate, readCodRemittanceCycle, type CodRemittanceCycleType } from "../utils/remittanceCycle.js";
import { parseDateFilterBoundary } from "../utils/dateFilters.js";

const TAG = "[CodRemittance]";

// COD remittance status (inlined from old model).
// NOTE: schema enum is ["pending","in_transit","remitted","on_hold","failed"].
// Old code used "credited" — we map "credited" → "remitted" in the DB enum.
export enum CodRemittanceStatus {
  PENDING = "pending",
  CREDITED = "remitted",
}
export const COD_REMITTANCE_STATUSES = Object.values(CodRemittanceStatus);

export type ICodRemittance = typeof codRemittances.$inferSelect;

function normalizeRemittanceStatus(status?: string): CodRemittanceStatus | undefined {
  if (!status) return undefined;
  if (status === "credited" || status === "remitted") return CodRemittanceStatus.CREDITED;
  if (status === "pending") return CodRemittanceStatus.PENDING;
  return undefined;
}

function toNum(v: string | number | null | undefined): number {
  if (v === null || v === undefined) return 0;
  return typeof v === "number" ? v : Number(v);
}

// ── Create COD remittance (called when order is delivered) ──

export interface CreateCodRemittanceInput {
  userId: string;
  orderId: string;
  orderType: "B2B" | "B2C";
  orderNumber: string;
  awbNumber: string;
  courierPartner: string;
  codAmount: number;
  /** Courier's delivery scan time, when the delivery was found after the fact. */
  deliveredAt?: Date | null;
}

export async function createCodRemittance(input: CreateCodRemittanceInput): Promise<ICodRemittance> {
  const existing = await db.query.codRemittances.findFirst({
    where: eq(codRemittances.awbNumber, input.awbNumber),
  });
  if (existing) {
    logger.info(`${TAG} Remittance already exists for AWB=${input.awbNumber}, skipping`);
    return existing;
  }

  // No deductions — shipping is already paid from wallet at order creation
  const remittableAmount = input.codAmount;
  let collectedAt = new Date();

  // A delayed webhook/poll can discover a delivery after its normal payout
  // cycle. Keep the courier's actual delivery date only while that calculated
  // cycle has not been remitted; a settled bank batch must never be reopened.
  if (input.deliveredAt && !Number.isNaN(input.deliveredAt.getTime())) {
    const seller = await db.query.users.findFirst({
      where: eq(users.id, input.userId),
      columns: {
        codRemittanceCycleType: true,
        codRemittanceCycleDays: true,
        codRemittanceCycleWeekday: true,
        codRemittanceCycleHoldDays: true,
      },
    });
    const expectedDate = expectedRemittanceDate(input.deliveredAt, readCodRemittanceCycle(seller ?? {}));
    if (expectedDate) {
      const priorCycle = await db.query.codRemittanceBatches.findFirst({
        where: and(
          eq(codRemittanceBatches.userId, input.userId),
          eq(codRemittanceBatches.expectedDate, expectedDate),
          eq(codRemittanceBatches.status, "remitted"),
        ),
        columns: { id: true },
      });
      if (priorCycle) {
        logger.warn(
          `${TAG} AWB=${input.awbNumber} delivery was discovered after its ${expectedDate.toISOString().slice(0, 10)} remittance cycle settled; assigning the next cycle`,
        );
      } else {
        collectedAt = input.deliveredAt;
      }
    }
  }

  const [remittance] = await db
    .insert(codRemittances)
    .values({
      userId: input.userId,
      orderId: input.orderId,
      orderType: input.orderType,
      orderNumber: input.orderNumber,
      awbNumber: input.awbNumber,
      courierPartner: input.courierPartner,
      codAmount: String(input.codAmount),
      remittableAmount: String(remittableAmount),
      status: CodRemittanceStatus.PENDING,
      collectedAt,
    })
    .returning();

  logger.info(
    `${TAG} Created remittance for AWB=${input.awbNumber} codAmount=₹${input.codAmount} remittable=₹${remittableAmount}`,
  );

  await linkCodRemittanceToUpcomingBatch(remittance);
  return remittance;
}

/**
 * A courier can correct a false delivery after COD remittance was created.
 * Hold the payout and unlink it from the upcoming batch. This is deliberately
 * not a wallet transaction: COD is an external payout, not seller wallet cash.
 */
export async function holdCodRemittanceForDeliveryCorrection(input: {
  orderId: string;
  awb: string;
  reason: string;
  correctedAt?: Date | null;
}): Promise<ICodRemittance | null> {
  const remittance = await db.query.codRemittances.findFirst({
    where: eq(codRemittances.orderId, input.orderId),
  });
  if (!remittance) return null;
  if (remittance.status === "on_hold" || remittance.status === CodRemittanceStatus.CREDITED) {
    return remittance;
  }

  const oldBatchId = remittance.batchId;
  const correctionNote = [
    `Held after courier delivery correction for AWB ${input.awb}`,
    input.reason,
    input.correctedAt ? `at ${input.correctedAt.toISOString()}` : "",
  ].filter(Boolean).join(" — ");
  const notes = [remittance.notes, correctionNote].filter(Boolean).join("\n");

  const [updated] = await db
    .update(codRemittances)
    .set({
      status: "on_hold",
      batchId: null,
      notes,
      updatedAt: new Date(),
    })
    .where(eq(codRemittances.id, remittance.id))
    .returning();

  if (oldBatchId) await refreshCodRemittanceBatch(oldBatchId);
  logger.warn(`${TAG} Held COD remittance for corrected delivery AWB=${input.awb}`);
  return updated ?? null;
}

// ── Settle a single remittance as an external seller payout ──

export interface CreditRemittanceInput {
  remittanceId: string;
  adminId: string;
  utrNumber?: string;
  creditDate?: string;
  amount?: number;
  notes?: string;
}

export async function markCodRemittanceSettledOffline(
  input: CreditRemittanceInput,
): Promise<ICodRemittance> {
  const remittance = await db.query.codRemittances.findFirst({
    where: eq(codRemittances.id, input.remittanceId),
  });
  if (!remittance) throw new AppError(404, "Remittance not found");
  if (remittance.status === CodRemittanceStatus.CREDITED) {
    throw new AppError(400, "Remittance already credited");
  }

  const paidAmount = input.amount ?? toNum(remittance.remittableAmount);
  if (!Number.isFinite(paidAmount) || paidAmount <= 0) {
    throw new AppError(400, "Paid amount must be greater than zero");
  }

  const [updated] = await db
    .update(codRemittances)
    .set({
      status: CodRemittanceStatus.CREDITED,
      creditedAt: input.creditDate ? new Date(input.creditDate) : new Date(),
      remittableAmount: String(paidAmount),
      ...(input.utrNumber ? { utrNumber: input.utrNumber } : {}),
      ...(input.notes ? { notes: input.notes } : {}),
      updatedAt: new Date(),
    })
    .where(eq(codRemittances.id, remittance.id))
    .returning();

  logger.info(
    `${TAG} Marked offline COD payout for AWB=${remittance.awbNumber} amount=₹${paidAmount} userId=${remittance.userId}`,
  );

  await synchronizeCodRemittanceBatch(updated.id);
  return updated;
}

/**
 * Backwards-compatible name retained for callers of the old wallet-credit
 * flow. COD settlement is an external bank payout and must never mutate the
 * seller wallet or create a wallet transaction.
 */
export async function creditCodRemittanceToWallet(
  input: CreditRemittanceInput,
): Promise<ICodRemittance> {
  return markCodRemittanceSettledOffline(input);
}

// ── Auto-settle all pending remittances older than N days ──

export async function autoCreditPendingRemittances(
  daysOld: number,
  adminId: string,
): Promise<{ credited: number; failed: number; errors: string[] }> {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - daysOld);

  const pending = await db
    .select({ id: codRemittances.id })
    .from(codRemittances)
    .where(
      and(
        eq(codRemittances.status, CodRemittanceStatus.PENDING),
        lte(codRemittances.collectedAt, cutoff),
      ),
    );

  logger.info(
    `${TAG} Auto-settle: ${pending.length} pending remittance(s) collected on/before ${cutoff.toISOString()} (daysOld=${daysOld})`,
  );

  let credited = 0;
  let failed = 0;
  const errors: string[] = [];

  for (const { id } of pending) {
    try {
      await markCodRemittanceSettledOffline({ remittanceId: id, adminId });
      credited++;
    } catch (err) {
      failed++;
      errors.push(`${id}: ${(err as Error).message}`);
      logger.error(`${TAG} Auto-settle failed for remittance ${id}: ${(err as Error).message}`);
    }
  }

  return { credited, failed, errors };
}

// ── Bulk credit from CSV settlement ──

export interface SettlementPreviewItem {
  awbNumber: string;
  courierAmount: number;
  remittanceId?: string;
  ourAmount?: number;
  category: "matched" | "discrepancy" | "not_found" | "already_credited";
  difference?: number;
}

export async function previewSettlementCsv(
  rows: Array<{ awbNumber: string; amount: number }>,
): Promise<{
  items: SettlementPreviewItem[];
  summary: { matched: number; discrepancies: number; notFound: number; alreadyCredited: number };
}> {
  const items: SettlementPreviewItem[] = [];
  const summary = { matched: 0, discrepancies: 0, notFound: 0, alreadyCredited: 0 };

  for (const row of rows) {
    const remittance = await db.query.codRemittances.findFirst({
      where: eq(codRemittances.awbNumber, row.awbNumber),
    });

    if (!remittance) {
      items.push({ awbNumber: row.awbNumber, courierAmount: row.amount, category: "not_found" });
      summary.notFound++;
      continue;
    }

    const remittable = toNum(remittance.remittableAmount);

    if (remittance.status === CodRemittanceStatus.CREDITED) {
      items.push({
        awbNumber: row.awbNumber,
        courierAmount: row.amount,
        remittanceId: remittance.id,
        ourAmount: remittable,
        category: "already_credited",
      });
      summary.alreadyCredited++;
      continue;
    }

    const diff = Math.abs(row.amount - remittable);
    if (diff <= 1) {
      items.push({
        awbNumber: row.awbNumber,
        courierAmount: row.amount,
        remittanceId: remittance.id,
        ourAmount: remittable,
        category: "matched",
      });
      summary.matched++;
    } else {
      items.push({
        awbNumber: row.awbNumber,
        courierAmount: row.amount,
        remittanceId: remittance.id,
        ourAmount: remittable,
        category: "discrepancy",
        difference: row.amount - remittable,
      });
      summary.discrepancies++;
    }
  }

  return { items, summary };
}

export async function confirmSettlement(
  remittanceIds: string[],
  utrNumber: string,
  adminId: string,
): Promise<{ credited: number; failed: number; errors: string[] }> {
  let credited = 0;
  let failed = 0;
  const errors: string[] = [];

  for (const id of remittanceIds) {
    try {
      await markCodRemittanceSettledOffline({
        remittanceId: id,
        adminId,
        utrNumber,
      });
      credited++;
    } catch (err) {
      failed++;
      errors.push(`${id}: ${(err as Error).message}`);
      logger.error(`${TAG} Failed to credit remittance ${id}: ${(err as Error).message}`);
    }
  }

  return { credited, failed, errors };
}

// ── Stats ──

export async function getAdminStats(): Promise<{
  totalPending: number;
  todayCredited: number;
  totalCredited: number;
  usersWithPending: number;
}> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const [pendingResult, todayCreditedResult, totalCreditedResult, usersResult] = await Promise.all([
    db
      .select({
        total: sql<number>`coalesce(sum(${codRemittances.remittableAmount}::numeric), 0)`,
      })
      .from(codRemittances)
      .where(eq(codRemittances.status, CodRemittanceStatus.PENDING)),
    db
      .select({
        total: sql<number>`coalesce(sum(${codRemittances.remittableAmount}::numeric), 0)`,
      })
      .from(codRemittances)
      .where(
        and(
          eq(codRemittances.status, CodRemittanceStatus.CREDITED),
          gte(codRemittances.creditedAt, today),
        ),
      ),
    db
      .select({
        total: sql<number>`coalesce(sum(${codRemittances.remittableAmount}::numeric), 0)`,
      })
      .from(codRemittances)
      .where(eq(codRemittances.status, CodRemittanceStatus.CREDITED)),
    db
      .selectDistinct({ userId: codRemittances.userId })
      .from(codRemittances)
      .where(eq(codRemittances.status, CodRemittanceStatus.PENDING)),
  ]);

  return {
    totalPending: Number(pendingResult[0]?.total ?? 0),
    todayCredited: Number(todayCreditedResult[0]?.total ?? 0),
    totalCredited: Number(totalCreditedResult[0]?.total ?? 0),
    usersWithPending: usersResult.length,
  };
}

export async function getSellerStats(userId: string): Promise<{
  remittedTillDate: number;
  remittedCount: number;
  lastRemittanceAmount: number;
  lastRemittanceDate: Date | null;
  pendingAmount: number;
  pendingCount: number;
  nextExpectedAmount: number;
  nextExpectedCount: number;
  nextExpectedDate: Date | null;
  remittanceCycleType: CodRemittanceCycleType;
  remittanceCycleDays: number;
  remittanceCycleWeekday: number;
  remittanceCycleHoldDays: number;
}> {
  const [seller, credited, pending, pendingRows, lastRemittanceBatch] = await Promise.all([
    db.query.users.findFirst({
      where: eq(users.id, userId),
      columns: {
        codRemittanceCycleType: true,
        codRemittanceCycleDays: true,
        codRemittanceCycleWeekday: true,
        codRemittanceCycleHoldDays: true,
      },
    }),
    db
      .select({
        total: sql<number>`coalesce(sum(${codRemittances.remittableAmount}::numeric), 0)`,
        count: count(),
      })
      .from(codRemittances)
      .where(
        and(
          eq(codRemittances.userId, userId),
          eq(codRemittances.status, CodRemittanceStatus.CREDITED),
        ),
      ),
    db
      .select({
        total: sql<number>`coalesce(sum(${codRemittances.remittableAmount}::numeric), 0)`,
        count: count(),
      })
      .from(codRemittances)
      .where(
        and(
          eq(codRemittances.userId, userId),
          eq(codRemittances.status, CodRemittanceStatus.PENDING),
        ),
      ),
    db
      .select({
        remittableAmount: codRemittances.remittableAmount,
        collectedAt: codRemittances.collectedAt,
      })
      .from(codRemittances)
      .where(
        and(
          eq(codRemittances.userId, userId),
          eq(codRemittances.status, CodRemittanceStatus.PENDING),
        ),
      ),
    db.query.codRemittanceBatches.findFirst({
      where: and(
        eq(codRemittanceBatches.userId, userId),
        eq(codRemittanceBatches.status, "remitted"),
      ),
      columns: { remittedAmount: true, remittanceDate: true },
      orderBy: desc(sql`coalesce(${codRemittanceBatches.remittanceDate}, ${codRemittanceBatches.updatedAt})`),
    }),
  ]);

  const cycle = readCodRemittanceCycle(seller ?? {});
  const expectedBuckets = new Map<string, { date: Date; total: number; count: number }>();
  for (const row of pendingRows) {
    if (!row.collectedAt) continue;
    const expectedDate = expectedRemittanceDate(row.collectedAt, cycle);
    if (!expectedDate) continue;
    const key = expectedDate.toISOString().slice(0, 10);
    const bucket = expectedBuckets.get(key) ?? { date: expectedDate, total: 0, count: 0 };
    bucket.total += toNum(row.remittableAmount);
    bucket.count += 1;
    expectedBuckets.set(key, bucket);
  }
  // The next payout is the earliest due bucket, not the newest future bucket.
  const nextExpected = [...expectedBuckets.values()].sort((a, b) => a.date.getTime() - b.date.getTime())[0];

  return {
    remittedTillDate: Number(credited[0]?.total ?? 0),
    remittedCount: Number(credited[0]?.count ?? 0),
    lastRemittanceAmount: toNum(lastRemittanceBatch?.remittedAmount),
    lastRemittanceDate: lastRemittanceBatch?.remittanceDate ?? null,
    pendingAmount: Number(pending[0]?.total ?? 0),
    pendingCount: Number(pending[0]?.count ?? 0),
    nextExpectedAmount: nextExpected?.total ?? 0,
    nextExpectedCount: nextExpected?.count ?? 0,
    nextExpectedDate: nextExpected?.date ?? null,
    remittanceCycleType: cycle.type,
    remittanceCycleDays: cycle.cycleDays,
    remittanceCycleWeekday: cycle.weekday,
    remittanceCycleHoldDays: cycle.holdDays,
  };
}

// ── List remittances ──

export interface ListRemittancesResult {
  remittances: ICodRemittance[];
  pagination: Pagination;
}

type RemittanceWithUser = ICodRemittance & {
  user: {
    email: string | null;
    name: string | null;
    businessName: string | null;
    codRemittanceCycleType: string | null;
    codRemittanceCycleDays: number | null;
    codRemittanceCycleWeekday: number | null;
    codRemittanceCycleHoldDays: number | null;
  };
};

export interface UserGroupedRemittance {
  userId: string;
  user: RemittanceWithUser["user"];
  remittanceCount: number;
  pendingCount: number;
  creditedCount: number;
  totalCodAmount: number;
  totalRemittableAmount: number;
  earliestCollectedAt: Date | null;
  latestCollectedAt: Date | null;
  latestCreditedAt: Date | null;
  remittances: RemittanceWithUser[];
}

export interface ListUserGroupedRemittancesResult {
  groups: UserGroupedRemittance[];
  pagination: Pagination;
}

function buildAdminRemittanceConditions(opts: {
  userId?: string;
  status?: string;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
}) {
  const conditions: ReturnType<typeof eq>[] = [];
  if (opts.userId) conditions.push(eq(codRemittances.userId, opts.userId));

  const status = normalizeRemittanceStatus(opts.status);
  if (status) conditions.push(eq(codRemittances.status, status));
  else conditions.push(ne(codRemittances.status, "on_hold"));
  const dateFrom = parseDateFilterBoundary(opts.dateFrom, "start");
  const dateTo = parseDateFilterBoundary(opts.dateTo, "end");
  if (dateFrom) conditions.push(gte(codRemittances.collectedAt, dateFrom));
  if (dateTo) conditions.push(lte(codRemittances.collectedAt, dateTo));

  if (opts.search) {
    const like = `%${opts.search}%`;
    const searchClause = or(
      ilike(codRemittances.orderNumber, like),
      ilike(codRemittances.awbNumber, like),
      ilike(users.email, like),
      ilike(users.name, like),
      ilike(users.businessName, like),
    );
    if (searchClause) conditions.push(searchClause as unknown as ReturnType<typeof eq>);
  }

  return conditions;
}

function getRemittanceOrderBy(sort?: Record<string, 1 | -1>) {
  const sortEntries = Object.entries(sort ?? { createdAt: -1 });
  const [sortField, sortDir] = sortEntries[0] ?? ["createdAt", -1];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sortColMap: Record<string, any> = {
    createdAt: codRemittances.createdAt,
    codAmount: codRemittances.codAmount,
    remittableAmount: codRemittances.remittableAmount,
    collectedAt: codRemittances.collectedAt,
    creditedAt: codRemittances.creditedAt,
  };
  const sortCol = sortColMap[sortField] ?? codRemittances.createdAt;
  const sortOrderFn = sortDir === 1 ? asc : desc;
  return sortOrderFn(sortCol);
}

function selectRemittanceWithUser() {
  return {
    id: codRemittances.id,
    userId: codRemittances.userId,
    batchId: codRemittances.batchId,
    orderId: codRemittances.orderId,
    orderType: codRemittances.orderType,
    orderNumber: codRemittances.orderNumber,
    awbNumber: codRemittances.awbNumber,
    courierPartner: codRemittances.courierPartner,
    codAmount: codRemittances.codAmount,
    remittableAmount: codRemittances.remittableAmount,
    status: codRemittances.status,
    collectedAt: codRemittances.collectedAt,
    creditedAt: codRemittances.creditedAt,
    walletTransactionId: codRemittances.walletTransactionId,
    utrNumber: codRemittances.utrNumber,
    notes: codRemittances.notes,
    createdAt: codRemittances.createdAt,
    updatedAt: codRemittances.updatedAt,
    user: {
      email: users.email,
      name: users.name,
      businessName: users.businessName,
      codRemittanceCycleType: users.codRemittanceCycleType,
      codRemittanceCycleDays: users.codRemittanceCycleDays,
      codRemittanceCycleWeekday: users.codRemittanceCycleWeekday,
      codRemittanceCycleHoldDays: users.codRemittanceCycleHoldDays,
    },
  };
}

export async function listRemittances(opts: {
  userId?: string;
  status?: string;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  limit?: number;
  sort?: Record<string, 1 | -1>;
}): Promise<ListRemittancesResult> {
  const page = opts.page ?? 1;
  const limit = opts.limit ?? 20;
  const skip = (page - 1) * limit;

  const conditions: ReturnType<typeof eq>[] = [];
  if (opts.userId) conditions.push(eq(codRemittances.userId, opts.userId));
  const status = normalizeRemittanceStatus(opts.status);
  if (status) conditions.push(eq(codRemittances.status, status));
  else conditions.push(ne(codRemittances.status, "on_hold"));
  if (opts.search) {
    const like = `%${opts.search}%`;
    const searchClause = or(
      ilike(codRemittances.orderNumber, like),
      ilike(codRemittances.awbNumber, like),
    );
    if (searchClause) conditions.push(searchClause as unknown as ReturnType<typeof eq>);
  }
  const dateFrom = parseDateFilterBoundary(opts.dateFrom, "start");
  const dateTo = parseDateFilterBoundary(opts.dateTo, "end");
  if (dateFrom) conditions.push(gte(codRemittances.collectedAt, dateFrom));
  if (dateTo) conditions.push(lte(codRemittances.collectedAt, dateTo));

  const whereClause = conditions.length ? and(...conditions) : undefined;

  const orderBy = getRemittanceOrderBy(opts.sort);

  const [totalRow, remittances] = await Promise.all([
    db.select({ value: count() }).from(codRemittances).where(whereClause),
    db
      .select()
      .from(codRemittances)
      .where(whereClause)
      .orderBy(orderBy)
      .offset(skip)
      .limit(limit),
  ]);

  const total = totalRow[0]?.value ?? 0;

  return {
    remittances,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

// ── Admin list with user info (join) ──

export async function listRemittancesWithUsers(opts: {
  status?: string;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  limit?: number;
  sort?: Record<string, 1 | -1>;
}) {
  const page = opts.page ?? 1;
  const limit = opts.limit ?? 20;
  const skip = (page - 1) * limit;

  const conditions = buildAdminRemittanceConditions(opts);

  const whereClause = conditions.length ? and(...conditions) : undefined;
  const orderBy = getRemittanceOrderBy(opts.sort);

  const [rows, totalRow] = await Promise.all([
    db
      .select(selectRemittanceWithUser())
      .from(codRemittances)
      .innerJoin(users, eq(users.id, codRemittances.userId))
      .where(whereClause)
      .orderBy(orderBy)
      .offset(skip)
      .limit(limit),
    db
      .select({ value: count() })
      .from(codRemittances)
      .innerJoin(users, eq(users.id, codRemittances.userId))
      .where(whereClause),
  ]);

  const total = totalRow[0]?.value ?? 0;

  return {
    remittances: rows,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

export async function listUserGroupedRemittances(opts: {
  userId?: string;
  status?: string;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  limit?: number;
  sort?: Record<string, 1 | -1>;
}): Promise<ListUserGroupedRemittancesResult> {
  const page = opts.page ?? 1;
  const limit = opts.limit ?? 20;
  const skip = (page - 1) * limit;
  const conditions = buildAdminRemittanceConditions(opts);
  const whereClause = conditions.length ? and(...conditions) : undefined;

  const sortEntries = Object.entries(opts.sort ?? { remittableAmount: -1 });
  const [sortField, sortDir] = sortEntries[0] ?? ["remittableAmount", -1];
  const sortOrderFn = sortDir === 1 ? asc : desc;
  const groupSortColMap = {
    createdAt: sql<Date>`max(${codRemittances.createdAt})`,
    codAmount: sql<number>`coalesce(sum(${codRemittances.codAmount}::numeric), 0)`,
    remittableAmount: sql<number>`coalesce(sum(${codRemittances.remittableAmount}::numeric), 0)`,
    collectedAt: sql<Date>`max(${codRemittances.collectedAt})`,
    creditedAt: sql<Date>`max(${codRemittances.creditedAt})`,
  };
  const groupSortCol =
    groupSortColMap[sortField as keyof typeof groupSortColMap] ?? groupSortColMap.remittableAmount;

  const groupedSelect = {
    userId: codRemittances.userId,
    email: users.email,
    name: users.name,
    businessName: users.businessName,
    codRemittanceCycleType: users.codRemittanceCycleType,
    codRemittanceCycleDays: users.codRemittanceCycleDays,
    codRemittanceCycleWeekday: users.codRemittanceCycleWeekday,
    codRemittanceCycleHoldDays: users.codRemittanceCycleHoldDays,
    remittanceCount: count(codRemittances.id),
    pendingCount: sql<number>`count(*) filter (where ${codRemittances.status} = ${CodRemittanceStatus.PENDING})`,
    creditedCount: sql<number>`count(*) filter (where ${codRemittances.status} = ${CodRemittanceStatus.CREDITED})`,
    totalCodAmount: sql<number>`coalesce(sum(${codRemittances.codAmount}::numeric), 0)`,
    totalRemittableAmount: sql<number>`coalesce(sum(${codRemittances.remittableAmount}::numeric), 0)`,
    earliestCollectedAt: sql<Date | null>`min(${codRemittances.collectedAt})`,
    latestCollectedAt: sql<Date | null>`max(${codRemittances.collectedAt})`,
    latestCreditedAt: sql<Date | null>`max(${codRemittances.creditedAt})`,
  };

  const [groupRows, totalRows] = await Promise.all([
    db
      .select(groupedSelect)
      .from(codRemittances)
      .innerJoin(users, eq(users.id, codRemittances.userId))
      .where(whereClause)
      .groupBy(
        codRemittances.userId,
        users.email,
        users.name,
        users.businessName,
        users.codRemittanceCycleType,
        users.codRemittanceCycleDays,
        users.codRemittanceCycleWeekday,
        users.codRemittanceCycleHoldDays,
      )
      .orderBy(sortOrderFn(groupSortCol))
      .offset(skip)
      .limit(limit),
    db
      .select({ userId: codRemittances.userId })
      .from(codRemittances)
      .innerJoin(users, eq(users.id, codRemittances.userId))
      .where(whereClause)
      .groupBy(codRemittances.userId),
  ]);

  const groupUserIds = groupRows.map((row) => row.userId);
  const childRows = groupUserIds.length
    ? await db
        .select(selectRemittanceWithUser())
        .from(codRemittances)
        .innerJoin(users, eq(users.id, codRemittances.userId))
        .where(and(...conditions, inArray(codRemittances.userId, groupUserIds)))
        .orderBy(getRemittanceOrderBy(opts.sort))
    : [];

  const remittancesByUser = childRows.reduce<Record<string, RemittanceWithUser[]>>((acc, row) => {
    (acc[row.userId] ??= []).push(row as RemittanceWithUser);
    return acc;
  }, {});

  const groups = groupRows.map((row) => ({
    userId: row.userId,
    user: {
      email: row.email,
      name: row.name,
      businessName: row.businessName,
      codRemittanceCycleType: row.codRemittanceCycleType,
      codRemittanceCycleDays: row.codRemittanceCycleDays,
      codRemittanceCycleWeekday: row.codRemittanceCycleWeekday,
      codRemittanceCycleHoldDays: row.codRemittanceCycleHoldDays,
    },
    remittanceCount: Number(row.remittanceCount ?? 0),
    pendingCount: Number(row.pendingCount ?? 0),
    creditedCount: Number(row.creditedCount ?? 0),
    totalCodAmount: Number(row.totalCodAmount ?? 0),
    totalRemittableAmount: Number(row.totalRemittableAmount ?? 0),
    earliestCollectedAt: row.earliestCollectedAt,
    latestCollectedAt: row.latestCollectedAt,
    latestCreditedAt: row.latestCreditedAt,
    remittances: remittancesByUser[row.userId] ?? [],
  }));

  const total = totalRows.length;

  return {
    groups,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

// ── Update notes ──

export async function updateRemittanceNotes(
  remittanceId: string,
  notes: string,
): Promise<ICodRemittance> {
  const [remittance] = await db
    .update(codRemittances)
    .set({ notes, updatedAt: new Date() })
    .where(eq(codRemittances.id, remittanceId))
    .returning();
  if (!remittance) throw new AppError(404, "Remittance not found");
  return remittance;
}

// ── Export data ──

export async function getRemittancesForExport(opts: {
  userId?: string;
  status?: string;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
}): Promise<RemittanceWithUser[]> {
  const conditions = buildAdminRemittanceConditions(opts);

  return db
    .select(selectRemittanceWithUser())
    .from(codRemittances)
    .innerJoin(users, eq(users.id, codRemittances.userId))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(codRemittances.createdAt));
}

// keep imports used referenced
void inArray;
void walletTransactions;
