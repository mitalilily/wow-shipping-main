export interface ServiceabilityParams {
  origin: string;
  destination: string;
  weight: number; // grams
  length?: number;
  breadth?: number;
  height?: number;
  paymentType: "prepaid" | "cod";
  orderAmount?: number;
  codAmount?: number;
  orderType?: "B2B" | "B2C";
  packages?: Array<{ weight?: number; length: number; breadth: number; height: number }>;
}

export interface ServiceabilityResult {
  /** `service_providers.id` — the specific account row this check ran against. */
  accountId: string;
  /** Integration slug (e.g. "xpressbees"). Same across accounts of the same brand. */
  provider: string;
  serviceable: boolean;
  /** Courier names serviceable for this route (used by aggregators like ShipEx to filter at courier level) */
  serviceableCouriers?: string[];
  /** Exact INR forward quotes indexed by the provider's service ID. Server only. */
  liveQuotes?: Array<{ serviceId: string; total: number; rto?: number }>;
}

export interface OrderCreationParams {
  /**
   * Our internal shipment number ("WOWO-00000123"). This is the id every
   * provider is booked under — it is globally unique across the platform, which
   * the seller's own order number is not (see services/identifiers.ts).
   */
  orderId: string;
  /**
   * The seller's own order reference (Shopify / channel / typed by hand). For
   * providers with a field for a merchant reference; never used as the booking
   * key, because two sellers can and do use the same one.
   */
  sellerOrderId?: string;
  /** Server-only durable checkpoints; never accepted from a browser payload. */
  booking?: {
    phase: string;
    providerOrderId?: string;
    shipmentId?: string;
    orderData?: unknown;
    recoveryRequired?: boolean;
    immutableFingerprint?: string;
    payloadVersion?: number;
    recovered?: () => Promise<void>;
    beforeCreate: () => Promise<void>;
    created: (orderId: string, shipmentId: string, orderData: unknown) => Promise<void>;
    beforeAssign: () => Promise<void>;
  };
  orderType: "B2B" | "B2C";
  paymentType: "prepaid" | "cod";
  /** Invoice / order date (YYYY-MM-DD) */
  orderDate: string;

  // Pickup address
  pickup: {
    id?: string;
    /**
     * The pickup address nickname. Aggregators like Shiprocket bill against a
     * registered pickup-location *nickname* rather than an inline address, so
     * this is the value they must receive (and have registered) at booking.
     */
    nickname?: string;
    contactName: string;
    phone: string;
    email?: string;
    addressLine1: string;
    addressLine2?: string;
    city: string;
    state: string;
    country: string;
    pincode: string;
  };

  // Delivery address
  delivery: {
    name: string;
    phone: string;
    email?: string;
    addressLine1: string;
    addressLine2?: string;
    city: string;
    state: string;
    country: string;
    pincode: string;
  };

  // Package
  weight: number; // grams
  length: number; // cm
  breadth: number; // cm
  height: number; // cm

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
  orderAmount: number; // original seller order/invoice value, distinct from COD
  codAmount: number;   // COD amount (0 for prepaid)

  /**
   * Delivery charge the *buyer* paid on the seller's storefront — couriers add
   * it to the sub-total for the invoice value and the COD collection amount.
   *
   * This is NOT our freight charge (the seller's cost of shipping with us,
   * debited from their wallet). We have no field for the buyer's shipping fee
   * today, so this is passed as 0 and providers must not substitute freight.
   */
  shippingCharges?: number;
  /** COD handling charges from our rate calculation */
  codCharges?: number;
  /** Merchandise discount applied to the order (already reflected in orderAmount) */
  discount?: number;

  /** Preferred pickup date selected by user on FE (YYYY-MM-DD) */
  preferredPickupDate?: string;
  /** Preferred pickup time selected by user on FE (e.g. "04:45 PM") */
  preferredPickupTime?: string;

  // RTO address (return to origin)
  rtoAddress?: {
    contactName: string;
    phone: string;
    addressLine1: string;
    addressLine2?: string;
    city: string;
    state: string;
    country: string;
    pincode: string;
  };

  /** Courier-specific metadata from the Courier document */
  metaData?: Record<string, unknown>;

  // ── B2B-specific fields ──

  /** B2B multi-box packages */
  packages?: Array<{
    boxId: string;
    quantity?: number;
    weight: number; // kg
    length: number; // cm
    breadth: number; // cm
    height: number; // cm
  }>;

  /** Buyer's company name (B2B) */
  companyName?: string;

  /** Buyer's GSTIN (B2B) */
  companyGst?: string;

  /** B2B invoice details */
  invoices?: Array<{
    invoiceNumber: string;
    invoiceDate: string;
    invoiceValue: number;
    ebn?: string;
    ebnExpiry?: string; // YYYY-MM-DD
  }>;
}

export interface OrderCreationResult {
  success: boolean;
  /** `service_providers.id` — the account this order was created against. */
  accountId: string;
  /** Integration slug (e.g. "xpressbees"). */
  provider: string;
  /** AWB / tracking number assigned by courier partner */
  awb?: string;
  /** Provider-side order/shipment reference ID */
  providerOrderId?: string;
  /**
   * Provider-side shipment ID, when distinct from providerOrderId. Shiprocket in
   * particular schedules pickups and cancellations by `shipment_id`, not the AWB
   * or order_id — so this must be persisted at creation to make pickup work later.
   */
  shipmentId?: string;
  /** Human-readable error when success is false */
  error?: string;
  /** Raw response from the provider (for debugging / audit) */
  rawResponse?: unknown;
  /** Partial/ambiguous Shiprocket results must not restart order creation. */
  bookingState?: "rejected" | "awb_pending" | "unknown";
  fundingBlocked?: boolean;
  paymentVerificationFailed?: boolean;
}
