import { and, asc, count, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { codRemittanceBatches, codRemittances, codSettlementAllocations, orders, users } from "../db/schema.js";
import { AppError } from "../utils/AppError.js";
import { expectedRemittanceDate, readCodRemittanceCycle } from "../utils/remittanceCycle.js";
import * as XLSX from "xlsx";
import { formatIstDate, formatIstDateTime } from "../utils/istDate.js";

function dateKey(value: Date | string | null | undefined): string {
  if (!value) return "unknown";
  return formatIstDate(value) || "unknown";
}

function amount(value: string | number | null | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

type BatchExecutor = Pick<typeof db, "delete" | "insert" | "select" | "update">;

function reportChannel(metadata: Record<string, unknown>): string {
  const source = metadata.source;
  const structuredSource = source && typeof source === "object"
    ? source as Record<string, unknown>
    : null;
  const candidates = [
    metadata.platform,
    structuredSource?.platform,
    metadata.channel,
    structuredSource?.channel,
    typeof source === "string" ? source : null,
  ];
  const channel = candidates.find((value) => typeof value === "string" && value.trim());
  return typeof channel === "string" ? channel.trim().toUpperCase() : "CUSTOM";
}

export async function linkCodRemittanceToUpcomingBatch(remittance: {
  id: string;
  userId: string;
  collectedAt: Date | null;
}): Promise<void> {
  await synchronizeCodRemittanceBatch(remittance.id);
}

async function refreshBatchTotals(batchId: string, executor: BatchExecutor = db): Promise<void> {
  // Held remittances remain in the audit trail but must never remain in an
  // active payout batch or affect its payable totals.
  await executor
    .update(codRemittances)
    .set({ batchId: null, updatedAt: new Date() })
    .where(and(eq(codRemittances.batchId, batchId), eq(codRemittances.status, "on_hold")));
  const batchRows = await executor
    .select()
    .from(codRemittances)
    .where(and(eq(codRemittances.batchId, batchId), ne(codRemittances.status, "on_hold")));
  if (!batchRows.length) {
    await executor.delete(codRemittanceBatches).where(eq(codRemittanceBatches.id, batchId));
    return;
  }
  const pending = batchRows.filter((row) => row.status !== "remitted");
  const credited = batchRows.filter((row) => row.status === "remitted");
  const codAvailable = batchRows.reduce((sum, row) => sum + amount(row.codAmount), 0);
  const remittedAmount = credited.reduce((sum, row) => sum + amount(row.remittableAmount), 0);
  const deductions = credited.reduce((sum, row) => sum + Math.max(0, amount(row.codAmount) - amount(row.remittableAmount)), 0);
  const latestCredit = credited.map((row) => row.creditedAt).filter(Boolean).sort((a, b) => b!.getTime() - a!.getTime())[0] ?? null;
  await executor.update(codRemittanceBatches).set({
    codAvailable: codAvailable.toFixed(2),
    remittedAmount: remittedAmount.toFixed(2),
    deductions: deductions.toFixed(2),
    remittanceDate: latestCredit,
    status: pending.length ? "upcoming" : "remitted",
    updatedAt: new Date(),
  }).where(eq(codRemittanceBatches.id, batchId));
}

/**
 * Refresh one reporting batch after an order is removed from its payout
 * population. Kept exported for delivery-correction reconciliation.
 */
export async function refreshCodRemittanceBatch(batchId: string, executor: BatchExecutor = db): Promise<void> {
  await refreshBatchTotals(batchId, executor);
}

export async function synchronizeCodRemittanceBatch(
  remittanceId: string,
  executor: BatchExecutor = db,
  remittanceMethod = "Manual",
): Promise<string | null> {
  const row = await executor
    .select({
      id: codRemittances.id,
      userId: codRemittances.userId,
      status: codRemittances.status,
      collectedAt: codRemittances.collectedAt,
      creditedAt: codRemittances.creditedAt,
      utrNumber: codRemittances.utrNumber,
      oldBatchId: codRemittances.batchId,
      cycleType: users.codRemittanceCycleType,
      cycleDays: users.codRemittanceCycleDays,
      cycleWeekday: users.codRemittanceCycleWeekday,
      cycleHoldDays: users.codRemittanceCycleHoldDays,
    })
    .from(codRemittances)
    .innerJoin(users, eq(users.id, codRemittances.userId))
    .where(eq(codRemittances.id, remittanceId))
    .then((rows) => rows[0]);
  if (!row) return null;

  if (row.status === "on_hold") {
    if (row.oldBatchId) {
      await executor.update(codRemittances).set({ batchId: null, updatedAt: new Date() }).where(eq(codRemittances.id, row.id));
      await refreshBatchTotals(row.oldBatchId, executor);
    }
    return null;
  }

  const isRemitted = row.status === "remitted";
  const expected = expectedRemittanceDate(row.collectedAt, readCodRemittanceCycle({
    codRemittanceCycleType: row.cycleType,
    codRemittanceCycleDays: row.cycleDays,
    codRemittanceCycleWeekday: row.cycleWeekday,
    codRemittanceCycleHoldDays: row.cycleHoldDays,
  }));
  const key = isRemitted
    ? `remitted:${row.utrNumber || dateKey(row.creditedAt)}`
    : `upcoming:${dateKey(expected)}`;
  const batchNumber = `EC-${row.userId.slice(0, 8)}-${key.replace(/[^a-z0-9]+/gi, "-")}`;
  const [batch] = await executor
    .insert(codRemittanceBatches)
    .values({
      userId: row.userId,
      batchNumber,
      expectedDate: expected,
      remittanceDate: isRemitted ? row.creditedAt : null,
      utrNumber: row.utrNumber,
      remittanceMethod,
      status: isRemitted ? "remitted" : "upcoming",
    })
    .onConflictDoNothing({ target: [codRemittanceBatches.userId, codRemittanceBatches.batchNumber] })
    .returning({ id: codRemittanceBatches.id });
  const resolved = batch ?? (await executor
    .select({ id: codRemittanceBatches.id })
    .from(codRemittanceBatches)
    .where(and(eq(codRemittanceBatches.userId, row.userId), eq(codRemittanceBatches.batchNumber, batchNumber)))
    .then((rows) => rows[0]));
  if (resolved) {
    if (isRemitted && remittanceMethod !== "Manual") {
      await executor.update(codRemittanceBatches).set({ remittanceMethod, updatedAt: new Date() }).where(eq(codRemittanceBatches.id, resolved.id));
    }
    await executor.update(codRemittances).set({ batchId: resolved.id, updatedAt: new Date() }).where(eq(codRemittances.id, row.id));
    await refreshBatchTotals(resolved.id, executor);
    if (row.oldBatchId && row.oldBatchId !== resolved.id) await refreshBatchTotals(row.oldBatchId, executor);
  }
  return resolved?.id ?? null;
}

/**
 * Rebuilds the reporting batches without changing any order-level amount or
 * status. It is deliberately idempotent: running it again only reuses the
 * deterministic seller/date/UTR keys and refreshes their aggregates.
 */
export async function backfillCodRemittanceBatches(): Promise<{
  remittances: number;
  batches: number;
  linked: number;
}> {
  const rows = await db
    .select({
      id: codRemittances.id,
      userId: codRemittances.userId,
      status: codRemittances.status,
      codAmount: codRemittances.codAmount,
      remittableAmount: codRemittances.remittableAmount,
      collectedAt: codRemittances.collectedAt,
      creditedAt: codRemittances.creditedAt,
      utrNumber: codRemittances.utrNumber,
      oldBatchId: codRemittances.batchId,
      cycleType: users.codRemittanceCycleType,
      cycleDays: users.codRemittanceCycleDays,
      cycleWeekday: users.codRemittanceCycleWeekday,
      cycleHoldDays: users.codRemittanceCycleHoldDays,
    })
    .from(codRemittances)
    .innerJoin(users, eq(users.id, codRemittances.userId));

  const batchIds = new Set<string>();
  const staleBatchIds = new Set<string>();
  let linked = 0;

  for (const row of rows) {
    if (row.status === "on_hold") {
      if (row.oldBatchId) staleBatchIds.add(row.oldBatchId);
      await db.update(codRemittances).set({ batchId: null, updatedAt: new Date() }).where(eq(codRemittances.id, row.id));
      continue;
    }
    const isRemitted = row.status === "remitted";
    const expected = expectedRemittanceDate(row.collectedAt, readCodRemittanceCycle({
      codRemittanceCycleType: row.cycleType,
      codRemittanceCycleDays: row.cycleDays,
      codRemittanceCycleWeekday: row.cycleWeekday,
      codRemittanceCycleHoldDays: row.cycleHoldDays,
    }));
    const key = isRemitted
      ? `remitted:${row.utrNumber || dateKey(row.creditedAt)}`
      : `upcoming:${dateKey(expected)}`;
    const [batch] = await db
      .insert(codRemittanceBatches)
      .values({
        userId: row.userId,
        batchNumber: `EC-${row.userId.slice(0, 8)}-${key.replace(/[^a-z0-9]+/gi, "-")}`,
        expectedDate: expected,
        remittanceDate: isRemitted ? row.creditedAt : null,
        utrNumber: row.utrNumber,
        status: isRemitted ? "remitted" : "upcoming",
      })
      .onConflictDoNothing({ target: [codRemittanceBatches.userId, codRemittanceBatches.batchNumber] })
      .returning({ id: codRemittanceBatches.id });

    const existing = batch ?? (await db.query.codRemittanceBatches.findFirst({
      where: and(
        eq(codRemittanceBatches.userId, row.userId),
        eq(
          codRemittanceBatches.batchNumber,
          `EC-${row.userId.slice(0, 8)}-${key.replace(/[^a-z0-9]+/gi, "-")}`,
        ),
      ),
      columns: { id: true },
    }));
    if (!existing) continue;

    batchIds.add(existing.id);
    if (row.oldBatchId && row.oldBatchId !== existing.id) staleBatchIds.add(row.oldBatchId);
    await db.update(codRemittances).set({ batchId: existing.id, updatedAt: new Date() }).where(eq(codRemittances.id, row.id));
    linked += 1;
  }

  for (const batchId of batchIds) {
    const [batchRows] = await Promise.all([
      db.select().from(codRemittances).where(and(eq(codRemittances.batchId, batchId), ne(codRemittances.status, "on_hold"))),
    ]);
    const pending = batchRows.filter((row) => row.status !== "remitted");
    const credited = batchRows.filter((row) => row.status === "remitted");
    const codAvailable = batchRows.reduce((sum, row) => sum + amount(row.codAmount), 0);
    const remittedAmount = credited.reduce((sum, row) => sum + amount(row.remittableAmount), 0);
    const deductions = credited.reduce(
      (sum, row) => sum + Math.max(0, amount(row.codAmount) - amount(row.remittableAmount)),
      0,
    );
    const expectedDates = pending.map((row) => row.collectedAt).filter(Boolean) as Date[];
    const [batch] = await db.select().from(codRemittanceBatches).where(eq(codRemittanceBatches.id, batchId));
    if (!batch) continue;
    const cycleUser = await db.query.users.findFirst({
      where: eq(users.id, batch.userId),
      columns: {
        codRemittanceCycleType: true,
        codRemittanceCycleDays: true,
        codRemittanceCycleWeekday: true,
        codRemittanceCycleHoldDays: true,
      },
    });
    const cycle = readCodRemittanceCycle(cycleUser ?? {});
    const dates = expectedDates
      .map((value) => expectedRemittanceDate(value, cycle))
      .filter(Boolean) as Date[];
    const latestCredit = credited.map((row) => row.creditedAt).filter(Boolean).sort((a, b) => b!.getTime() - a!.getTime())[0] ?? null;
    await db.update(codRemittanceBatches).set({
      codAvailable: codAvailable.toFixed(2),
      remittedAmount: remittedAmount.toFixed(2),
      deductions: deductions.toFixed(2),
      expectedDate: dates.sort((a, b) => a.getTime() - b.getTime())[0] ?? batch.expectedDate,
      remittanceDate: latestCredit,
      status: pending.length ? "upcoming" : "remitted",
      updatedAt: new Date(),
    }).where(eq(codRemittanceBatches.id, batchId));
  }

  for (const batchId of staleBatchIds) await refreshBatchTotals(batchId);

  return { remittances: rows.length, batches: batchIds.size, linked };
}

export async function resynchronizePendingCodRemittanceBatches(userIds: string[]): Promise<void> {
  if (!userIds.length) return;
  const rows = await db
    .select({ id: codRemittances.id })
    .from(codRemittances)
    .where(and(
      inArray(codRemittances.userId, userIds),
      eq(codRemittances.status, "pending"),
    ));
  for (const row of rows) await synchronizeCodRemittanceBatch(row.id);
}

export async function ensureCodRemittanceBatchSchema(): Promise<void> {
  await db.execute(sql.raw(`
    ALTER TABLE "users"
      ADD COLUMN IF NOT EXISTS "cod_remittance_cycle_type" varchar(16) NOT NULL DEFAULT 'dplus',
      ADD COLUMN IF NOT EXISTS "cod_remittance_cycle_weekday" integer NOT NULL DEFAULT 5,
      ADD COLUMN IF NOT EXISTS "cod_remittance_cycle_hold_days" integer NOT NULL DEFAULT 7;
    DO $$ BEGIN
      CREATE TYPE "cod_remittance_batch_status" AS ENUM ('upcoming', 'initiated', 'remitted', 'on_hold');
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$;
    CREATE TABLE IF NOT EXISTS "cod_remittance_batches" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "batch_number" varchar(64) NOT NULL,
      "expected_date" timestamptz,
      "remittance_date" timestamptz,
      "utr_number" text,
      "cod_available" numeric(14,2) NOT NULL DEFAULT 0,
      "deductions" numeric(14,2) NOT NULL DEFAULT 0,
      "remitted_amount" numeric(14,2) NOT NULL DEFAULT 0,
      "remittance_method" varchar(32) NOT NULL DEFAULT 'Manual',
      "status" "cod_remittance_batch_status" NOT NULL DEFAULT 'upcoming',
      "notes" text,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT "cod_remittance_batch_user_number_uq" UNIQUE ("user_id", "batch_number")
    );
    ALTER TABLE "cod_remittances" ADD COLUMN IF NOT EXISTS "batch_id" uuid REFERENCES "cod_remittance_batches"("id") ON DELETE SET NULL;
    CREATE INDEX IF NOT EXISTS "cod_remittance_batch_user_expected_idx" ON "cod_remittance_batches" ("user_id", "expected_date");
    CREATE INDEX IF NOT EXISTS "cod_remittance_batch_status_expected_idx" ON "cod_remittance_batches" ("status", "expected_date");
    CREATE INDEX IF NOT EXISTS "cod_batch_idx" ON "cod_remittances" ("batch_id");
  `));
}

export async function getCodRemittanceBatchSummary(userId?: string) {
  const batches = await db
    .select({
      id: codRemittanceBatches.id,
      userId: codRemittanceBatches.userId,
      batchNumber: codRemittanceBatches.batchNumber,
      expectedDate: codRemittanceBatches.expectedDate,
      remittanceDate: codRemittanceBatches.remittanceDate,
      utrNumber: codRemittanceBatches.utrNumber,
      codAvailable: codRemittanceBatches.codAvailable,
      deductions: codRemittanceBatches.deductions,
      remittedAmount: codRemittanceBatches.remittedAmount,
      remittanceMethod: codRemittanceBatches.remittanceMethod,
      status: codRemittanceBatches.status,
      notes: codRemittanceBatches.notes,
      createdAt: codRemittanceBatches.createdAt,
      updatedAt: codRemittanceBatches.updatedAt,
      sellerName: users.businessName,
      sellerEmail: users.email,
    })
    .from(codRemittanceBatches)
    .innerJoin(users, eq(users.id, codRemittanceBatches.userId))
    .where(userId ? eq(codRemittanceBatches.userId, userId) : undefined)
    .orderBy(sql`
      CASE WHEN ${codRemittanceBatches.status} = 'upcoming' THEN 0 ELSE 1 END ASC,
      CASE WHEN ${codRemittanceBatches.status} = 'upcoming' THEN ${codRemittanceBatches.expectedDate} END ASC NULLS LAST,
      CASE WHEN ${codRemittanceBatches.status} <> 'upcoming'
        THEN COALESCE(${codRemittanceBatches.remittanceDate}, ${codRemittanceBatches.expectedDate}, ${codRemittanceBatches.createdAt})
      END DESC NULLS LAST
    `);
  if (!batches.length) return [];
  const remittanceRows = await db
    .select({
      id: codRemittances.id,
      batchId: codRemittances.batchId,
      remittableAmount: codRemittances.remittableAmount,
      totalAwbs: count(codRemittances.id),
    })
    .from(codRemittances)
    .where(and(inArray(codRemittances.batchId, batches.map((batch) => batch.id)), ne(codRemittances.status, "on_hold")))
    .groupBy(codRemittances.id, codRemittances.batchId, codRemittances.remittableAmount);
  const countByBatch = remittanceRows.reduce<Record<string, number>>((groups, row) => {
    if (!row.batchId) return groups;
    groups[row.batchId] = (groups[row.batchId] ?? 0) + Number(row.totalAwbs ?? 0);
    return groups;
  }, {});
  const remittancesById = new Map(remittanceRows.map((row) => [row.id, row]));
  const allocations = await db
    .select({
      remittanceIds: codSettlementAllocations.remittanceIds,
      totalRemittance: codSettlementAllocations.totalRemittance,
      creditAdjusted: codSettlementAllocations.creditAdjusted,
      bankPayout: codSettlementAllocations.bankPayout,
    })
    .from(codSettlementAllocations)
    .where(inArray(codSettlementAllocations.userId, [...new Set(batches.map((batch) => batch.userId))]));
  const settlementByBatch = new Map<string, { total: number; credit: number; bank: number }>();
  for (const allocation of allocations) {
    const byBatch = new Map<string, number>();
    for (const remittanceId of allocation.remittanceIds) {
      const row = remittancesById.get(remittanceId);
      if (row?.batchId) byBatch.set(row.batchId, (byBatch.get(row.batchId) ?? 0) + amount(row.remittableAmount));
    }
    const linkedTotal = [...byBatch.values()].reduce((sum, value) => sum + value, 0);
    if (linkedTotal <= 0) continue;
    const entries = [...byBatch.entries()].sort(([a], [b]) => a.localeCompare(b));
    let creditAssigned = 0;
    let bankAssigned = 0;
    entries.forEach(([batchId, linkedAmount], index) => {
      const isLast = index === entries.length - 1;
      const credit = isLast
        ? amount(allocation.creditAdjusted) - creditAssigned
        : Math.round((amount(allocation.creditAdjusted) * linkedAmount / linkedTotal) * 100) / 100;
      const bank = isLast
        ? amount(allocation.bankPayout) - bankAssigned
        : Math.round((amount(allocation.bankPayout) * linkedAmount / linkedTotal) * 100) / 100;
      creditAssigned += credit;
      bankAssigned += bank;
      const current = settlementByBatch.get(batchId) ?? { total: 0, credit: 0, bank: 0 };
      settlementByBatch.set(batchId, { total: current.total + credit + bank, credit: current.credit + credit, bank: current.bank + bank });
    });
  }
  return batches.map((batch) => {
    const settlement = settlementByBatch.get(batch.id);
    return {
      ...batch,
      totalAwbs: countByBatch[batch.id] ?? 0,
      remittanceMethod: settlement ? "Credit adjustment" : batch.remittanceMethod,
      creditAdjusted: settlement?.credit ?? 0,
      bankPayout: settlement?.bank ?? 0,
      manualPayout: Math.max(0, amount(batch.remittedAmount) - (settlement?.total ?? 0)),
    };
  });
}

function istDate(value: Date | string | null | undefined): string {
  return formatIstDateTime(value);
}

export async function buildCodRemittanceBatchReport(batchId: string, userId?: string): Promise<{
  filename: string;
  content: Buffer;
}> {
  const batch = await db.query.codRemittanceBatches.findFirst({
    where: userId
      ? and(eq(codRemittanceBatches.id, batchId), eq(codRemittanceBatches.userId, userId))
      : eq(codRemittanceBatches.id, batchId),
  });
  if (!batch) throw new AppError(404, "Remittance batch not found");

  const shipmentRows = await db
    .select({
      awb: codRemittances.awbNumber,
      deliveredAt: orders.deliveredAt,
      collectedAt: codRemittances.collectedAt,
      shippedAt: orders.pickedUpAt,
      orderId: orders.systemOrderId,
      fallbackOrderId: codRemittances.orderNumber,
      courier: codRemittances.courierPartner,
      orderValue: codRemittances.codAmount,
      metadata: orders.metadata,
    })
    .from(codRemittances)
    .leftJoin(orders, eq(orders.id, codRemittances.orderId))
    .where(and(eq(codRemittances.batchId, batch.id), ne(codRemittances.status, "on_hold")))
    .orderBy(asc(sql`coalesce(${orders.deliveredAt}, ${codRemittances.collectedAt}, ${codRemittances.createdAt})`));

  const awbRows: unknown[][] = [
    ["CRF ID", "AWB", "Delivered Date", "Shipped Date", "Order Id", "Courier", "Order Value", "Channel Name", "Remittance Date", "UTR", "total_adjusted_amt", "Linked CRF Ids"],
    ...shipmentRows.map((row) => {
      const metadata = (row.metadata ?? {}) as Record<string, unknown>;
      return [
        batch.batchNumber,
        row.awb ?? "",
        istDate(row.deliveredAt ?? row.collectedAt),
        istDate(row.shippedAt),
        row.orderId ?? row.fallbackOrderId ?? "",
        row.courier ?? "",
        amount(row.orderValue),
        reportChannel(metadata),
        istDate(batch.remittanceDate ?? batch.expectedDate),
        batch.utrNumber ?? "",
        "",
        "",
      ];
    }),
  ];

  const isRemitted = batch.status === "remitted";
  const remittanceAmount = isRemitted
    ? amount(batch.remittedAmount)
    : Math.max(0, amount(batch.codAvailable) - amount(batch.deductions));
  const crfRows: unknown[][] = [
    ["Date", "CRF ID", "COD Available", "Freight Charges from COD", "Early COD Charges", "RTO Reversal Amount", "Remittance Amount", "Remittance Method", "UTR", "Adjusted Amount", "Status", "remarks"],
    [
      istDate(batch.remittanceDate ?? batch.expectedDate),
      batch.batchNumber,
      amount(batch.codAvailable),
      0,
      amount(batch.deductions),
      0,
      remittanceAmount,
      batch.remittanceMethod,
      batch.utrNumber ?? "",
      "",
      isRemitted ? "Remittance success" : "Upcoming",
      isRemitted ? "Remitted" : "Upcoming",
    ],
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(awbRows), "AWB level report");
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(crfRows), "CRF level report");
  const content = XLSX.write(workbook, { type: "buffer", bookType: "xls" }) as Buffer;
  return { filename: `${batch.batchNumber}.xls`, content };
}
