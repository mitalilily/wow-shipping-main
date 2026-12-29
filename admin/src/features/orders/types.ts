/** Provenance of an order, as serialized by the API. */
export interface OrderSource {
  channel: string;
  platform: string | null;
  storeName: string | null;
  storeDomain: string | null;
  externalOrderNumber: string | null;
  externalOrderId: string | null;
}

import type { Pagination } from "../service-providers/types";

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

export interface OrderUser {
  id: string;
  name?: string;
  email?: string;
  phone?: string;
  businessName?: string;
  /** Public company code ("WOW-10001"). */
  sellerCode?: string | null;
}

export interface OrderCourier {
  id: string;
  name: string;
  serviceProvider: string;
  courierType?: string | null;
  logo?: string | null;
}

// Generic expand-key types. A field is only present when the caller passed
// `expand=<key>` on the request — keep them optional everywhere.
export type ExpandableOrderRelation = "user" | "courier" | "pickupAddress";

export interface OrderListItem {
  length?: number | null;
  breadth?: number | null;
  height?: number | null;
  id: string;
  userId: string;
  courierId: string;
  courierName?: string | null;
  courierLogo?: string | null;
  pickupAddressId: string;
  /** The seller's own reference (Shopify / channel / typed by hand). */
  orderId: string;
  /** Our internal shipment number — the id the courier was booked under. */
  systemOrderId?: string | null;
  /** Where the order came from — null for orders typed into the panel. */
  source?: OrderSource | null;
  orderType: "B2B" | "B2C";
  paymentType: "prepaid" | "cod";
  status: OrderStatus;
  courierException?: { label: string; statusText: string; activity: string; location: string | null; at: string | null } | null;
  serviceProvider: string;
  awb: string;
  deliveryAddress: OrderAddress;
  weight: number;
  chargeableWeight: number;
  products: OrderProduct[];
  orderAmount: number;
  codAmount: number;
  rate: OrderRate;
  createdAt: string;

  // Populated only when the request included the matching `expand=` key.
  user?: OrderUser | null;
  courier?: OrderCourier | null;
  pickupAddress?: PickupAddressDetail | null;
}

export type OrderStatus =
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

export interface OrderStats {
  total: number;
  created: number;
  processing: number;
  booked: number;
  pickup_initiated: number;
  shipped: number;
  in_transit: number;
  out_for_delivery: number;
  delivered: number;
  ndr: number;
  rto_initiated: number;
  rto_in_transit: number;
  rto_delivered: number;
  cancelled: number;
  lost: number;
  totalRevenue: number;
}

// ── Tracking & NDR/RTO types ──

export interface TrackingEvent {
  id: string;
  orderId: string;
  awb: string;
  statusCode: string;
  statusText: string;
  location?: string;
  remarks?: string;
  source: "webhook" | "admin" | "system" | "polling";
  courierEventCode?: string;
  eventTimestamp?: string;
  createdAt: string;
}

export interface NdrEventItem {
  id: string;
  orderId: string;
  awb: string;
  status: string;
  reason: string;
  remarks?: string;
  nextAction?: "reattempt" | "rto" | "reschedule";
  location?: string;
  attemptDate?: string;
  attemptCount: number;
  actionTaken?: string;
  actionTakenAt?: string;
  source: string;
  createdAt: string;
}

export interface RtoEventItem {
  id: string;
  orderId: string;
  awb: string;
  status: string;
  phase: "initiated" | "in_transit" | "delivered";
  reason?: string;
  remarks?: string;
  rtoCharges?: number;
  source: string;
  createdAt: string;
}

export interface ListOrdersResponse {
  stageCounts?: Record<string,number>;
  orders: OrderListItem[];
  pagination: Pagination;
  stats: OrderStats;
}

// ── Single order detail ──

export interface PickupAddressDetail {
  id: string;
  nickname: string;
  contactName: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  state: string;
  pincode: string;
}

export interface OrderPackage {
  boxId: string;
  quantity?: number;
  weight: number;
  length: number;
  breadth: number;
  height: number;
}

export interface OrderDetail extends OrderListItem {
  orderDate: string;
  length: number;
  breadth: number;
  height: number;
  pickupAddressId: string;
  shippedAt?: string;
  deliveredAt?: string;
  cancelledAt?: string;
  updatedAt: string;
  // NDR/RTO fields
  ndrReason?: string;
  ndrAttemptedAt?: string;
  ndrNextAction?: string;
  rtoStatus?: "not_started" | "initiated" | "in_transit" | "delivered";
  rtoBilled?: boolean;
  rtoRemarks?: string;
  rtoReturnedAt?: string;
  rtoCharges?: number;
  codCollected?: boolean;
  codCollectedAmount?: number;
  pickupRequestedAt?: string;
  manifestUrl?: string;
  // B2B
  packages?: OrderPackage[];
  invoices?: Array<{ invoiceNumber: string; invoiceDate: string; invoiceValue: number; ebn?: string; fileUrl?: string }>;
}

export interface GetOrderDetailResponse {
  order: OrderDetail;
}
