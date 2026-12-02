export type OrderStatus =
  | "ready_to_ship"
  | "created"
  | "processing"
  | "booked"
  | "pickup_initiated"
  | "shipped"
  | "in_transit"
  | "out_for_delivery"
  | "delivered"
  | "ndr"
  | "rto_initiated"
  | "rto_in_transit"
  | "rto_delivered"
  | "cancelled"
  | "lost";

/** Provenance of an order, as serialized by the API. */
export interface OrderSource {
  /** "store_integration", "csv", "manual", … */
  channel: string;
  /** "shopify" | "woocommerce" for storefront orders. */
  platform: string | null;
  /** The label the seller gave the store, if they set one. */
  storeName: string | null;
  storeDomain: string | null;
  externalOrderNumber: string | null;
  externalOrderId: string | null;
}

export interface OrderAddress {
  contactName: string;
  phone: string;
  email?: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  state: string;
  country: string;
  pincode: string;
}

export interface OrderProduct {
  name: string;
  unitPrice: number;
  quantity: number;
  sku?: string;
  size?: string;
  color?: string;
  variantTitle?: string;
  variantId?: string;
  productId?: string;
  variantOptions?: string[];
  properties?: Array<{ name: string; value: string }>;
  hsn?: string;
  taxRate?: number;
}

export interface OrderRate {
  forward: number;
  rto: number;
  codCharges: number;
  otherCharges: number;
  freightCharge: number;
  totalCharge: number;
  zone: string;
}

/**
 * Zero-filled rate used when an order has no rate snapshot yet. The server
 * serializes `rate: rateSnapshot ?? null` — drafts are stored with a null
 * snapshot (no courier picked yet), so anything rendering charges must fall
 * back rather than dereference `order.rate` directly.
 */
export const EMPTY_ORDER_RATE: OrderRate = {
  forward: 0,
  rto: 0,
  codCharges: 0,
  otherCharges: 0,
  freightCharge: 0,
  totalCharge: 0,
  zone: "—",
};

export interface Order {
  id: string;
  userId: string;
  /** The seller's own reference — Shopify / channel / typed by hand. */
  orderId: string;
  /**
   * Our internal shipment number ("WOWO-00000123"), the id the courier was
   * actually booked under. Null on drafts and on orders booked before the
   * column existed.
   */
  systemOrderId?: string | null;
  /** Where the order came from — null for orders typed straight into the panel. */
  source?: OrderSource | null;
  orderType: "B2B" | "B2C";
  paymentType: "prepaid" | "cod";
  status: OrderStatus;
  courierException?: { label: string; statusText: string; activity: string; location: string | null; at: string | null } | null;
  courierId: string;
  serviceProvider: string;
  /** Actual courier name for seller display (e.g. "Delhivery Surface"). Never the provider/aggregator. */
  courierName: string | null;
  /** Brand mark for that courier, from `courier_brands`. Null when unmapped. */
  courierLogo: string | null;
  awb: string;
  providerOrderId?: string;
  pickupAddressId: string;
  deliveryAddress: OrderAddress;
  rtoAddress?: OrderAddress;
  weight: number;
  length: number;
  breadth: number;
  height: number;
  chargeableWeight: number;
  products: OrderProduct[];
  orderAmount: number;
  codAmount: number;
  /** Null until a courier is chosen — drafts have no rate snapshot. */
  rate: OrderRate | null;
  // Lifted from metadata by the server serializer
  orderDate?: string;
  preferredPickupDate?: string;
  preferredPickupTime?: string;
  labelUrl?: string;
  sellerConfirmed?: boolean;
  labelGenerated?: boolean;
  labelDownloaded?: boolean;
  labelDownloadStatus?: "pending" | "downloaded" | null;
  buyerPhone?: string | null;
  invoiceUrl?: string;
  manifestUrl?: string;
  shippedAt?: string;
  deliveredAt?: string;
  cancelledAt?: string;
  pickupRequestedAt?: string;
  ndrReason?: string;
  ndrAttemptedAt?: string;
  rtoStatus?: string;
  rtoReturnedAt?: string;
  createdAt: string;
  updatedAt: string;
  /** Raw metadata retained for imported-store financial snapshots. */
  metadata?: Record<string, unknown>;
  // ── B2B-specific fields ──
  companyName?: string;
  companyGst?: string;
  packages?: OrderPackage[];
  invoices?: OrderInvoice[];
  chargesBreakdown?: ChargesBreakdown;
}

export interface TrackingEvent {
  id: string;
  orderId: string;
  awb: string;
  statusCode: string;
  statusText: string;
  location?: string;
  remarks?: string;
  source: string;
  eventTimestamp?: string;
  createdAt: string;
}

export interface OrderPackage {
  boxId: string;
  quantity?: number; // number of identical boxes; defaults to 1
  weight: number; // kg per box
  length: number; // cm
  breadth: number; // cm
  height: number; // cm
}

export interface OrderInvoice {
  invoiceNumber: string;
  invoiceDate: string;
  invoiceValue: number;
  ebn?: string;
  ebnExpiry?: string; // YYYY-MM-DD
  fileUrl?: string;
}

export interface ChargesBreakdown {
  baseFreight: number;
  overheads: Array<{
    code: string;
    name: string;
    type: string;
    amount: number;
  }>;
  total: number;
}

/**
 * Payload for saving a draft order. Everything except orderId/orderType is
 * optional because a draft can be saved from a partially-filled form. It mirrors
 * CreateOrderPayload's field names so the same form maps to both.
 */
export interface DraftOrderPayload {
  orderId: string;
  orderType: "B2B" | "B2C";
  orderDate?: string;
  paymentType?: "prepaid" | "cod";
  buyerName?: string;
  buyerPhone?: string;
  buyerEmail?: string;
  address?: string;
  address2?: string;
  city?: string;
  state?: string;
  pincode?: string;
  weight?: number;
  length?: number;
  breadth?: number;
  height?: number;
  products?: OrderProduct[];
  orderAmount?: number;
  codAmount?: number;
  discount?: number;
  pickupAddressId?: string;
  preferredPickupDate?: string;
  preferredPickupTime?: string;
  companyName?: string;
  companyGst?: string;
  packages?: OrderPackage[];
  invoices?: OrderInvoice[];
}

export interface CreateOrderPayload {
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

  // Package
  weight: number;
  length: number;
  breadth: number;
  height: number;
  chargeableWeight: number;

  // Products & value
  products: OrderProduct[];
  orderAmount: number;
  codAmount: number;
  discount?: number;

  // Courier & pickup
  courierId: string;
  pickupAddressId: string;
  preferredPickupDate: string;
  preferredPickupTime?: string;

  // Rate snapshot
  rate: OrderRate;

  // ── B2B-specific fields ──
  companyName?: string;
  companyGst?: string;
  packages?: OrderPackage[];
  invoices?: OrderInvoice[];
  chargesBreakdown?: ChargesBreakdown;
}
