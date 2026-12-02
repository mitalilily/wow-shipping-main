import { and, asc, desc, eq, gte, ilike, isNotNull, isNull, lte, notInArray, or, count, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import {
  orders,
  users,
  wallets,
  weightDiscrepancies,
  weightDiscrepancyHistory,
  weightFreezes,
  walletTransactions,
  couriers,
} from "../db/schema.js";
import { AppError } from "../utils/AppError.js";
import { createWalletTransactionInTransaction, TransactionType } from "./wallet.js";
import { uploadDocument, deleteDocument } from "./storage.js";
import { randomUUID } from "node:crypto";
import { pricingAuditSnapshotFromMetadata, resolvePricingAuditSnapshot } from "./pricingAudit.js";
import { bookedChargeableWeight, calculateWeightAdjustment, money } from "./weightPricing.js";
import { evidenceCategories, validateEvidenceDetails, validateEvidenceImage } from "./weightEvidenceValidation.js";

export type WeightDiscrepancyStatus = "new" | "dispute_raised" | "accepted" | "auto_accepted" | "rejected";
export type WeightFreezeStatus = "suggested" | "not_requested" | "request_raised" | "request_accepted" | "request_rejected" | "defreeze";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function date(value: unknown): Date | undefined {
  if (!value) return undefined;
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function objectOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

async function findSeller(reference: string) {
  const value = reference.trim();
  if (!value) return undefined;
  if (uuidPattern.test(value)) {
    const byId = await db.query.users.findFirst({ where: eq(users.id, value) });
    if (byId) return byId;
  }
  return db.query.users.findFirst({
    where: or(eq(users.sellerCode, value), eq(users.email, value.toLowerCase())),
  });
}

async function resolveDiscrepancyShipment(input: Record<string, unknown>) {
  const awb = String(input.awb ?? "").trim();
  const orderNumber = String(input.orderNumber ?? "").trim();
  const sellerReference = String(input.userId ?? "").trim();
  if (!awb && !orderNumber) throw new AppError(400, "AWB or order number is required");

  const suppliedSeller = sellerReference ? await findSeller(sellerReference) : undefined;
  if (sellerReference && !suppliedSeller) {
    throw new AppError(400, "Seller was not found. Use its UUID, seller code, or email address.");
  }

  let order = awb
    ? await db.query.orders.findFirst({ where: eq(orders.awb, awb) })
    : undefined;
  if (!order && orderNumber) {
    order = await db.query.orders.findFirst({ where: eq(orders.systemOrderId, orderNumber) });
  }

  // Seller order references are only unique within that seller. Resolve those
  // after the seller has been validated, never by guessing across accounts.
  if (!order && orderNumber && suppliedSeller) {
    order = await db.query.orders.findFirst({
      where: and(eq(orders.userId, suppliedSeller.id), eq(orders.orderId, orderNumber)),
    });
  }

  if (!order) throw new AppError(404, "Shipment was not found. Provide a valid AWB or system order number.");
  if (order && suppliedSeller && order.userId !== suppliedSeller.id) {
    throw new AppError(400, "The supplied seller does not own this shipment.");
  }
  if (order && awb && order.awb !== awb) {
    throw new AppError(400, "The supplied AWB does not match this order.");
  }
  if (order && orderNumber && order.systemOrderId !== orderNumber && order.orderId !== orderNumber) {
    throw new AppError(400, "The supplied order number does not match this shipment.");
  }

  const resolvedAwb = awb || order.awb || "";
  if (!resolvedAwb) throw new AppError(400, "The matched shipment does not have an AWB yet");
  return { awb: resolvedAwb, orderNumber, order, userId: order.userId };
}

type ExcessChargeCalculation = {
  charge: number;
  excessWeight: number | null;
  pricingBasis: Record<string, unknown>;
};

async function calculateExcessCharge(order: typeof orders.$inferSelect | undefined, appliedWeightKg: number | null, courierWeightKg: number | null): Promise<ExcessChargeCalculation> {
  if (!order || courierWeightKg === null) throw new AppError(409, "Pricing review required: shipment or measured weight is unavailable");
  void appliedWeightKg;
  return calculateWeightAdjustment(order, await resolvePricingAuditSnapshot(order.metadata), courierWeightKg);
}

async function priorWeightSettlement(orderId: string, userId: string, executor: Pick<typeof db, "execute"> = db, excludeId?: string) {
  const result = await executor.execute(sql`SELECT coalesce(sum(CASE WHEN wt.type='debit' THEN wt.amount::numeric ELSE -wt.amount::numeric END),0) AS net
    FROM wallet_transactions wt JOIN wallets w ON w.id=wt.wallet_id JOIN weight_discrepancies d ON d.id::text=wt.meta->>'discrepancy_id'
    WHERE d.order_id=${orderId}::uuid AND w.user_id=${userId}::uuid AND wt.meta->>'source'='weight_discrepancy'
    AND (${excludeId ?? null}::text IS NULL OR d.id::text<>${excludeId ?? null}::text)`);
  return money(Number(result.rows[0].net));
}

function remainingAdjustment(calculated: ExcessChargeCalculation, alreadySettled: number): ExcessChargeCalculation {
  const remaining = money(calculated.charge - alreadySettled);
  return { ...calculated, charge: remaining, pricingBasis: { ...calculated.pricingBasis,
    targetDifference: calculated.charge, priorSettledAdjustment: alreadySettled, difference: remaining,
    walletDirection: remaining > 0 ? "debit" : remaining < 0 ? "credit" : "none" } };
}

async function assertNoNewerSettlement(orderId: string, discrepancyId: string, executor: Pick<typeof db, "execute"> = db) {
  const result = await executor.execute(sql`SELECT EXISTS(SELECT 1 FROM weight_discrepancies WHERE order_id=${orderId}::uuid
    AND status IN ('accepted','auto_accepted') AND created_at>(SELECT created_at FROM weight_discrepancies WHERE id=${discrepancyId}::uuid)) AS found`);
  if (result.rows[0].found) throw new AppError(409, "Pricing review required: a newer weight adjustment has already been settled for this shipment");
}

async function syncNotRequestedFreezes(userId?: string) {
  const orderWhere = userId
    ? and(eq(orders.userId, userId), isNotNull(orders.awb), notInArray(orders.status, ["draft", "cancelled"]))
    : and(isNotNull(orders.awb), notInArray(orders.status, ["draft", "cancelled"]));
  const [eligibleOrders, existing] = await Promise.all([
    db.select().from(orders).where(orderWhere).limit(5000),
    db.select({ id: weightFreezes.id, userId: weightFreezes.userId, productId: weightFreezes.productId, metadata: weightFreezes.metadata }).from(weightFreezes).where(userId ? eq(weightFreezes.userId, userId) : undefined),
  ]);
  for (const order of eligibleOrders) {
    const existingRow = existing.find((row) => row.userId === order.userId && (row.productId === order.awb || row.productId === order.orderId));
    if (existingRow && existingRow.productId === order.awb && order.orderId) {
      await db.update(weightFreezes).set({ productId: order.orderId, metadata: { ...objectOf(existingRow.metadata), orderId: order.id, awb: order.awb }, updatedAt: new Date() }).where(eq(weightFreezes.id, existingRow.id));
    }
  }
  await db.update(weightFreezes).set({ status: "not_requested", updatedAt: new Date() }).where(and(eq(weightFreezes.status, "suggested"), userId ? eq(weightFreezes.userId, userId) : undefined));
  const existingKeys = new Set(existing.map((row) => `${row.userId}:${row.productId}`));
  const missing = eligibleOrders.filter((order) => !existingKeys.has(`${order.userId}:${order.orderId}`) && !existingKeys.has(`${order.userId}:${order.awb}`));
  for (const order of missing) {
    const item = Array.isArray(order.items) ? objectOf(order.items[0]) : {};
    const metadata = objectOf(order.metadata);
    await db.insert(weightFreezes).values({
      userId: order.userId,
      productId: order.orderId ?? order.awb,
      productName: String(item.name ?? order.orderId ?? order.awb),
      sku: String(item.sku ?? "") || null,
      channel: String(metadata.platform ?? metadata.channel ?? "Manual"),
      orderCount: 1,
      currentWeight: order.weight === null ? null : Number(order.weight) / 1000,
      status: "not_requested",
      metadata: { source: "existing_order", orderId: order.id, awb: order.awb },
    });
  }
}

function pageParams(page?: number, limit?: number) {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const safePage = Math.max(Number(page) || 1, 1);
  return { limit: safeLimit, offset: (safePage - 1) * safeLimit, page: safePage };
}

function discrepancyWhere(opts: { userId?: string; status?: string; search?: string; dateFrom?: string; dateTo?: string }) {
  const conditions = [] as ReturnType<typeof eq>[];
  if (opts.userId) conditions.push(eq(weightDiscrepancies.userId, opts.userId));
  if (opts.status && opts.status !== "all") conditions.push(eq(weightDiscrepancies.status, opts.status));
  if (opts.search?.trim()) {
    const q = `%${opts.search.trim()}%`;
    conditions.push(or(
      ilike(weightDiscrepancies.awb, q),
      ilike(weightDiscrepancies.orderNumber, q),
      ilike(weightDiscrepancies.productName, q),
      ilike(weightDiscrepancies.sku, q),
      ilike(weightDiscrepancies.courierPartner, q),
    ) as ReturnType<typeof eq>);
  }
  const from = date(opts.dateFrom);
  const to = date(opts.dateTo);
  if (from) conditions.push(gte(weightDiscrepancies.createdAt, from) as ReturnType<typeof eq>);
  if (to) conditions.push(lte(weightDiscrepancies.createdAt, to) as ReturnType<typeof eq>);
  return conditions.length ? and(...conditions) : undefined;
}

function freezeWhere(opts: { userId?: string; status?: string; search?: string; channel?: string; dateFrom?: string; dateTo?: string }) {
  const conditions = [] as ReturnType<typeof eq>[];
  if (opts.userId) conditions.push(eq(weightFreezes.userId, opts.userId));
  if (opts.status && opts.status !== "all") conditions.push(eq(weightFreezes.status, opts.status));
  if (!opts.userId && opts.status === "all") conditions.push(notInArray(weightFreezes.status, ["not_requested", "suggested"]));
  if (opts.channel && opts.channel !== "all") conditions.push(eq(weightFreezes.channel, opts.channel));
  if (opts.search?.trim()) {
    const q = `%${opts.search.trim()}%`;
    conditions.push(or(
      ilike(weightFreezes.productId, q),
      ilike(weightFreezes.productName, q),
      ilike(weightFreezes.sku, q),
      ilike(weightFreezes.channel, q),
    ) as ReturnType<typeof eq>);
  }
  const from = date(opts.dateFrom);
  const to = date(opts.dateTo);
  if (from) conditions.push(gte(weightFreezes.createdAt, from) as ReturnType<typeof eq>);
  if (to) conditions.push(lte(weightFreezes.createdAt, to) as ReturnType<typeof eq>);
  return conditions.length ? and(...conditions) : undefined;
}

async function writeHistory(discrepancyId: string, actorId: string | undefined, action: string, remarks?: string, metadata?: Record<string, unknown>) {
  await db.insert(weightDiscrepancyHistory).values({ discrepancyId, actorId, action, remarks, metadata });
}

async function debitAcceptedDiscrepancy(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], discrepancy: typeof weightDiscrepancies.$inferSelect, actorId?: string) {
  const charge = num(discrepancy.excessCharge) ?? 0;
  if (charge === 0) return null;
  const wallet = await tx.query.wallets.findFirst({ where: eq(wallets.userId, discrepancy.userId) });
  if (!wallet) throw new AppError(400, "Seller wallet is not available for this discrepancy");
  const { transaction } = await createWalletTransactionInTransaction(tx, {
    walletId: wallet.id,
    amount: Math.abs(charge),
    type: charge > 0 ? TransactionType.DEBIT : TransactionType.CREDIT,
    reason: charge > 0 ? "Weight Discrepancy Accepted" : "Weight Discrepancy Credit",
    ref: discrepancy.awb,
    meta: {
      source: "weight_discrepancy",
      discrepancy_id: discrepancy.id,
      order_number: discrepancy.orderNumber ?? undefined,
      courier_name: discrepancy.courierPartner ?? undefined,
      accepted_by: actorId ?? "system",
    },
  });
  return transaction;
}

async function lockAndGetDiscrepancy(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  id: string,
  userId?: string,
) {
  await tx.execute(sql`SELECT id FROM weight_discrepancies WHERE id = ${id} FOR UPDATE`);
  const discrepancy = await tx.query.weightDiscrepancies.findFirst({ where: eq(weightDiscrepancies.id, id) });
  if (!discrepancy || (userId && discrepancy.userId !== userId)) throw new AppError(404, "Weight discrepancy not found");
  return discrepancy;
}

async function acceptWeightDiscrepancy(
  id: string,
  actorId: string | undefined,
  userId: string | undefined,
  status: "accepted" | "auto_accepted",
  remarks?: string,
  assertSellerAccess?: (id: string) => void,
) {
  return db.transaction(async (tx) => {
    const current = await lockAndGetDiscrepancy(tx, id, userId);
    assertSellerAccess?.(current.userId);
    if (!["new", "dispute_raised"].includes(current.status)) {
      throw new AppError(409, "This discrepancy has already been resolved");
    }
    if (current.orderId) await tx.execute(sql`SELECT id FROM orders WHERE id=${current.orderId}::uuid FOR UPDATE`);
    if (current.orderId) await assertNoNewerSettlement(current.orderId, current.id, tx);
    const order = current.orderId ? await tx.query.orders.findFirst({ where: and(eq(orders.id, current.orderId), eq(orders.userId, current.userId)) }) : undefined;
    if (order && order.awb !== current.awb) throw new AppError(409, "Pricing review required: this record belongs to an earlier booking of the shipment");
    const calculated = remainingAdjustment(await calculateExcessCharge(order, current.appliedWeight, current.courierChargedWeight), order ? await priorWeightSettlement(order.id, current.userId, tx) : 0);
    const transaction = await debitAcceptedDiscrepancy(tx, { ...current, excessCharge: String(calculated.charge) }, actorId);
    const now = new Date();
    const [discrepancy] = await tx.update(weightDiscrepancies).set({
      status,
      acceptedAt: now,
      acceptedBy: actorId ?? null,
      resolvedAt: now,
      updatedAt: now,
      excessCharge: String(calculated.charge), excessWeight: calculated.excessWeight,
      metadata: { ...objectOf(current.metadata), pricingCalculation: calculated.pricingBasis },
    }).where(eq(weightDiscrepancies.id, id)).returning();
    await tx.insert(weightDiscrepancyHistory).values({
      discrepancyId: id,
      actorId,
      action: status,
      remarks,
      metadata: { walletTransactionId: transaction?.id },
    });
    return { discrepancy, transaction };
  });
}

async function processDueAutoSubmissions() {
  const due = await db.query.weightDiscrepancies.findMany({
    where: and(eq(weightDiscrepancies.status, "new"), lte(weightDiscrepancies.autoSubmitAt, new Date())),
    limit: 50,
  });
  for (const discrepancy of due) {
    try {
      await acceptWeightDiscrepancy(
        discrepancy.id,
        undefined,
        undefined,
        "auto_accepted",
        "Automatically accepted after the configured auto-submit date",
      );
    } catch {
      // A seller with insufficient balance remains visible as new for manual resolution.
    }
  }
}

export async function listWeightDiscrepancies(opts: { userId?: string; status?: string; search?: string; dateFrom?: string; dateTo?: string; page?: number; limit?: number }) {
  await processDueAutoSubmissions();
  const { limit, offset, page } = pageParams(opts.page, opts.limit);
  const where = discrepancyWhere(opts);
  const [rowsRaw, total] = await Promise.all([
    db.select().from(weightDiscrepancies).where(where).orderBy(desc(weightDiscrepancies.updatedAt), desc(weightDiscrepancies.createdAt)).limit(limit).offset(offset),
    db.select({ value: count() }).from(weightDiscrepancies).where(where),
  ]);
  const sellerIds = [...new Set(rowsRaw.map((row) => row.userId))];
  const sellers = sellerIds.length ? await db.select({ id: users.id, name: users.name, email: users.email, sellerCode: users.sellerCode }).from(users).where(or(...sellerIds.map((id) => eq(users.id, id)))) : [];
  const sellerMap = new Map(sellers.map((seller) => [seller.id, seller]));
  const rows = rowsRaw.map((row) => ({ ...row, userName: sellerMap.get(row.userId)?.name ?? sellerMap.get(row.userId)?.email ?? row.userId, sellerCode: sellerMap.get(row.userId)?.sellerCode ?? null }));
  return { discrepancies: rows, pagination: { page, limit, total: Number(total[0]?.value ?? 0), pages: Math.ceil(Number(total[0]?.value ?? 0) / limit) } };
}

export async function getWeightDiscrepancy(id: string, userId?: string, assertSellerAccess?: (id: string) => void) {
  const where = userId ? and(eq(weightDiscrepancies.id, id), eq(weightDiscrepancies.userId, userId)) : eq(weightDiscrepancies.id, id);
  const discrepancy = await db.query.weightDiscrepancies.findFirst({ where });
  if (!discrepancy) throw new AppError(404, "Weight discrepancy not found");
  assertSellerAccess?.(discrepancy.userId);
  const history = await db.select().from(weightDiscrepancyHistory).where(eq(weightDiscrepancyHistory.discrepancyId, id)).orderBy(asc(weightDiscrepancyHistory.createdAt));
  const order = discrepancy.orderId ? await db.query.orders.findFirst({ where: and(eq(orders.id, discrepancy.orderId), eq(orders.userId, discrepancy.userId)) }) : undefined;
  const wallet = await db.query.wallets.findFirst({ where: eq(wallets.userId, discrepancy.userId) });
  const courier = order?.courierId ? await db.query.couriers.findFirst({ where: eq(couriers.id, order.courierId), columns: { name: true } }) : undefined;
  const bookingTransactions = order && wallet ? await db.select({ amount: walletTransactions.amount, createdAt: walletTransactions.createdAt, reason: walletTransactions.reason }).from(walletTransactions).where(and(eq(walletTransactions.walletId, wallet.id), eq(walletTransactions.type, "debit"), eq(walletTransactions.ref, order.orderId), sql`${walletTransactions.meta}->>'discrepancy_id' IS NULL`, sql`${walletTransactions.meta} ? 'freight_charges'`)) : [];
  let calculation: Record<string, any>;
  const audit = order ? await resolvePricingAuditSnapshot(order.metadata) : null;
  const pending = ["new", "dispute_raised"].includes(discrepancy.status);
  try {
    if (order && ["new", "dispute_raised"].includes(discrepancy.status)) await assertNoNewerSettlement(order.id, discrepancy.id);
    calculation = remainingAdjustment(await calculateExcessCharge(order, discrepancy.appliedWeight, discrepancy.courierChargedWeight), order ? await priorWeightSettlement(order.id, discrepancy.userId, db, discrepancy.id) : 0).pricingBasis;
  }
  catch (error) {
    if (!(error instanceof AppError) || error.status !== 409) throw error;
    calculation = { status: "review_required", message: error.message };
  }
  const settledCalculation = objectOf(objectOf(discrepancy.metadata).pricingCalculation);
  if (!pending && settledCalculation.status === "verified") calculation = settledCalculation;
  const settlements = wallet ? await db.select({ amount: walletTransactions.amount, type: walletTransactions.type, createdAt: walletTransactions.createdAt }).from(walletTransactions).where(and(eq(walletTransactions.walletId, wallet.id), sql`${walletTransactions.meta}->>'discrepancy_id'=${id}`)) : [];
  const difference = calculation.status === "verified" ? Number(pending ? calculation.difference : discrepancy.status === "rejected" ? 0 : discrepancy.excessCharge) : null;
  const balance = wallet ? Number(wallet.balance) : null;
  return { discrepancy, history, calculation, pricingTerms: audit ? { sellerPlan: audit.sellerPlan, capturedAt: audit.capturedAt, model: audit.pricingModel,
    pricingCardVersionId: audit.pricingCardVersionId, planVersionId: audit.planVersionId, sellerAssignmentVersionId: audit.sellerAssignmentVersionId,
    pricingCardRevision: audit.pricingCardRevision, zone: objectOf(audit.bookedRate).zone,
    weightSlabs: objectOf(audit.pricingCard).weightSlabs, selectedZoneRate: objectOf(audit.pricingCard).selectedZoneRate,
    b2bZoneRate: objectOf(audit.pricingCard).zoneRate, additionalCharges: objectOf(audit.pricingCard).additionalCharges,
  } : null, shipment: order ? {
    orderId: order.orderId, systemOrderId: order.systemOrderId, awb: order.awb, orderType: order.orderType,
    bookedAt: order.awbAssignedAt, createdAt: order.createdAt, status: order.status, paymentType: order.paymentMode,
    actualWeightKg: Number(order.weight ?? 0) / 1000, dimensions: order.dimensions, courierName: objectOf(audit?.courier).name ?? courier?.name ?? null,
    chargeableWeightKg: bookedChargeableWeight(order, pricingAuditSnapshotFromMetadata(order.metadata)),
    bookingCharges: order.rateSnapshot, bookingTransactions, destination: { city: objectOf(order.deliveryAddress).city, state: objectOf(order.deliveryAddress).state, pincode: objectOf(order.deliveryAddress).pincode },
    items: order.items,
  } : null, wallet: { currentBalance: balance, direction: difference === null ? "review_required" : difference > 0 ? "debit" : difference < 0 ? "credit" : "none",
    adjustmentAmount: difference === null ? null : Math.abs(difference), projectedBalance: balance !== null && difference !== null ? money(balance - (pending ? difference : 0)) : null,
    pending, settlements }, reference: { importedExcessAmount: objectOf(discrepancy.metadata).reportedExcessCharge ?? objectOf(discrepancy.metadata).reportedExcessAmount ?? null,
      previouslyRecordedAmount: objectOf(discrepancy.metadata).previousExcessCharge ?? null } };
}

/** Reprice only unresolved records. Historical settlements never move wallets. */
export async function refreshUnsettledWeightPricing(id: string) {
  return db.transaction(async (tx) => {
    const row = await lockAndGetDiscrepancy(tx, id);
    if (!["new", "dispute_raised"].includes(row.status)) return "settled_unchanged";
    const metadata = objectOf(row.metadata);
    const order = row.orderId ? await tx.query.orders.findFirst({ where: and(eq(orders.id, row.orderId), eq(orders.userId, row.userId)) }) : undefined;
    let calculated: ExcessChargeCalculation;
    try { calculated = await calculateExcessCharge(order, row.appliedWeight, row.courierChargedWeight); }
    catch (error) {
      if (!(error instanceof AppError) || error.status !== 409) throw error;
      calculated = { charge: 0, excessWeight: row.excessWeight, pricingBasis: { status: "review_required", message: error.message, source: "historical_pricing_unavailable" } };
    }
    await tx.update(weightDiscrepancies).set({ excessCharge: String(calculated.charge), excessWeight: calculated.excessWeight,
      metadata: { ...metadata, previousExcessCharge: metadata.previousExcessCharge ?? row.excessCharge, pricingCalculation: calculated.pricingBasis, calculationVersion: 2 }, updatedAt: new Date() }).where(eq(weightDiscrepancies.id, id));
    await tx.insert(weightDiscrepancyHistory).values({ discrepancyId: id, action: "pricing_review", metadata: { previousExcessCharge: row.excessCharge, calculatedCharge: calculated.charge, pricingCalculation: calculated.pricingBasis } });
    return calculated.pricingBasis.status === "verified" ? "recalculated" : "review_required";
  });
}

export async function createWeightDiscrepancy(
  input: Record<string, unknown>,
  actorId?: string,
  options?: { reportedExcessCharge?: number },
  assertSellerAccess?: (id: string) => void,
) {
  const { awb, orderNumber, order, userId } = await resolveDiscrepancyShipment(input);
  assertSellerAccess?.(userId);
  const freezeRows = await db.select().from(weightFreezes).where(eq(weightFreezes.userId, userId));
  const matchingFreeze = freezeRows.find((freeze) => freeze.productId === (order?.orderId ?? orderNumber) || freeze.productId === awb || objectOf(freeze.metadata).awb === awb);
  if (matchingFreeze?.status === "request_accepted" || matchingFreeze?.status === "defreeze") {
    throw new AppError(409, "This shipment has an accepted weight freeze. An admin must defreeze it and the seller must confirm before adding a weight discrepancy.");
  }
  const reportedApplied = num(input.appliedWeight);
  const originalWeight = bookedChargeableWeight(order, pricingAuditSnapshotFromMetadata(order.metadata));
  const applied = originalWeight > 0 ? originalWeight : reportedApplied;
  const charged = num(input.courierChargedWeight);
  if (applied === null || applied <= 0 || charged === null || charged <= 0) {
    throw new AppError(400, "Applied weight and courier charged weight must both be greater than zero");
  }
  const autoSubmitAt = date(input.autoSubmitAt);
  if (input.autoSubmitAt && !autoSubmitAt) throw new AppError(400, "Auto-submit date is invalid");
  if (options?.reportedExcessCharge !== undefined && !Number.isFinite(options.reportedExcessCharge)) {
    throw new AppError(400, "Reported excess charge is invalid");
  }
  const bookingPricingAuditSnapshot = order ? pricingAuditSnapshotFromMetadata(order.metadata) : null;
  let calculated: ExcessChargeCalculation;
  try { calculated = await calculateExcessCharge(order, applied, charged); }
  catch (error) {
    if (!(error instanceof AppError) || error.status !== 409) throw error;
    calculated = { charge: 0, excessWeight: Number((charged - applied).toFixed(6)), pricingBasis: { status: "review_required", message: error.message, source: "historical_pricing_unavailable" } };
  }
  if (calculated.pricingBasis.status === "verified") calculated = remainingAdjustment(calculated, await priorWeightSettlement(order.id, userId));
  const created = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${'weight-import:' + order.id + ':' + charged},0))`);
    const existing = await tx.query.weightDiscrepancies.findFirst({ where: and(eq(weightDiscrepancies.orderId, order.id), eq(weightDiscrepancies.awb, awb), eq(weightDiscrepancies.courierChargedWeight, charged)) });
    if (existing) return existing;
    const [discrepancy] = await tx.insert(weightDiscrepancies).values({
      userId,
      orderId: order?.id,
      awb,
      orderNumber: orderNumber || order?.systemOrderId || order?.orderId || null,
      courierPartner: order?.serviceProvider ?? (String(input.courierPartner ?? "") || null),
      productName: String(input.productName ?? "") || null,
      sku: String(input.sku ?? "") || null,
      quantity: Math.max(Number(input.quantity) || 1, 1),
      appliedWeight: applied,
      courierDeadWeight: num(input.courierDeadWeight),
      courierVolumetricWeight: num(input.courierVolumetricWeight),
      courierChargedWeight: charged,
      excessWeight: calculated.excessWeight,
      excessCharge: String(calculated.charge),
      dimensions: objectOf(input.dimensions) as { length?: number; breadth?: number; height?: number },
      autoSubmitAt,
      metadata: {
        ...objectOf(input.metadata),
        // Copy the order evidence into the discrepancy itself. This gives an
        // auditor the exact booked plan/card even if the order metadata is
        // later redacted or the card is changed/deleted.
        bookingPricingAuditSnapshot,
        pricingCalculation: calculated.pricingBasis,
        reportedExcessCharge: options?.reportedExcessCharge ?? null,
        reportedAppliedWeight: reportedApplied,
        calculationVersion: 2,
      },
    }).returning();
    await tx.insert(weightDiscrepancyHistory).values({
      discrepancyId: discrepancy.id,
      actorId,
      action: "created",
      remarks: "Weight discrepancy created",
    });
    return discrepancy;
  });
  return created;
}

export async function takeWeightDiscrepancyAction(id: string, action: "accept" | "dispute" | "reject", actorId: string, userId?: string, remarks?: string, reason?: string, assertSellerAccess?: (id: string) => void) {
  if (!["accept", "dispute", "reject"].includes(action)) {
    throw new AppError(400, "Unsupported weight discrepancy action");
  }
  if (action === "accept") {
    return acceptWeightDiscrepancy(id, actorId, userId, "accepted", remarks, assertSellerAccess);
  }
  return db.transaction(async (tx) => {
    const current = await lockAndGetDiscrepancy(tx, id, userId);
    assertSellerAccess?.(current.userId);
    if (current.status !== "new" && current.status !== "dispute_raised") {
      throw new AppError(409, "This discrepancy has already been resolved");
    }
    if (action === "dispute") {
      const cleanReason = String(reason ?? "").trim();
      if (!cleanReason) throw new AppError(400, "A dispute reason is required");
      if (current.status !== "new") throw new AppError(409, "This discrepancy has already been disputed");
      const [discrepancy] = await tx.update(weightDiscrepancies).set({
        status: "dispute_raised",
        disputeReason: cleanReason,
        disputeRemarks: remarks ?? null,
        updatedAt: new Date(),
      }).where(eq(weightDiscrepancies.id, id)).returning();
      await tx.insert(weightDiscrepancyHistory).values({ discrepancyId: id, actorId, action: "dispute_raised", remarks, metadata: { reason: cleanReason } });
      return { discrepancy };
    }
    const [discrepancy] = await tx.update(weightDiscrepancies).set({
      status: "rejected",
      disputeRemarks: remarks ?? null,
      resolvedAt: new Date(),
      updatedAt: new Date(),
    }).where(eq(weightDiscrepancies.id, id)).returning();
    await tx.insert(weightDiscrepancyHistory).values({ discrepancyId: id, actorId, action: "rejected", remarks });
    return { discrepancy };
  });
}

export async function listWeightFreezes(opts: { userId?: string; status?: string; search?: string; channel?: string; dateFrom?: string; dateTo?: string; page?: number; limit?: number }) {
  await syncNotRequestedFreezes(opts.userId);
  const { limit, offset, page } = pageParams(opts.page, opts.limit);
  const where = freezeWhere(opts);
  const [rowsRaw, total] = await Promise.all([
    db.select().from(weightFreezes).where(where).orderBy(desc(weightFreezes.updatedAt), desc(weightFreezes.createdAt)).limit(limit).offset(offset),
    db.select({ value: count() }).from(weightFreezes).where(where),
  ]);
  const sellerIds = [...new Set(rowsRaw.map((row) => row.userId))];
  const sellers = sellerIds.length ? await db.select({ id: users.id, name: users.name, email: users.email, sellerCode: users.sellerCode }).from(users).where(or(...sellerIds.map((id) => eq(users.id, id)))) : [];
  const sellerMap = new Map(sellers.map((seller) => [seller.id, seller]));
  const rows = rowsRaw.map((row) => ({ ...row, userName: sellerMap.get(row.userId)?.name ?? sellerMap.get(row.userId)?.email ?? row.userId, sellerCode: sellerMap.get(row.userId)?.sellerCode ?? null }));
  const channels = await db.selectDistinct({ value: weightFreezes.channel }).from(weightFreezes).where(opts.userId ? eq(weightFreezes.userId, opts.userId) : undefined).orderBy(asc(weightFreezes.channel));
  return { freezes: rows, channels: channels.map((row) => row.value).filter(Boolean), pagination: { page, limit, total: Number(total[0]?.value ?? 0), pages: Math.ceil(Number(total[0]?.value ?? 0) / limit) } };
}

export async function takeWeightFreezeAction(id: string, action: "request" | "cancel_request" | "defreeze" | "accept" | "reject", actorId: string, userId?: string, details?: Record<string, unknown>) {
  const where = userId ? and(eq(weightFreezes.id, id), eq(weightFreezes.userId, userId)) : eq(weightFreezes.id, id);
  const freeze = await db.query.weightFreezes.findFirst({ where });
  if (!freeze) throw new AppError(404, "Weight freeze not found");
  if (action === "defreeze" && userId) throw new AppError(403, "Only an admin can defreeze an accepted weight freeze");
  if (action === "defreeze" && !userId && freeze.status !== "request_accepted") throw new AppError(400, "Only an accepted weight freeze can be defreezed");
  const reason = String(details?.reason ?? details?.rejectionReason ?? "").trim();
  if (action === "reject" && !reason) throw new AppError(400, "A rejection reason is required");
  if (action === "defreeze" && !userId && !reason) throw new AppError(400, "A defreeze reason is required");
  const now = new Date();
  const patch = action === "request"
    ? { status: "request_raised", requestedAt: now, updatedAt: now, metadata: { ...(freeze.metadata as Record<string, unknown> | null ?? {}), ...(details ?? {}) } }
    : action === "cancel_request"
      ? !userId
        ? (() => { throw new AppError(403, "Only the seller can cancel a freeze request"); })()
        : freeze.status !== "request_raised"
          ? (() => { throw new AppError(400, "Only a raised freeze request can be cancelled"); })()
          : { status: "not_requested", updatedAt: now }
    : action === "defreeze"
      ? { status: "defreeze", defreezeAt: now, updatedAt: now, metadata: { ...(freeze.metadata as Record<string, unknown> | null ?? {}), defreezeReason: reason } }
      : action === "accept"
        ? freeze.status === "defreeze" && userId
          ? { status: "defreeze_accepted", acceptedAt: now, updatedAt: now }
          : { status: "request_accepted", acceptedAt: now, updatedAt: now }
        : { status: "request_rejected", updatedAt: now, metadata: { ...(freeze.metadata as Record<string, unknown> | null ?? {}), rejectionReason: reason } };
  const [updated] = await db.update(weightFreezes).set(patch).where(eq(weightFreezes.id, id)).returning();
  return updated;
}

export async function createWeightFreeze(input: Record<string, unknown>, actorId?: string) {
  const [created] = await db.insert(weightFreezes).values({
    userId: String(input.userId ?? ""),
    productId: String(input.productId ?? "") || null,
    productName: String(input.productName ?? "") || null,
    sku: String(input.sku ?? "") || null,
    channel: String(input.channel ?? "") || null,
    orderCount: Math.max(Number(input.orderCount) || 0, 0),
    currentWeight: num(input.currentWeight),
    status: String(input.status ?? "not_requested"),
    autoSubmitAt: date(input.autoSubmitAt),
    metadata: input.metadata as Record<string, unknown> | undefined,
  }).returning();
  return created;
}

export async function addEvidence(kind: "discrepancy" | "freeze", id: string, userId: string | undefined, file: { buffer: Buffer; mimetype: string; originalname: string }, category = "evidence", actorId?: string) {
  const table = kind === "discrepancy" ? weightDiscrepancies : weightFreezes;
  const row = kind === "discrepancy"
    ? await db.query.weightDiscrepancies.findFirst({ where: userId ? and(eq(weightDiscrepancies.id, id), eq(weightDiscrepancies.userId, userId)) : eq(weightDiscrepancies.id, id) })
    : await db.query.weightFreezes.findFirst({ where: userId ? and(eq(weightFreezes.id, id), eq(weightFreezes.userId, userId)) : eq(weightFreezes.id, id) });
  if (!row) throw new AppError(404, `${kind === "discrepancy" ? "Discrepancy" : "Weight freeze"} not found`);
  const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
  const safeCategory = category.replace(/[^a-zA-Z0-9_-]/g, "_");
  const key = `weight-management/${kind}/${row.userId}/${id}/${safeCategory}-${randomUUID()}-${safe}`;
  await uploadDocument(key, file.buffer, file.mimetype);
  const attachment = { key, category: safeCategory, actorId: actorId ?? userId ?? null, actorRole: userId ? "seller" : "admin", uploadedAt: new Date().toISOString() };
  const [updated] = await db.update(table).set({
    evidenceKeys: sql`${table.evidenceKeys} || ${JSON.stringify([key])}::jsonb`,
    metadata: sql`jsonb_set(coalesce(${table.metadata}, '{}'::jsonb), '{evidenceAttachments}', coalesce(${table.metadata}->'evidenceAttachments', '[]'::jsonb) || ${JSON.stringify([attachment])}::jsonb, true)`,
    updatedAt: new Date(),
  }).where(eq(table.id, id)).returning();
  return updated;
}

export async function saveEvidencePackage(kind: "discrepancy" | "freeze", id: string, actorId: string, sellerId: string | undefined, submissionId: string, details: Record<string, unknown>, files: Express.Multer.File[], assertSellerAccess?: (id: string) => void) {
  if (!uuidPattern.test(id) || !uuidPattern.test(submissionId)) throw new AppError(400, "Invalid evidence submission ID");
  const validated = validateEvidenceDetails(details);
  if (!files.length || files.length > 7) throw new AppError(400, "Upload between one and seven evidence images");
  const categories = new Set<string>();
  for (const file of files) {
    if (!evidenceCategories.includes(file.fieldname as typeof evidenceCategories[number]) || categories.has(file.fieldname)) throw new AppError(400, "Invalid or duplicate evidence image category");
    categories.add(file.fieldname);
    validateEvidenceImage(file);
  }
  const table = kind === "discrepancy" ? weightDiscrepancies : weightFreezes;
  const where = sellerId ? and(eq(table.id, id), eq(table.userId, sellerId)) : eq(table.id, id);
  // Serialize all submissions for a record, including retries. No status, pricing,
  // booking measurements or wallet columns are changed by evidence submission.
  const uploadedKeys: string[] = [];
  const attemptId = randomUUID();
  try { return await db.transaction(async (tx) => {
    const [row] = await tx.select().from(table).where(where).for("update");
    if (!row) throw new AppError(404, "Weight record not found");
    assertSellerAccess?.(row.userId);
    const metadata = objectOf(row.metadata);
    const submissions = Array.isArray(metadata.evidenceSubmissions) ? metadata.evidenceSubmissions as Array<Record<string, unknown>> : [];
    if (submissions.some((s) => s.id === submissionId && s.actorId === actorId)) return row;
    const savedFiles: Array<{ category: string; key: string }> = [];
    for (const file of files) {
      const extension = file.mimetype === "image/jpeg" ? "jpg" : file.mimetype === "image/png" ? "png" : "webp";
      const key = `weight-management/${kind}/${row.userId}/${id}/${actorId}/${submissionId}/${attemptId}/${file.fieldname}.${extension}`;
      uploadedKeys.push(key);
      await uploadDocument(key, file.buffer, file.mimetype);
      savedFiles.push({ category: file.fieldname, key });
    }
    const submission = { id: submissionId, actorId, actorRole: sellerId ? "seller" : "admin", submittedAt: new Date().toISOString(), details: validated, files: savedFiles };
    const [updated] = await tx.update(table).set({
      evidenceKeys: sql`${table.evidenceKeys} || ${JSON.stringify(savedFiles.map((f) => f.key))}::jsonb`,
      metadata: { ...metadata, evidenceSubmissions: [...submissions, submission] }, updatedAt: new Date(),
    }).where(eq(table.id, id)).returning();
    if (kind === "discrepancy") await tx.insert(weightDiscrepancyHistory).values({ discrepancyId: id, actorId, action: "evidence_uploaded", metadata: { submissionId, categories: savedFiles.map((f) => f.category) } });
    return updated;
  }); } catch (error) {
    await Promise.allSettled(uploadedKeys.map((key) => deleteDocument(key)));
    throw error;
  }
}

export async function assertEvidenceAccess(key: string, sellerId?: string, assertSellerAccess?: (id: string) => void) {
  const parts = key.split("/");
  if (parts[0] !== "weight-management" || !["discrepancy", "freeze"].includes(parts[1]) || !uuidPattern.test(parts[2] ?? "") || !uuidPattern.test(parts[3] ?? "")) throw new AppError(400, "Invalid evidence key");
  if (sellerId && parts[2] !== sellerId) throw new AppError(403, "You cannot view another seller's evidence");
  assertSellerAccess?.(parts[2]);
  const table = parts[1] === "discrepancy" ? weightDiscrepancies : weightFreezes;
  const [row] = await db.select({ evidenceKeys: table.evidenceKeys }).from(table).where(and(eq(table.id, parts[3]), eq(table.userId, parts[2])));
  if (!row?.evidenceKeys.includes(key)) throw new AppError(404, "Evidence not found");
}
