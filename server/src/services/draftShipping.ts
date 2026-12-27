import { and, eq, inArray } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, pickupAddresses, users, orderNotDeleted } from "../db/schema.js";
import { fetchAvailableCouriers, type AvailableCourier } from "./courierAvailability.js";
import { fetchB2bAvailableCouriers } from "./b2bRateCalculation.js";
import { createOrder, type CreateOrderInput } from "./orderCreation.js";
import { DRAFT_STATUS } from "./orderDraft.js";
import { AppError } from "../utils/AppError.js";
import logger from "../config/logger.js";
import { normalizeDate, toIstDateString } from "../utils/normalizeDate.js";
import { sellerPriorityCourierIds } from "./courierPriority.js";

const TAG = "[DraftShipping]";

type OrderRow = typeof orders.$inferSelect;

/**
 * Upper bound on one bulk book-and-ship request.
 *
 * Booking is synchronous and sequential — every order is a live courier API
 * call plus a wallet debit — so this is a request-timeout guard, not a product
 * rule. Mirrors BULK_SHIP_MAX on the client.
 */
export const BULK_SHIP_MAX = 100;

/** How many drafts we price concurrently. Each one may hit a provider's serviceability API. */
const RATE_CONCURRENCY = 5;

export class DraftShippingError extends AppError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = "DraftShippingError";
  }
}

// ── Shared row shape ──
//
// Both pricing and booking need the draft's own columns plus the pincode of the
// pickup address it points at, so they select the same thing.

type DraftRow = Pick<
  OrderRow,
  | "id"
  | "orderId"
  | "orderType"
  | "status"
  | "paymentMode"
  | "weight"
  | "dimensions"
  | "declaredValue"
  | "codAmount"
  | "deliveryAddress"
  | "customer"
  | "items"
  | "metadata"
  | "pickupAddressId"
  | "createdAt"
> & { pickupPincode: string | null };

async function loadDrafts(orderIds: string[], userId: string): Promise<Map<string, DraftRow>> {
  const rows = await db
    .select({
      id: orders.id,
      orderId: orders.orderId,
      orderType: orders.orderType,
      status: orders.status,
      paymentMode: orders.paymentMode,
      weight: orders.weight,
      dimensions: orders.dimensions,
      declaredValue: orders.declaredValue,
      codAmount: orders.codAmount,
      deliveryAddress: orders.deliveryAddress,
      customer: orders.customer,
      items: orders.items,
      metadata: orders.metadata,
      pickupAddressId: orders.pickupAddressId,
      createdAt: orders.createdAt,
      pickupPincode: pickupAddresses.pincode,
    })
    .from(orders)
    // Joined on isActive too: a draft pointing at a deactivated warehouse has,
    // for shipping purposes, no pickup at all — so it falls through to the
    // stand-in instead of pricing fine and then failing at booking.
    .leftJoin(
      pickupAddresses,
      and(eq(pickupAddresses.id, orders.pickupAddressId), eq(pickupAddresses.isActive, true)),
    )
    .where(and(inArray(orders.id, orderIds), eq(orders.userId, userId), orderNotDeleted));

  return new Map(rows.map((r) => [r.id, r as DraftRow]));
}

// ── Field access helpers ──

type Address = {
  contactName?: string;
  phone?: string;
  email?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  pincode?: string;
};

const addressOf = (row: DraftRow): Address => (row.deliveryAddress ?? {}) as Address;
const dimsOf = (row: DraftRow) =>
  (row.dimensions ?? {}) as { length?: number | null; breadth?: number | null; height?: number | null };
const metaOf = (row: DraftRow) => (row.metadata ?? {}) as Record<string, unknown>;
const isB2B = (row: DraftRow) => (row.orderType ?? "b2c").toUpperCase() === "B2B";
const num = (v: unknown): number => (v === null || v === undefined || v === "" ? 0 : Number(v));

/** YYYY-MM-DD for today, used when a draft was saved without dates. */
function today(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

// ── Pickup resolution ──

export interface ResolvedPickup {
  id: string;
  pincode: string;
}

/**
 * The seller's chosen stand-in pickup, or null when they didn't send one.
 *
 * Drafts saved from a CSV upload historically carried no pickup address at all,
 * and a draft without one can be neither priced nor booked. Rather than making
 * the seller re-open every such draft, the ship screen offers one of their
 * saved pickups to apply to the rows that are missing it. Anything the seller
 * doesn't own — or that's been deactivated — is treated as "not sent".
 */
async function resolveFallbackPickup(
  pickupAddressId: string | undefined,
  userId: string,
): Promise<ResolvedPickup | null> {
  if (!pickupAddressId) return null;
  const row = await db.query.pickupAddresses.findFirst({
    where: and(
      eq(pickupAddresses.id, pickupAddressId),
      eq(pickupAddresses.userId, userId),
      eq(pickupAddresses.isActive, true),
    ),
    columns: { id: true, pincode: true },
  });
  if (!row || !/^\d{6}$/.test((row.pincode ?? "").trim())) {
    logger.warn(`${TAG} Fallback pickup ${pickupAddressId} is missing, inactive or has no pincode — ignoring`);
    return null;
  }
  return { id: row.id, pincode: (row.pincode ?? "").trim() };
}

/** How the seller wants the chosen pickup applied across the selection. */
export interface PickupOptions {
  pickupAddressId?: string;
  /**
   * true → ship every draft from that address, overriding the ones that carry
   * their own (the "set the warehouse for the whole batch in one click" case).
   * false/absent → only fill in the drafts that have none.
   */
  applyPickupToAll?: boolean;
}

/** The draft's own pickup, or null when it has none / it's been deactivated. */
function ownPickup(row: DraftRow): ResolvedPickup | null {
  const pincode = (row.pickupPincode ?? "").trim();
  return row.pickupAddressId && /^\d{6}$/.test(pincode)
    ? { id: row.pickupAddressId, pincode }
    : null;
}

/** The pickup this draft will actually ship from. */
function pickupFor(
  row: DraftRow,
  fallback: ResolvedPickup | null,
  applyToAll = false,
): ResolvedPickup | null {
  if (applyToAll && fallback) return fallback;
  return ownPickup(row) ?? fallback;
}

/** Where a row's pickup came from — the client uses this to explain the fallback. */
export type PickupSource = "order" | "fallback" | "none";

function pickupSourceOf(
  row: DraftRow,
  fallback: ResolvedPickup | null,
  applyToAll = false,
): PickupSource {
  if (applyToAll && fallback) return "fallback";
  if (ownPickup(row)) return "order";
  return fallback ? "fallback" : "none";
}

/**
 * Why this draft can't be booked as-is, or null when it's good to go.
 *
 * A draft is deliberately allowed to be half-filled (that's the whole point of
 * the CSV → drafts flow), so the incomplete ones must be named row-by-row
 * rather than failing the batch. Every reason here is phrased as something the
 * seller can act on from the Drafts screen.
 */
function draftBlocker(row: DraftRow | undefined, pickup: ResolvedPickup | null): string | null {
  if (!row) return "Order not found";
  if (row.status !== DRAFT_STATUS && row.status !== "draft") {
    return "This order has already been booked";
  }
  const addr = addressOf(row);
  if (!pickup) {
    return "No pickup address on this draft — choose one above, or set it on the draft";
  }
  if (!/^\d{6}$/.test(String(addr.pincode ?? "").trim())) {
    return "Delivery pincode is missing or invalid";
  }
  if (!String(addr.contactName ?? "").trim() || !String(addr.phone ?? "").trim()) {
    return "Buyer name and phone are required";
  }
  if (!String(addr.addressLine1 ?? "").trim() || !String(addr.city ?? "").trim() || !String(addr.state ?? "").trim()) {
    return "Delivery address, city and state are required";
  }
  if (!row.paymentMode) return "Payment type (prepaid / COD) is not set";
  if (isB2B(row)) {
    const packages = metaOf(row).packages;
    if (!Array.isArray(packages) || packages.length === 0) {
      return "B2B package boxes are not set";
    }
  } else if (!(num(row.weight) > 0)) {
    return "Package weight is not set";
  }
  if (!Array.isArray(row.items) || row.items.length === 0) return "This draft has no products";

  return null;
}

function b2bPackagesOf(row: DraftRow): Array<{ weight: number; length: number; breadth: number; height: number }> {
  const packages = metaOf(row).packages;
  if (!Array.isArray(packages)) return [];
  return packages.flatMap((pkg, index) => {
    const p = pkg as { quantity?: unknown; weight?: unknown; length?: unknown; breadth?: unknown; height?: unknown };
    const quantity = Math.max(1, Math.floor(num(p.quantity) || 1));
    const weight = num(p.weight);
    const length = num(p.length);
    const breadth = num(p.breadth);
    const height = num(p.height);
    if (!(weight > 0) || !(length > 0) || !(breadth > 0) || !(height > 0)) return [];
    return Array.from({ length: quantity }, () => ({ weight, length, breadth, height }));
  });
}

function b2bTopDimensions(row: DraftRow) {
  const packages = b2bPackagesOf(row);
  if (packages.length === 0) return { weight: num(row.weight), length: 0, breadth: 0, height: 0 };
  return {
    weight: Math.ceil(packages.reduce((sum, p) => sum + p.weight, 0) * 1000),
    length: Math.max(...packages.map((p) => p.length)),
    breadth: Math.max(...packages.map((p) => p.breadth)),
    height: Math.max(...packages.map((p) => p.height)),
  };
}

async function fetchDraftCouriers(params: Parameters<typeof fetchAvailableCouriers>[0], row: DraftRow): Promise<AvailableCourier[]> {
  if (!isB2B(row)) return fetchAvailableCouriers(params);

  const b2bCouriers = await fetchB2bAvailableCouriers({
    origin: params.origin,
    destination: params.destination,
    packages: b2bPackagesOf(row),
    paymentType: params.paymentType,
    orderAmount: params.orderAmount ?? 0,
    plan: params.plan,
  });

  return b2bCouriers.map((c) => ({
    courierId: c.courierId,
    requiresInvoicePdf: c.requiresInvoicePdf,
    name: c.name,
    serviceProviderId: c.serviceProviderId,
    serviceProvider: c.serviceProvider,
    serviceProviderDisplayName: c.serviceProviderDisplayName,
    brandName: c.brandName,
    logo: c.logo,
    mode: "surface",
    zone: {
      code: `${c.zone.originCode}->${c.zone.destinationCode}`,
      name: `${c.zone.originName} -> ${c.zone.destinationName}`,
    },
    chargeableWeight: Math.ceil(c.billableWeight * 1000),
    minWeight: 1000,
    rate: {
      forward: c.rate.baseFreight,
      rto: c.rate.rtoRate,
      codCharges: c.rate.overheads.find((o) => o.code === "COD")?.amount ?? 0,
      otherCharges: c.rate.overheads
        .filter((o) => o.code !== "COD")
        .reduce((sum, o) => sum + o.amount, 0),
      freightCharge: c.rate.baseFreight,
      totalCharge: c.rate.total,
    },
    tag: c.tag,
  }));
}

// ── Pricing ──

export interface DraftRateResult {
  /** `orders.id` of the draft. */
  orderId: string;
  couriers: AvailableCourier[];
  error?: string;
  /** Whether this row shipped from its own pickup address or the chosen stand-in. */
  pickupSource: PickupSource;
}

/** A fresh quote plus the fixed courier chosen from the seller's saved order. */
export interface DraftPrioritySelectionResult extends DraftRateResult {
  selectedCourierId?: string;
  priority?: number;
  priorityError?: string;
}

/** Run `fn` over items with a bounded number in flight, preserving input order. */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Serviceable couriers + prices for each of the given drafts.
 *
 * The caller sends order ids only: origin, destination, weight, dimensions and
 * declared value are all read from the order row, so a stale or half-loaded
 * browser state can never poison the pricing. Drafts that can't be priced come
 * back with a per-row `error` — the batch itself never fails over one bad row.
 *
 * Identical routes are priced once and shared (a CSV upload is usually one
 * pickup hub and a handful of destination pincodes), which keeps the provider
 * serviceability calls down to the number of distinct routes.
 */
export async function rateDrafts(
  orderIds: string[],
  userId: string,
  { pickupAddressId, applyPickupToAll = false }: PickupOptions = {},
): Promise<DraftRateResult[]> {
  if (orderIds.length === 0) return [];
  if (orderIds.length > BULK_SHIP_MAX) {
    throw new DraftShippingError(400, `Price at most ${BULK_SHIP_MAX} drafts at a time`);
  }

  const start = Date.now();
  const [seller, byId, fallbackPickup] = await Promise.all([
    db.query.users.findFirst({ where: eq(users.id, userId), columns: { plan: true } }),
    loadDrafts(orderIds, userId),
    resolveFallbackPickup(pickupAddressId, userId),
  ]);
  const plan = seller?.plan ?? "basic";

  // Split into "can be priced" and "can't, and here's why".
  const results = new Map<string, DraftRateResult>();
  const priceable: Array<{
    orderId: string;
    key: string;
    pickupSource: PickupSource;
    params: Parameters<typeof fetchAvailableCouriers>[0];
  }> = [];

  for (const id of orderIds) {
    const row = byId.get(id);
    const pickup = row ? pickupFor(row, fallbackPickup, applyPickupToAll) : null;
    const source = row ? pickupSourceOf(row, fallbackPickup, applyPickupToAll) : "none";
    const blocker = draftBlocker(row, pickup);
    if (blocker || !row || !pickup) {
      results.set(id, {
        orderId: id,
        couriers: [],
        error: blocker ?? "Order not found",
        pickupSource: source,
      });
      continue;
    }

    const dims = dimsOf(row);
    const savedPackages = b2bPackagesOf(row);
    const b2bTop = savedPackages.length > 1 || isB2B(row) ? b2bTopDimensions(row) : null;
    const params = {
      origin: pickup.pincode,
      destination: String(addressOf(row).pincode ?? "").trim(),
      weight: b2bTop ? b2bTop.weight : num(row.weight),
      length: b2bTop ? b2bTop.length : dims.length ? Number(dims.length) : undefined,
      breadth: b2bTop ? b2bTop.breadth : dims.breadth ? Number(dims.breadth) : undefined,
      height: b2bTop ? b2bTop.height : dims.height ? Number(dims.height) : undefined,
      paymentType: (row.paymentMode as "prepaid" | "cod") ?? "prepaid",
      orderAmount: num(row.declaredValue),
      codAmount: num(row.codAmount),
      orderType: isB2B(row) ? "B2B" as const : "B2C" as const,
      packages: !isB2B(row) && savedPackages.length > 1 ? savedPackages : undefined,
      plan,
    };
    priceable.push({
      orderId: id,
      key: JSON.stringify({
        ...params,
        packages: savedPackages,
      }),
      pickupSource: source,
      params,
    });
  }

  // One lookup per distinct route; every draft on that route reads the same answer.
  const distinct = [...new Map(priceable.map((p) => [p.key, p])).values()];
  logger.info(
    `${TAG} Pricing ${priceable.length} draft(s) over ${distinct.length} distinct route(s) — userId=${userId}`,
  );

  const priced = await mapWithConcurrency(distinct, RATE_CONCURRENCY, async (entry) => {
    try {
      const row = byId.get(entry.orderId);
      if (!row) return { key: entry.key, couriers: [] as AvailableCourier[], error: "Order not found" };
      return { key: entry.key, couriers: await fetchDraftCouriers(entry.params, row) };
    } catch (err) {
      const message = err instanceof AppError ? err.message : (err as Error).message || "Could not fetch rates";
      logger.warn(
        `${TAG} Pricing failed for ${entry.params.origin} → ${entry.params.destination} — ${message}`,
      );
      return { key: entry.key, couriers: [] as AvailableCourier[], error: message };
    }
  });
  const byKey = new Map(priced.map((p) => [p.key, p]));

  for (const p of priceable) {
    const quote = byKey.get(p.key);
    const error = quote?.error ?? (quote && quote.couriers.length === 0 ? "No courier is serviceable on this route" : undefined);
    results.set(p.orderId, {
      orderId: p.orderId,
      couriers: quote?.couriers ?? [],
      pickupSource: p.pickupSource,
      ...(error && { error }),
    });
  }

  const ok = [...results.values()].filter((r) => r.couriers.length > 0).length;
  logger.info(`${TAG} Priced ${ok}/${orderIds.length} draft(s) in ${Date.now() - start}ms`);

  return orderIds.map(
    (id) =>
      results.get(id) ?? { orderId: id, couriers: [], error: "Order not found", pickupSource: "none" as const },
  );
}

/**
 * Re-price selected drafts, then choose the first currently serviceable
 * courier in the seller's stored order. This is a pre-booking selection only:
 * booking receives the resulting explicit courier ID and never changes it.
 */
export async function selectPriorityDraftCouriers(
  orderIds: string[],
  userId: string,
  pickup: PickupOptions = {},
): Promise<DraftPrioritySelectionResult[]> {
  const [rates, priorityIds] = await Promise.all([
    rateDrafts(orderIds, userId, pickup),
    sellerPriorityCourierIds(userId),
  ]);

  if (priorityIds.length === 0) {
    return rates.map((rate) => ({
      ...rate,
      priorityError: rate.couriers.length > 0
        ? "Set your courier priority in Settings before using this option"
        : undefined,
    }));
  }

  return rates.map((rate) => {
    const priority = priorityIds.findIndex((courierId) =>
      rate.couriers.some((courier) => courier.courierId === courierId),
    );
    return priority < 0
      ? {
          ...rate,
          priorityError: rate.couriers.length > 0
            ? "None of your prioritised couriers are serviceable for this order"
            : undefined,
        }
      : { ...rate, selectedCourierId: priorityIds[priority], priority: priority + 1 };
  });
}

// ── Booking ──

export interface ShipDraftItem {
  /** `orders.id` of the draft to book. */
  orderId: string;
  courierId: string;
  chargeableWeight?: number;
  rate: CreateOrderInput["rate"];
}

export interface ShipDraftResult {
  orderId: string;
  /** The seller's own order number, once we've resolved the row. */
  reference?: string;
  success: boolean;
  order?: OrderRow;
  error?: string;
}

export interface ShipDraftsResult {
  total: number;
  successCount: number;
  failedCount: number;
  results: ShipDraftResult[];
}

/** Build the full booking input for a draft from its stored row + the chosen courier. */
function toCreateInput(
  row: DraftRow,
  item: ShipDraftItem,
  userId: string,
  pickup: ResolvedPickup,
): CreateOrderInput {
  const addr = addressOf(row);
  const dims = dimsOf(row);
  const meta = metaOf(row);
  const b2bTop = b2bTopDimensions(row);
  // IST, not a UTC slice — see toIstDateString: a UTC read backdates every
  // draft created between midnight and 05:30 IST by a day.
  const fallbackDate = toIstDateString(row.createdAt) ?? "";

  return {
    userId,
    draftId: row.id,
    orderId: row.orderId,
    // Normalized, not trusted: `metadata.orderDate` is an untyped JSON string
    // and this path skips the request validator, so a draft stored with an ISO
    // timestamp (store imports before the date-only fix) would otherwise hand
    // that timestamp straight to the courier as `order_date`.
    orderDate: normalizeDate(meta.orderDate) ?? fallbackDate,
    orderType: isB2B(row) ? "B2B" : "B2C",
    paymentType: (row.paymentMode as "prepaid" | "cod") ?? "prepaid",

    buyerName: String(addr.contactName ?? ""),
    buyerPhone: String(addr.phone ?? ""),
    buyerEmail: addr.email || undefined,
    address: String(addr.addressLine1 ?? ""),
    address2: addr.addressLine2 || undefined,
    city: String(addr.city ?? ""),
    state: String(addr.state ?? ""),
    pincode: String(addr.pincode ?? ""),

    weight: b2bPackagesOf(row).length > 1 || isB2B(row) ? b2bTop.weight : num(row.weight),
    length: b2bPackagesOf(row).length > 1 || isB2B(row) ? b2bTop.length : num(dims.length),
    breadth: b2bPackagesOf(row).length > 1 || isB2B(row) ? b2bTop.breadth : num(dims.breadth),
    height: b2bPackagesOf(row).length > 1 || isB2B(row) ? b2bTop.height : num(dims.height),
    // Recomputed server-side inside createOrder — the quoted figure is only a hint.
    chargeableWeight: item.chargeableWeight ?? num(row.weight),

    products: (row.items ?? []) as CreateOrderInput["products"],
    orderAmount: num(row.declaredValue),
    codAmount: num(row.codAmount),
    discount: num(meta.discount),

    courierId: item.courierId,
    pickupAddressId: pickup.id,
    preferredPickupDate: (meta.preferredPickupDate as string) || today(),
    preferredPickupTime: (meta.preferredPickupTime as string) || "10:00-18:00",

    rate: item.rate,

    ...(Array.isArray(meta.packages) && meta.packages.length > 0 ? { packages: meta.packages as CreateOrderInput["packages"] } : {}),
    ...(Array.isArray(meta.invoices) && meta.invoices.length > 0 ? { invoices: meta.invoices as CreateOrderInput["invoices"] } : {}),
    ...(isB2B(row) && {
      companyName: typeof meta.companyName === "string" ? meta.companyName : undefined,
      companyGst: typeof meta.companyGst === "string" ? meta.companyGst : undefined,
      chargesBreakdown: {
        baseFreight: item.rate.freightCharge,
        overheads: [],
        total: item.rate.totalCharge,
      },
    }),
  };
}

/**
 * Book a selection of drafts, each with the courier the seller picked for it.
 *
 * Every row goes through the same `createOrder` a single "Ship" click uses, so
 * the draft-promotion, wallet debit and duplicate-order-number guards hold
 * exactly as they do for one order. Sequential on purpose — concurrent wallet
 * debits would race — and the batch never aborts: an order the courier refuses
 * is reported in `results` while the rest still book, and its draft stays a
 * draft (createOrder only promotes the row once the AWB exists).
 */
export async function shipDrafts(
  items: ShipDraftItem[],
  userId: string,
  { pickupAddressId, applyPickupToAll = false }: PickupOptions = {},
): Promise<ShipDraftsResult> {
  if (items.length > BULK_SHIP_MAX) {
    throw new DraftShippingError(400, `Ship at most ${BULK_SHIP_MAX} orders at a time`);
  }

  const start = Date.now();
  const [byId, fallbackPickup] = await Promise.all([
    loadDrafts(items.map((i) => i.orderId), userId),
    resolveFallbackPickup(pickupAddressId, userId),
  ]);
  const results: ShipDraftResult[] = [];

  logger.info(
    `${TAG} Bulk ship — userId=${userId}, orders=${items.length}${
      fallbackPickup ? `, pickup ${fallbackPickup.id}${applyPickupToAll ? " for all" : " for those missing one"}` : ""
    }`,
  );

  for (const item of items) {
    const row = byId.get(item.orderId);
    const pickup = row ? pickupFor(row, fallbackPickup, applyPickupToAll) : null;
    const blocker = draftBlocker(row, pickup);
    if (blocker || !row || !pickup) {
      results.push({ orderId: item.orderId, reference: row?.orderId, success: false, error: blocker ?? "Order not found" });
      continue;
    }

    try {
      const order = await createOrder(toCreateInput(row, item, userId, pickup));
      results.push({ orderId: item.orderId, reference: row.orderId, success: true, order });
    } catch (err) {
      const message = err instanceof AppError ? err.message : (err as Error).message || "Booking failed";
      logger.warn(`${TAG} ${row.orderId} failed — ${message}`);
      results.push({ orderId: item.orderId, reference: row.orderId, success: false, error: message });
    }
  }

  const successCount = results.filter((r) => r.success).length;
  logger.info(
    `${TAG} Bulk ship complete — ${successCount}/${items.length} booked in ${Date.now() - start}ms`,
  );

  return {
    total: items.length,
    successCount,
    failedCount: items.length - successCount,
    results,
  };
}
