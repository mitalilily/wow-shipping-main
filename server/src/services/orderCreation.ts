import { and, eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, couriers, pickupAddresses, users, orderNotDeleted, storeOrders } from "../db/schema.js";
import {
  createProvider,
  resolveAccountForCourier,
  type OrderCreationParams,
  type ProviderAccount,
} from "./providers/index.js";
import { createWalletTransaction } from "./wallet.js";
import { dispatchWebhookEvent } from "./webhook.js";
import { notifyAsync, notifyAdmins } from "./notificationService.js";
import { getOrderLabel } from "./documents/index.js";
import { courierRequiresInvoicePdf } from "./courier.js";
import logger from "../config/logger.js";
import { AppError } from "../utils/AppError.js";
import { courierRejectionMessage } from "../utils/sellerFacing.js";
import { nextSystemOrderId } from "./identifiers.js";
import { notifyStoreOfShipmentAsync } from "./stores/tracking.js";
import { shopifyOrderMismatch } from "./stores/orderReconciliation.js";
import {
  adapterFor,
  getIntegrationById,
  importNormalizedOrder,
} from "./stores/index.js";
import { providerDiscountForOrder } from "../utils/bookingAmounts.js";
import { requireLiveCourierBooking } from "./liveBookingGate.js";
import { debitWalletOrCredit } from "./creditBilling.js";
import {
  claimBookingAttempt,
  markBookingFailed,
  markBookingProviderAccepted,
  markBookingSucceeded,
  markBookingUnknown,
  prepareShiprocketBooking,
  checkpointShiprocket,
  confirmShiprocketRecovery,
  markShiprocketPending,
  claimProviderFundingProbe,
  pauseProviderFunding,
  clearProviderFunding,
} from "./bookingProtection.js";
import { shiprocketBookingFingerprint, shiprocketImmutableFingerprint } from "./providers/shiprocketBooking.js";
import { shiprocketPaymentAmounts, shiprocketPaymentSnapshot } from "./providers/shiprocketPayments.js";
import { capturePricingAuditSnapshot } from "./pricingAudit.js";
import { reconcileShiprocketProviderCost } from "./providerCostReconciliation.js";
import { validateBookingInput, validateShiprocketAddress } from "./bookingValidation.js";
import { authoritativeBookingRate, bookingRateScope } from "./bookingRate.js";
import { reserveBookingFunds, cleanupBookingFunds } from "./bookingFunds.js";

const TAG = "[OrderCreation]";

function providerScheduledPickupAt(rawResponse: unknown): string | null {
  const seen = new Set<object>();
  const visit = (value: unknown): string | null => {
    if (!value || typeof value !== "object" || seen.has(value as object)) return null;
    seen.add(value as object);
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (key === "pickup_scheduled_date" && child) return String(child);
      const nested = visit(child);
      if (nested) return nested;
    }
    return null;
  };
  return visit(rawResponse);
}

type OrderRow = typeof orders.$inferSelect;

export class OrderCreationError extends AppError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = "OrderCreationError";
  }
}

/**
 * Some courier accounts are registered to a single pickup hub and will only
 * accept shipments originating from one fixed pincode. Admins capture that as a
 * `defaultPincode` credential on the service-provider account. When present,
 * the order's pickup pincode must match it exactly. Returns the trimmed pincode
 * or null when no hub restriction is configured.
 *
 * Mirrors the b2c/b2b block-selection logic in BaseProvider.getCredentials so
 * the value validated here is the same block the provider will actually use.
 */
function getConfiguredHubPincode(
  account: ProviderAccount,
  orderType: "B2B" | "B2C",
): string | null {
  const creds = account.credentials;
  if (!creds) return null;

  const b2b = creds.b2b;
  const useB2c =
    orderType === "B2C" ||
    b2b?.sameAsB2c === true ||
    !b2b?.values ||
    Object.keys(b2b.values).length === 0;
  const values = useB2c ? creds.b2c?.values : b2b?.values;

  const raw = values?.defaultPincode;
  return raw && raw.trim() ? raw.trim() : null;
}

export interface CreateOrderInput {
  userId: string;
  /**
   * When set, this is a "ship a saved draft" flow: instead of inserting a new
   * order row, the existing draft (status `ready_to_ship`) with this id is
   * updated in place to a booked order. Ownership + draft-status are verified.
   */
  draftId?: string;
  orderId: string;
  orderDate: string;
  orderType: "B2B" | "B2C";
  paymentType: "prepaid" | "cod";

  // Delivery
  buyerName: string;
  buyerPhone: string;
  buyerEmail?: string;
  address: string;
  address2?: string;
  city: string;
  state: string;
  pincode: string;

  // Package (used for B2C single-package; for B2B these hold aggregate/primary values)
  weight: number; // grams
  length: number; // cm
  breadth: number; // cm
  height: number; // cm
  chargeableWeight: number; // grams (client-provided, will be recalculated)

  // Products & value
  products: Array<{
    name: string;
    sku?: string;
    size?: string;
    color?: string;
    variantTitle?: string;
    variantId?: string;
    productId?: string;
    variantOptions?: string[];
    properties?: Array<{ name: string; value: string }>;
    unitPrice: number;
    quantity: number;
    hsn?: string;
    taxRate?: number;
  }>;
  orderAmount: number;
  codAmount: number;
  discount?: number;

  // Selected courier
  courierId: string;

  // Pickup
  pickupAddressId: string;
  preferredPickupDate: string;
  preferredPickupTime: string;

  // Rate snapshot from courier selection step
  rate: {
    forward: number;
    rto: number;
    codCharges: number;
    otherCharges: number;
    freightCharge: number;
    totalCharge: number;
    zone: string;
  };

  // ── B2B-specific fields (optional, only for orderType === "B2B") ──
  companyName?: string;
  companyGst?: string;

  /** Multi-box packages for B2B */
  packages?: Array<{
    boxId: string;
    quantity?: number; // identical-box count, defaults to 1
    weight: number; // kg per box
    length: number; // cm
    breadth: number; // cm
    height: number; // cm
  }>;

  /** Invoice details for B2B */
  invoices?: Array<{
    invoiceNumber: string;
    invoiceDate: string;
    invoiceValue: number;
    ebn?: string;
    ebnExpiry?: string; // YYYY-MM-DD
    fileUrl?: string;
  }>;

  /** Detailed B2B charges breakdown */
  chargesBreakdown?: {
    baseFreight: number;
    overheads: Array<{
      code: string;
      name: string;
      type: string;
      amount: number;
    }>;
    total: number;
  };
}

// ── Helpers ──

function calculateChargeableWeight(
  weightG: number,
  length: number,
  breadth: number,
  height: number,
): number {
  const volumetricG = (length * breadth * height) / 5; // dimensions in cm → grams
  return Math.ceil(Math.max(weightG, volumetricG));
}

/** B2B chargeable weight: sum of per-box max(dead, volumetric) in kg × box quantity, then convert to grams */
function calculateB2bChargeableWeight(
  packages: Array<{ quantity?: number; weight: number; length: number; breadth: number; height: number }>,
  volumetricDivisor = 5000,
): number {
  let totalKg = 0;
  for (const pkg of packages) {
    const qty = Math.max(1, Math.floor(pkg.quantity ?? 1));
    const volumetricKg = (pkg.length * pkg.breadth * pkg.height) / volumetricDivisor;
    totalKg += Math.max(pkg.weight, volumetricKg) * qty;
  }
  return Math.ceil(totalKg * 1000); // return in grams for consistency with Order model
}

/**
 * Refresh the exact Shopify order behind a draft when booking detects a real
 * mismatch. This is deliberately limited to an owned, still-unbooked draft;
 * it repairs the draft through the normal importer and never rewrites a live
 * shipment or books a courier as part of the refresh.
 */
async function refreshShopifyDraft(draftId: string, userId: string) {
  const link = await db.query.storeOrders.findFirst({
    where: eq(storeOrders.orderId, draftId),
    columns: { integrationId: true, externalOrderId: true, platform: true },
  });
  if (!link || link.platform !== "shopify") return null;

  const integration = await getIntegrationById(link.integrationId);
  if (!integration || integration.userId !== userId || integration.platform !== "shopify") return null;

  const normalized = await adapterFor(integration).getOrder(link.externalOrderId);
  if (!normalized) return null;
  await importNormalizedOrder(integration, normalized);

  return db.query.orders.findFirst({
    where: and(eq(orders.id, draftId), eq(orders.userId, userId), orderNotDeleted),
    columns: { id: true, status: true, metadata: true, items: true, declaredValue: true, codAmount: true },
  });
}

// ── Main ──

export async function createOrder(input: CreateOrderInput): Promise<OrderRow> {
  requireLiveCourierBooking();
  validateBookingInput(input);
  if (input.invoices?.some((invoice) => invoice.fileUrl &&
    (!invoice.fileUrl.startsWith(`order-invoices/${input.userId}/`) || !/\/[0-9a-f-]{36}\.(pdf|png|jpg)$/i.test(invoice.fileUrl)))) {
    throw new OrderCreationError(400, "Invoice file does not belong to this seller");
  }
  const start = Date.now();
  logger.info(`${TAG} Starting order creation — ${input.orderId} (courier: ${input.courierId})`);

  // ── 1. Validate courier exists and is enabled ──
  const courier = await db.query.couriers.findFirst({ where: eq(couriers.id, input.courierId) });
  if (!courier) {
    throw new OrderCreationError(400, `Courier ${input.courierId} not found`);
  }
  if (!courier.isEnabled) {
    throw new OrderCreationError(400, `Courier ${courier.name} is currently disabled`);
  }
  if (!courier.businessType?.includes(input.orderType.toLowerCase())) throw new OrderCreationError(400, "Courier is not enabled for this shipment type");
  if (input.orderType === "B2B" && courierRequiresInvoicePdf(courier) &&
      input.invoices?.some((invoice) => !/^order-invoices\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.pdf$/i.test(invoice.fileUrl || "")))
    throw new OrderCreationError(400, "This courier requires a PDF for every B2B invoice. Open the draft and upload each invoice before booking.");

  // ── 2. Duplicate order ID check (per-seller uniqueness) ──
  // When shipping a draft, the draft row itself carries this orderId — it must
  // be excluded from the duplicate check (we're updating it, not colliding).
  const existingOrder = await db.query.orders.findFirst({
    // Deleted drafts release their order number, so they can't collide here.
    where: and(eq(orders.orderId, input.orderId), eq(orders.userId, input.userId), orderNotDeleted),
    columns: { id: true },
  });
  if (existingOrder && existingOrder.id !== input.draftId) {
    // Scoped to this seller only — another seller using the same number is not
    // a conflict, and since the courier is booked under our own system id (see
    // below) it is not a conflict there either.
    throw new OrderCreationError(
      400,
      `You already have an order numbered "${input.orderId}". Cancelled orders keep their number, ` +
        `so use a different one for this shipment.`,
    );
  }

  // ── 2b. When shipping a draft, verify it exists, is owned by this user, and
  //        is still an un-booked draft (guards against double-booking). ──
  // Provenance the draft already carries. Promotion overwrites `metadata`
  // wholesale, so anything the booking payload does not resend has to be
  // carried across explicitly — `source` above all, since it is what the
  // orders list and the order detail page render the Channel badge from.
  let draftMetadata: Record<string, unknown> = {};
  if (input.draftId) {
    let draft = await db.query.orders.findFirst({
      where: and(eq(orders.id, input.draftId), eq(orders.userId, input.userId), orderNotDeleted),
      columns: { id: true, status: true, metadata: true, items: true, declaredValue: true, codAmount: true },
    });
    if (!draft) {
      throw new OrderCreationError(404, "Draft order not found");
    }
    if (draft.status !== "ready_to_ship" && draft.status !== "draft") {
      throw new OrderCreationError(400, "This order has already been booked");
    }
    let storeLink = await db.query.storeOrders.findFirst({
      where: eq(storeOrders.orderId, input.draftId),
      columns: { integrationId: true, externalOrderId: true, platform: true, normalized: true },
    });
    if (storeLink?.platform === "shopify") {
      let mismatch = shopifyOrderMismatch(storeLink.normalized, draft.items, draft.declaredValue);
      if (mismatch) {
        // The UI may have submitted a stale draft after a resync. Refresh the
        // exact external order here and validate the newly persisted draft.
        const refreshed = await refreshShopifyDraft(input.draftId, input.userId).catch((err) => {
          logger.warn(`${TAG} Shopify draft refresh failed for ${input.draftId} - ${(err as Error).message}`);
          return null;
        });
        if (refreshed) {
          draft = refreshed;
          storeLink = await db.query.storeOrders.findFirst({
            where: eq(storeOrders.orderId, input.draftId),
            columns: { integrationId: true, externalOrderId: true, platform: true, normalized: true },
          });
          mismatch = storeLink
            ? shopifyOrderMismatch(storeLink.normalized, draft.items, draft.declaredValue)
            : mismatch;
          if (!mismatch) {
            input.products = (draft.items ?? []) as typeof input.products;
            input.orderAmount = Number(draft.declaredValue ?? input.orderAmount);
            input.codAmount = Number(draft.codAmount ?? input.codAmount);
            logger.info(`${TAG} Reconciled Shopify draft ${input.draftId} from the linked store order before booking`);
          }
        }
      }
      if (mismatch) {
        throw new OrderCreationError(400, `${mismatch}. Re-sync this Shopify order before booking.`);
      }
    }
    draftMetadata = (draft.metadata as Record<string, unknown> | null) ?? {};
  }
  validateBookingInput(input);

  // ── 3. Fetch pickup address ──
  const pickupAddr = await db.query.pickupAddresses.findFirst({
    where: and(
      eq(pickupAddresses.id, input.pickupAddressId),
      eq(pickupAddresses.userId, input.userId),
      eq(pickupAddresses.isActive, true),
    ),
  });

  if (!pickupAddr) {
    throw new OrderCreationError(400, "Pickup address not found or inactive");
  }
  input.rate = await authoritativeBookingRate(input, pickupAddr.pincode ?? "");

  // ── 4. Server-side chargeable weight calculation ──
  // Serviceability is already verified upstream by the rate-card / courier-availability
  // step (see courierAvailability.ts) — the user can only reach this point with a
  // courier the rate-card flow declared serviceable, so re-checking here just adds
  // latency and unnecessary external API calls (including to unrelated providers).

  const chargeableWeight =
    input.packages && input.packages.length > 0
      ? calculateB2bChargeableWeight(input.packages)
      : calculateChargeableWeight(input.weight, input.length, input.breadth, input.height);
  logger.info(`${TAG} Chargeable weight: ${chargeableWeight}g (actual: ${input.weight}g, client sent: ${input.chargeableWeight}g)`);

  // ── 6. Build RTO address ──
  const rtoAddrJson = (pickupAddr.rtoAddress ?? null) as
    | {
        contactName?: string;
        phone?: string;
        addressLine1?: string;
        addressLine2?: string;
        city?: string;
        state?: string;
        country?: string;
        pincode?: string;
      }
    | null;
  const rtoAddr = pickupAddr.isSameAsRto
    ? {
        contactName: pickupAddr.contactName ?? "",
        phone: pickupAddr.phone ?? "",
        addressLine1: pickupAddr.addressLine1 ?? "",
        addressLine2: pickupAddr.addressLine2 ?? undefined,
        city: pickupAddr.city ?? "",
        state: pickupAddr.state ?? "",
        country: pickupAddr.country ?? "India",
        pincode: pickupAddr.pincode ?? "",
      }
    : rtoAddrJson
      ? {
          contactName: rtoAddrJson.contactName ?? "",
          phone: rtoAddrJson.phone ?? "",
          addressLine1: rtoAddrJson.addressLine1 ?? "",
          addressLine2: rtoAddrJson.addressLine2,
          city: rtoAddrJson.city ?? "",
          state: rtoAddrJson.state ?? "",
          country: rtoAddrJson.country ?? "India",
          pincode: rtoAddrJson.pincode ?? "",
        }
      : undefined;

  // ── 6b. Allocate our own shipment number ──────────────────────────────
  // This — not the seller's order number — is what the courier is told, and it
  // is allocated before the API call so the number we book under is the number
  // we store. Aggregator accounts are shared by every seller on the platform
  // and reject an order number they have seen before, so booking under
  // `input.orderId` failed whenever two sellers happened to pick the same one,
  // or the same seller re-used one from a cancelled order. Sellers still track
  // by their own number: it is stored, listed, searched and printed unchanged.
  let systemOrderId = "";

  // ── 7. Build provider params ──
  const providerParams: OrderCreationParams = {
    orderId: systemOrderId,
    /** The seller's own reference, for providers that can carry one. */
    sellerOrderId: input.orderId,
    orderType: input.orderType,
    paymentType: input.paymentType,
    orderDate: input.orderDate,
    pickup: {
      id: pickupAddr.id,
      // Aggregators (Shiprocket) book against the registered pickup nickname.
      nickname: pickupAddr.nickname ?? "",
      contactName: pickupAddr.contactName ?? "",
      phone: pickupAddr.phone ?? "",
      email: pickupAddr.email ?? undefined,
      addressLine1: pickupAddr.addressLine1 ?? "",
      addressLine2: pickupAddr.addressLine2 ?? undefined,
      city: pickupAddr.city ?? "",
      state: pickupAddr.state ?? "",
      country: pickupAddr.country ?? "India",
      pincode: pickupAddr.pincode ?? "",
    },
    delivery: {
      name: input.buyerName,
      phone: input.buyerPhone,
      email: input.buyerEmail,
      addressLine1: input.address,
      addressLine2: input.address2,
      city: input.city,
      state: input.state,
      country: "India",
      pincode: input.pincode,
    },
    weight: input.weight,
    length: input.length,
    breadth: input.breadth,
    height: input.height,
    products: input.products,
    orderAmount: input.orderAmount,
    codAmount: input.codAmount,
    // Deliberately 0, never `input.rate.freightCharge`.
    //
    // `shippingCharges` is what the *buyer* paid for delivery on the seller's
    // storefront — couriers add it to the sub-total to work out the invoice
    // value and, for COD, the amount to collect at the door. Our freight charge
    // is the seller's cost of shipping with us: it is debited from their wallet
    // and has nothing to do with the consignment's value. Passing it made every
    // shipment go out at order value + freight, so COD buyers were quoted more
    // than they owed.
    shippingCharges: 0,
    codCharges: input.rate.codCharges,
    // Store totals are already net of their storefront discount. Passing that
    // discount again would make couriers collect less than the panel amount.
    discount: providerDiscountForOrder(draftMetadata, input.discount),
    rtoAddress: rtoAddr,
    metaData: { ...(courier.metaData as Record<string, unknown> | null ?? {}), courierName: courier.name },
    preferredPickupDate: input.preferredPickupDate,
    preferredPickupTime: input.preferredPickupTime,

    ...(input.packages?.length ? { packages: input.packages } : {}),
    ...(input.invoices?.length ? { invoices: input.invoices?.map((inv) => ({
      invoiceNumber: inv.invoiceNumber,
      invoiceDate: inv.invoiceDate,
      invoiceValue: inv.invoiceValue,
      ebn: inv.ebn,
      ebnExpiry: inv.ebnExpiry,
    })) } : {}),
    // Business freight identity
    ...(input.orderType === "B2B" && {
      companyName: input.companyName,
      companyGst: input.companyGst,
    }),
  };

  // ── 8. Pre-flight wallet balance check ──
  // Done BEFORE the provider API call so we don't book an AWB at the courier
  // for an order we then can't debit. The atomic debit in step 9 is still the
  // source of truth (and protects against TOCTOU races from concurrent orders),
  // but this fast-path stops the common "insufficient balance" case from
  // creating orphaned shipments at the courier.
  // reserveBookingFunds below is the authoritative locked preflight. A second,
  // unlocked balance check here could reject an already-reserved pending AWB
  // after an administrator records debt, leaving that shipment unreconciled.

  // ── 9. Resolve the account this courier ships through, then call its API ──
  const account = await resolveAccountForCourier(courier);
  if (!account) {
    throw new OrderCreationError(
      400,
      `Courier ${courier.name} is not bound to any active service-provider account`,
    );
  }
  if ((courier.metaData as Record<string, unknown> | null)?.serviceProviderId !== account.id || courier.serviceProvider !== account.slug) {
    throw new OrderCreationError(400, "Courier account binding is missing or inactive; refresh courier selection or contact support");
  }
  if (account.slug === "shiprocket" && input.orderType === "B2B") throw new OrderCreationError(400, "This courier account does not have a configured B2B booking integration");

  // ── Hub-pincode guard ──────────────────────────────────────────────────
  // If this account is locked to a single pickup hub (default_pincode), the
  // pickup address must originate from that exact pincode.
  const hubPincode = getConfiguredHubPincode(account, input.orderType);
  if (hubPincode && (pickupAddr.pincode ?? "").trim() !== hubPincode) {
    throw new OrderCreationError(
      400,
      `Pickup pincode ${pickupAddr.pincode || "(none)"} is not serviced by ${courier.name}'s hub. ` +
        `This courier picks up only from pincode ${hubPincode}. ` +
        `Please select a pickup address in ${hubPincode}, or choose a different courier.`,
    );
  }

  // For B2B orders, prefer the *_b2b variant class if one is registered for
  // this slug (e.g. Delhivery has a separate LTL API). Otherwise the same
  // class handles both flows.
  const provider = createProvider(account, input.orderType);
  if (!provider) {
    throw new OrderCreationError(
      400,
      `No integration class registered for provider slug "${account.slug}"`,
    );
  }
  // Serialize every booking path without changing the seller-visible order status.
  if (account.slug === "shiprocket") {
    validateShiprocketAddress(input);
    try { shiprocketPaymentAmounts(providerParams); }
    catch (error) { throw new OrderCreationError(400, (error as Error).message); }
  }
  const bookingClaim = await claimBookingAttempt({
    userId: input.userId,
    draftId: input.draftId,
    sellerOrderId: input.orderId,
    resumable: account.slug === "shiprocket",
  });
  if (bookingClaim.kind === "blocked") {
    throw new OrderCreationError(409, bookingClaim.message);
  }
  if (bookingClaim.kind === "existing") {
    const existing = await db.query.orders.findFirst({ where: eq(orders.id, bookingClaim.orderId) });
    if (existing) return existing;
    throw new OrderCreationError(409, "This order was already accepted by the courier and is being reconciled.");
  }
  const bookingAttemptId = bookingClaim.attemptId;
  let providerCallStarted = false;
  try {
  systemOrderId = await nextSystemOrderId();
  if (account.slug === "shiprocket") {
    const fingerprint = shiprocketBookingFingerprint(providerParams);
    const saved = await prepareShiprocketBooking({ attemptId: bookingAttemptId, accountId: account.id, fingerprint, immutableFingerprint: shiprocketImmutableFingerprint(providerParams), newSystemOrderId: systemOrderId });
    if (!saved.systemOrderId) throw new OrderCreationError(409, saved.phase === "legacy_review"
      ? "An earlier booking needs support reconciliation before it can be retried safely."
      : "This shipment is already pending with different details or a different account. Restore the original details or contact support before retrying.");
    systemOrderId = saved.systemOrderId;
    providerParams.booking = {
      ...saved,
      recovered: () => confirmShiprocketRecovery(bookingAttemptId, fingerprint),
      beforeCreate: () => checkpointShiprocket(bookingAttemptId, "create_requested"),
      created: (orderId, shipmentId, orderData) => checkpointShiprocket(bookingAttemptId, "awb_pending", { orderId, shipmentId, orderData }),
      beforeAssign: () => checkpointShiprocket(bookingAttemptId, "awb_requested"),
    };
  }
  await reserveBookingFunds(bookingAttemptId, input.userId, input.rate.totalCharge, { rate: input.rate, scope: bookingRateScope(input, pickupAddr.pincode ?? "") }, providerParams.booking?.recoveryRequired === true);
  const paymentSnapshot = account.slug === "shiprocket" ? shiprocketPaymentSnapshot(providerParams) : null;
  if (paymentSnapshot) await db.execute(sql`UPDATE booking_attempts SET metadata=coalesce(metadata,'{}'::jsonb)||
    ${JSON.stringify({ requestedPaymentSnapshot: paymentSnapshot })}::jsonb WHERE id=${bookingAttemptId} AND status='in_progress'`);
  if (account.slug === "shiprocket" && !await claimProviderFundingProbe(account.id, bookingAttemptId)) {
    const phase = providerParams.booking?.phase;
    await markShiprocketPending(bookingAttemptId, "Provider account funding cooldown", phase === "not_started" ? "rejected" : providerParams.booking?.shipmentId ? "awb_pending" : "unknown");
    throw new OrderCreationError(503, "Booking is temporarily unavailable for this courier. Please contact support and retry after the account is funded.");
  }
  providerParams.orderId = systemOrderId;
  logger.info(`${TAG} Using system order id ${systemOrderId} for seller order ${input.orderId}`);
  // Pin commercial definitions before the external courier call. Subsequent
  // plan/card edits cannot rewrite the versions linked to this booking.
  const pricingScope = bookingRateScope(input, pickupAddr.pincode ?? "");
  const priorAudit = (await db.execute(sql`SELECT metadata->'bookingPricingAudit' AS audit FROM booking_attempts WHERE id=${bookingAttemptId}`)).rows[0] as any;
  const pricingAuditSnapshot = priorAudit?.audit?.scope === pricingScope ? priorAudit.audit.snapshot : await capturePricingAuditSnapshot({
    userId: input.userId,
    courier: { id: courier.id, name: courier.name, serviceProvider: courier.serviceProvider },
    providerAccount: account, orderType: input.orderType, rate: input.rate,
    chargeableWeightGrams: chargeableWeight, capturedAt: new Date(),
  }).catch((error) => {
    logger.error(`${TAG} Could not capture pricing audit for ${input.orderId}`, error);
    return { version: 2, captureStatus: "capture_failed", capturedAt: new Date().toISOString(), bookedRate: input.rate, chargeableWeightGrams: chargeableWeight };
  });
  await db.execute(sql`UPDATE booking_attempts SET metadata=coalesce(metadata,'{}'::jsonb)||${JSON.stringify({ bookingPricingAudit: { scope: pricingScope, snapshot: pricingAuditSnapshot } })}::jsonb WHERE id=${bookingAttemptId} AND status='in_progress'`);
  logger.info(
    `${TAG} Calling ${account.slug} API via "${account.name}" to create ${input.orderType} shipment for ${input.orderId}`,
  );
  let providerResult: Awaited<ReturnType<typeof provider.createOrder>>;
  try {
    if (account.slug !== "shiprocket") await db.execute(sql`UPDATE booking_attempts SET metadata=coalesce(metadata,'{}'::jsonb)||'{"genericProviderRequested":true}'::jsonb WHERE id=${bookingAttemptId} AND status='in_progress'`);
    providerCallStarted = true;
    providerResult = await provider.createOrder(providerParams);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await markBookingUnknown(bookingAttemptId, message).catch((markError) =>
      logger.error(`${TAG} Could not persist unknown booking state for ${input.orderId}`, markError),
    );
    throw new OrderCreationError(503, "Booking confirmation is pending. Please refresh before trying again.");
  }

  if (!providerResult.success || !providerResult.awb) {
    if (account.slug === "shiprocket") {
      await markShiprocketPending(bookingAttemptId, providerResult.error ?? "Courier rejected the order", providerResult.bookingState ?? "unknown");
      if (providerResult.paymentVerificationFailed) throw new OrderCreationError(409, providerResult.error ?? "The courier's remaining COD amount could not be verified. Contact support.");
      if (providerResult.fundingBlocked && await pauseProviderFunding(account.id, providerResult.error ?? "Insufficient provider funds")) {
        notifyAdmins("admin.provider_booking_paused", { accountName: account.name, reason: providerResult.error ?? "Insufficient provider funds", orderId: input.orderId });
      }
      if (providerResult.fundingBlocked) throw new OrderCreationError(503, "Booking is temporarily unavailable for this courier. Please contact support and retry after the account is funded.");
      if (providerResult.bookingState === "unknown") throw new OrderCreationError(503, "Booking confirmation is pending. Please contact support before creating another shipment.");
    } else await markBookingFailed(bookingAttemptId, providerResult.error ?? "Courier rejected the order");
    logger.error(
      `${TAG} ${account.name} (${account.slug}) rejected order ${input.orderId} — ${providerResult.error}`,
    );
    // Seller-facing: the courier the seller picked, never the aggregator
    // account we booked through, and never its raw error text unsanitised.
    throw new OrderCreationError(
      502,
      await courierRejectionMessage("the order", providerResult.error, {
        courierId: courier.id,
        courierName: courier.name,
      }),
    );
  }

  logger.info(`${TAG} Provider confirmed — AWB: ${providerResult.awb}`);

  // ── 9. Atomic: wallet debit + order save in a single Postgres transaction ──
  // Imported Shopify and bulk orders can be booked much later than creation.
  await markBookingProviderAccepted({
    attemptId: bookingAttemptId,
    systemOrderId,
    providerSlug: providerResult.provider || courier.serviceProvider || account.slug,
    providerOrderId: providerResult.providerOrderId,
    awb: providerResult.awb,
  });
  if (account.slug === "shiprocket") await clearProviderFunding(account.id, bookingAttemptId);

  const awbAssignedAt = new Date();
  // Keep the full commercial basis next to the booked shipment.  The order's
  // rate snapshot remains the amount we charged; this adds the plan and the
  // exact rate-card definition that was in force at booking, so later edits
  // cannot affect reconciliation or weight-dispute evidence.
  const order: OrderRow = await db.transaction(async (tx) => {
    // 9a. Wallet debit, with an assigned prepaid-credit fallback for the shortfall.
    const walletDebit = input.rate.totalCharge;
    if (walletDebit > 0) {
      const reason =
        input.paymentType === "cod"
          ? "B2C COD Service Charges"
          : `${input.orderType} Prepaid Order Payment`;

      const payment = await debitWalletOrCredit(tx, {
        userId: input.userId,
        amount: walletDebit,
        reason,
        ref: input.orderId,
        bookingAttemptId,
        meta: {
          order_number: input.orderId,
          courier_name: courier.name,
          service_provider: courier.serviceProvider,
          freight_charges: input.rate.freightCharge,
          cod_charges: input.rate.codCharges,
          other_charges: input.rate.otherCharges,
          zone: input.rate.zone,
          awb: providerResult.awb,
        },
      });

      logger.info(`${TAG} Wallet debited ₹${walletDebit} for order ${input.orderId}`);
    }

    // 9b. Save order — the same column set is used whether we're inserting a
    //     brand-new booked order or promoting a saved draft (draftId) to booked.
    const orderValues = {
      userId: input.userId,
      orderId: input.orderId,
      systemOrderId,
      orderType: input.orderType.toLowerCase(),
      paymentMode: input.paymentType,
      status: "booked",
      courierId: input.courierId,
      // Record the actual provider variant used (e.g. "delhivery_b2b") so
      // webhook status resolution and tracking polling pick the right map.
      serviceProvider: providerResult.provider || courier.serviceProvider,
      awb: providerResult.awb,
      awbAssignedAt,
      pickupAddressId: input.pickupAddressId,
      deliveryAddress: {
        contactName: input.buyerName,
        phone: input.buyerPhone,
        email: input.buyerEmail,
        addressLine1: input.address,
        addressLine2: input.address2,
        city: input.city,
        state: input.state,
        country: "India",
        pincode: input.pincode,
      },
      customer: {
        name: input.buyerName,
        phone: input.buyerPhone,
        email: input.buyerEmail,
      },
      items: input.products,
      weight: input.weight,
      dimensions: {
        length: input.length,
        breadth: input.breadth,
        height: input.height,
      },
      declaredValue: String(input.orderAmount),
      codAmount: String(input.codAmount),
      rateSnapshot: input.rate,
      // A draft may have a label from an earlier booking. The new provider AWB
      // must never reuse that document.
      labelUrl: null,
      metadata: {
        // Carried over from the draft, never rebuilt from the payload: the
        // seller ships a store order through the same form as a typed one, so
        // the booking request has no idea it came from Shopify/WooCommerce.
        ...(draftMetadata.source ? { source: draftMetadata.source } : {}),
        ...Object.fromEntries(["sellerConfirmation", "sellerConfirmationHistory", "labelGeneratedAt", "labelDownloadedAt", "labelLastDownloadedAt", "labelDownloadEvidence", "storeOrder", "financialSnapshot", "partialCodSnapshot", "discount", "discountIncludedInTotal", "bookingDiscount"]
          .filter(key => draftMetadata[key] !== undefined).map(key => [key, draftMetadata[key]])),
        orderDate: input.orderDate,
        chargeableWeight,
        pricingAuditSnapshot,
        providerOrderId: providerResult.providerOrderId,
        // Provider shipment ID (Shiprocket etc.) — required later to schedule
        // the pickup and to cancel, which key off shipment_id, not the AWB.
        providerShipmentId: providerResult.shipmentId,
        // Full raw provider response(s) from booking, kept for audit/debugging
        // so we can always see exactly what the courier returned at creation.
        providerRawResponse: providerResult.rawResponse,
        ...(paymentSnapshot ? { courierPaymentSnapshot: paymentSnapshot } : {}),
        financialSnapshot: { ...(draftMetadata.financialSnapshot as Record<string, unknown> ?? {}),
          total: input.orderAmount, cod: input.codAmount,
          paid: input.paymentType === "prepaid" ? input.orderAmount : Math.round((input.orderAmount - input.codAmount) * 100) / 100 },
        // Some aggregators schedule pickup as part of AWB assignment. Persist
        // that acknowledgement so manifest cannot request the same pickup again.
        ...(providerScheduledPickupAt(providerResult.rawResponse)
          ? {
              pickupRequestedAt: awbAssignedAt.toISOString(),
              pickupScheduledAt: providerScheduledPickupAt(providerResult.rawResponse),
            }
          : {}),
        // The specific account this AWB was booked against — used by
        // tracking / cancel / manifest / NDR to dispatch back to the same
        // portal credentials.
        serviceProviderId: account.id,
        serviceProviderName: account.name,
        preferredPickupDate: input.preferredPickupDate,
        preferredPickupTime: input.preferredPickupTime,
        rtoAddress: rtoAddr,
        // B2B-specific fields parked in metadata
        ...(input.packages?.length ? { packages: input.packages } : {}),
        ...(input.invoices?.length ? { invoices: input.invoices } : {}),
        ...(input.orderType === "B2B" && {
          companyName: input.companyName,
          companyGst: input.companyGst,
          chargesBreakdown: input.chargesBreakdown,
        }),
      },
    };

    let savedOrder: OrderRow;
    if (input.draftId) {
      // Promote the existing draft row → booked (ownership re-checked here to
      // stay safe inside the transaction).
      const [updated] = await tx
        .update(orders)
        .set({ ...orderValues, updatedAt: new Date() })
        .where(and(eq(orders.id, input.draftId), eq(orders.userId, input.userId)))
        .returning();
      if (!updated) {
        throw new OrderCreationError(404, "Draft order not found");
      }
      savedOrder = updated;
    } else {
      const [createdOrder] = await tx.insert(orders).values(orderValues).returning();
      savedOrder = createdOrder;
    }

    return savedOrder;
  });

  logger.info(
    `${TAG} Order saved — id: ${order.id}, AWB: ${providerResult.awb}, provider: ${courier.serviceProvider} (${Date.now() - start}ms)`,
  );

  // ── 10. Post-creation: fire-and-forget tasks ──

  await markBookingSucceeded({ attemptId: bookingAttemptId, orderId: order.id, awb: order.awb! }).catch((error) => {
    logger.error(`${TAG} Order saved but booking protection could not be finalized for ${order.id}`, error);
  });

  // Never make booking depend on an accounting lookup.  Shiprocket's own
  // commercial record is fetched asynchronously and later refreshed by cron;
  // this keeps a provider timeout from affecting an already-booked AWB.
  if (order.serviceProvider === "shiprocket") {
    void reconcileShiprocketProviderCost(order).catch((error) => {
      logger.warn(`${TAG} Provider cost reconciliation deferred for ${order.orderId}: ${(error as Error).message}`);
    });
  }

  // 10a. Dispatch the same two-stage lifecycle exposed by the public API:
  // accepted/stored first, then courier-booked with its AWB. Delivery is
  // intentionally asynchronous and consumers must use event_timestamp rather
  // than assuming network arrival order.
  const webhookData = {
    order_id: order.orderId,
    shipment_id: order.id,
    awb: order.awb,
    status: order.status,
    previous_status: "created",
    order_type: order.orderType,
    payment_type: order.paymentMode,
    order_amount: Number(order.declaredValue ?? 0),
    cod_amount: Number(order.codAmount ?? 0),
    weight_grams: Number(order.weight ?? 0) * 1000,
    service_provider: courier.serviceProvider,
    courier_id: order.courierId ?? null,
    courier_name: courier.name,
    destination: order.deliveryAddress,
    label_url: order.labelUrl,
    event_timestamp: order.awbAssignedAt?.toISOString() ?? order.createdAt.toISOString(),
    created_at: order.createdAt.toISOString(),
  };
  await dispatchWebhookEvent(input.userId, "order.created", { ...webhookData, awb: null, status: "created", previous_status: null });
  await dispatchWebhookEvent(input.userId, "order.booked", webhookData);

  // 10a-bis. In-app / email / whatsapp notifications (config-driven, non-blocking)
  notifyAsync({
    userId: input.userId,
    event: "order.booked",
    data: {
      orderId: order.orderId,
      orderObjectId: order.id,
      awb: order.awb,
      amount: Number(order.declaredValue),
      courier: courier.name,
      previousStatus: "pending",
      newStatus: order.status,
      eventTimestamp: order.awbAssignedAt?.toISOString() ?? new Date().toISOString(),
    },
  });

  // Also notify admins about the new order.
  (async () => {
    const seller = await db.query.users.findFirst({
      where: eq(users.id, input.userId),
      columns: { name: true, firstName: true, email: true },
    });
    notifyAdmins("admin.new_order", {
      orderId: order.orderId,
      orderObjectId: order.id,
      amount: Number(order.declaredValue),
      courier: courier.name,
      sellerName: seller?.name ?? seller?.firstName ?? "a seller",
    });
  })().catch(() => {});

  // 10a-ter. If this order came from a connected storefront, push the AWB back
  // to it. Platform-agnostic: the store layer works out whether there is a
  // store, and which one — this file knows nothing about Shopify/WooCommerce.
  notifyStoreOfShipmentAsync(order, "booked");

  // 10b. Pre-fetch and cache label (non-blocking)
  getOrderLabel(order).catch((err) => {
    logger.warn(`${TAG} Background label fetch failed for ${order.awb} — ${(err as Error).message}`);
  });

  // Silence unused-import warning when createWalletTransaction is bypassed inside tx
  void createWalletTransaction;

  return order;
  } catch (error) {
    if (!providerCallStarted) await db.execute(sql`UPDATE booking_attempts SET status=CASE WHEN provider_order_id IS NOT NULL OR provider_shipment_id IS NOT NULL THEN 'awb_pending'
      WHEN coalesce(metadata->>'shiprocketPhase','not_started') NOT IN ('not_started','rejected') THEN 'unknown' ELSE 'failed' END,expires_at=NULL,updated_at=now() WHERE id=${bookingAttemptId} AND status='in_progress'`).catch(() => {});
    await cleanupBookingFunds(bookingAttemptId).catch(cleanupError => logger.error(`${TAG} Booking reservation cleanup failed for ${bookingAttemptId}`, cleanupError));
    throw error;
  }
}
