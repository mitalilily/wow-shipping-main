import { AppError } from "../../utils/AppError.js";

/**
 * The contract every storefront integration implements. Nothing outside
 * `services/stores/` may branch on the platform — the core order, shipment and
 * courier services only ever see `StoreAdapter` and `NormalizedOrder`.
 */

export type StorePlatform = "woocommerce" | "shopify";

export const STORE_PLATFORMS: StorePlatform[] = ["woocommerce", "shopify"];

export type StoreIntegrationStatus =
  | "connecting"
  | "active"
  | "disconnected"
  | "error"
  | "reauth_required";

/**
 * Machine-readable failure reasons. The seller panel maps these to the error
 * states in Settings → Integrations, so keep them stable.
 */
export type StoreErrorCode =
  | "invalid_credentials"
  | "store_unreachable"
  | "auth_expired"
  | "app_uninstalled"
  | "webhook_registration_failed"
  | "sync_failed"
  | "invalid_signature"
  | "not_supported"
  | "misconfigured";

export class StoreIntegrationError extends AppError {
  readonly code: StoreErrorCode;

  /**
   * The status the *store* answered with, when this error came from a call to
   * one. 401 and 403 both mean "refused" but call for opposite advice —
   * reconnect versus grant a permission — and only the upstream status tells
   * them apart.
   */
  storeStatus?: number;

  constructor(status: number, code: StoreErrorCode, message: string, storeStatus?: number) {
    super(status, message);
    this.name = "StoreIntegrationError";
    this.code = code;
    this.storeStatus = storeStatus;
  }
}

/** Which integration statuses a given failure should park the connection in. */
export function statusForErrorCode(code: StoreErrorCode): StoreIntegrationStatus {
  switch (code) {
    case "auth_expired":
    case "invalid_credentials":
      return "reauth_required";
    case "app_uninstalled":
      return "disconnected";
    default:
      return "error";
  }
}

/* ─────────────────────── Normalized order model ────────────────────── */

export interface NormalizedAddress {
  name: string;
  phone: string;
  email?: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  state: string;
  country: string;
  pincode: string;
  company?: string;
}

export interface NormalizedLineItem {
  name: string;
  sku?: string;
  size?: string;
  color?: string;
  variantTitle?: string;
  variantId?: string;
  productId?: string;
  variantOptions?: string[];
  properties?: Array<{ name: string; value: string }>;
  quantity: number;
  unitPrice: number;
  taxRate?: number;
  hsn?: string;
  /** Per-unit weight in grams when the platform knows it. */
  weightGrams?: number;
}

export interface NormalizedCustomer {
  name: string;
  email?: string;
  phone?: string;
}

/**
 * Platform-independent view of a storefront order. Both adapters produce this;
 * the importer is the only consumer, and it never inspects `raw`.
 */
export interface NormalizedOrder {
  externalPlatform: StorePlatform;
  externalOrderId: string;
  integrationId: string;
  /** The number the merchant sees in their store admin ("#1002"). */
  orderNumber: string;
  customer: NormalizedCustomer;
  shippingAddress: NormalizedAddress | null;
  billingAddress: NormalizedAddress | null;
  lineItems: NormalizedLineItem[];
  subtotal: number;
  shippingAmount: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
  currency: string;
  /** "paid" | "pending" | "refunded" | … as reported by the platform. */
  paymentStatus: string;
  /** "fulfilled" | "unfulfilled" | "partial" | … */
  fulfillmentStatus: string;
  /** The platform's own order status string ("processing", "open", …). */
  orderStatus: string;
  /** Resolved payment mode for our shipping flow. */
  paymentMode: "cod" | "prepaid";
  /** Amount still to collect from the customer; defaults to totalAmount when absent. */
  collectableAmount?: number;
  /** Total package weight in grams when derivable from line items. */
  weightGrams?: number;
  /** True when the platform says this order is cancelled. */
  cancelled: boolean;
  createdAt: Date;
  updatedAt: Date;
  /** Raw platform payload, stored for audit — never read by core code. */
  raw?: Record<string, unknown>;
}

/* ─────────────────────────── Adapter I/O ───────────────────────────── */

/** What the platform-agnostic shipment layer hands an adapter. */
export interface TrackingUpdate {
  trackingNumber: string;
  /** Courier brand name shown to the buyer — never an aggregator slug. */
  trackingCompany: string;
  trackingUrl?: string;
  /** Internal order status ("booked", "in_transit", "delivered", "cancelled", …). */
  status: string;
  shippedAt?: Date;
  /** Original courier scan time, when the provider supplied one. */
  eventTimestamp?: Date;
  /** Courier remark and location copied to the storefront event where supported. */
  eventMessage?: string;
  eventLocation?: string;
  /** Suppress customer notifications for a maintenance/backfill operation. */
  notifyCustomer?: boolean;
}

export interface GetOrdersParams {
  /** Only orders updated at/after this instant (incremental sync). */
  updatedAfter?: Date;
  /** Only orders created at/after this instant (initial/reconciliation sync). */
  createdAfter?: Date;
  /** Ask the platform for orders that still need shipping. */
  unfulfilledOnly?: boolean;
  /** 1-based page for offset-paginated platforms. */
  page?: number;
  /** Opaque cursor for cursor-paginated platforms (Shopify page_info). */
  cursor?: string;
  limit?: number;
}

export interface GetOrdersResult {
  orders: NormalizedOrder[];
  /** Cursor/page marker to pass back for the next page; null when exhausted. */
  nextCursor: string | null;
  hasMore: boolean;
}

export interface StoreInfo {
  /** Platform's own id for the shop, when it has one. */
  externalId?: string;
  name: string;
  domain: string;
  email?: string;
  currency?: string;
  timezone?: string;
}

export interface RegisteredWebhook {
  id: string;
  topic: string;
  deliveryUrl: string;
}

/** Everything an adapter needs about the integration it is bound to. */
export interface StoreContext {
  id: string;
  userId: string;
  platform: StorePlatform;
  name: string;
  /** Canonical host (WooCommerce: site origin host; Shopify: *.myshopify.com). */
  storeUrl: string;
  /** Decrypted credential bag — adapter-specific keys. */
  credentials: Record<string, string>;
  /**
   * True when the row *has* a credentials envelope that could not be decrypted
   * — i.e. the encryption key changed under a live connection, not a store that
   * was never connected. Same empty `credentials` bag, completely different
   * cause, so adapters can say which one it is instead of telling an operator
   * to reconnect a store whose real problem is a rotated key.
   */
  credentialsUnreadable?: boolean;
  settings: Record<string, unknown>;
  /** Public URL this integration's webhooks should be delivered to. */
  webhookUrl: string;
  storeInfo: Record<string, unknown>;
  webhookIds: string[];
  /**
   * Yields a currently-valid access token, minting a new one if needed. Present
   * only for connections whose token expires (Shopify's client credentials
   * grant, 24h); a static credential leaves it undefined.
   */
  refreshAccessToken?: () => Promise<string>;
}

/**
 * The adapter contract (Phase 4). Method names mirror the brief; the concrete
 * classes are constructed only through `createStoreAdapter`.
 */
export interface StoreAdapter {
  readonly platform: StorePlatform;

  /** Verify credentials and read the store profile. Called at connect time. */
  connect(): Promise<StoreInfo>;

  /** Best-effort teardown at the platform (webhooks, token revocation). */
  disconnect(): Promise<void>;

  /** Cheap liveness/credential check used by "Validate" and before a sync. */
  validateConnection(): Promise<StoreInfo>;

  /** One page of orders, already normalized. */
  getOrders(params: GetOrdersParams): Promise<GetOrdersResult>;

  /** A single order by its external id, already normalized. */
  getOrder(externalOrderId: string): Promise<NormalizedOrder | null>;

  registerWebhooks(): Promise<RegisteredWebhook[]>;

  removeWebhooks(ids?: string[]): Promise<void>;

  /** Write back arbitrary order fields (notes, status) — platform-specific. */
  updateOrder(externalOrderId: string, patch: Record<string, unknown>): Promise<void>;

  /** Push shipment/tracking info for an order back to the store. */
  updateTracking(externalOrderId: string, update: TrackingUpdate): Promise<void>;

  /** Turn a raw platform payload (e.g. a webhook body) into a NormalizedOrder. */
  normalizeOrder(raw: Record<string, unknown>): NormalizedOrder;
}
