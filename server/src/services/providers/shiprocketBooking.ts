import { createHash } from "node:crypto";
import type { OrderCreationParams } from "../../types/provider.js";
import { shiprocketPaymentAmounts } from "./shiprocketPayments.js";

/** Shared by the actual request and its durable fingerprint. No browser-supplied IDs. */
export function shiprocketIdentityPayload(params: OrderCreationParams) {
  const payment = shiprocketPaymentAmounts(params);
  return {
    order_id: params.orderId, order_date: params.orderDate,
    pickup_location: params.pickup.nickname?.trim() || (typeof params.metaData?.pickupLocation === "string" && params.metaData.pickupLocation) || params.pickup.contactName,
    billing_customer_name: params.delivery.name, billing_last_name: "",
    billing_address: params.delivery.addressLine1, billing_address_2: params.delivery.addressLine2 || "",
    billing_city: params.delivery.city, billing_pincode: params.delivery.pincode,
    billing_state: params.delivery.state, billing_country: params.delivery.country || "India",
    billing_email: params.delivery.email || "", billing_phone: params.delivery.phone, shipping_is_billing: true,
    order_items: params.products.map((p) => ({ name: p.name, sku: p.sku || p.name, units: p.quantity, selling_price: p.unitPrice, hsn: p.hsn || "", tax: p.taxRate ?? "" })),
    payment_method: params.paymentType === "cod" ? "COD" : "Prepaid",
    shipping_charges: params.shippingCharges ?? 0, total_discount: params.discount ?? 0, sub_total: params.orderAmount,
    // Official v1 create/adhoc contract: the advance is ignored without revamp.
    // Omit both keys for normal COD/prepaid so their payloads stay unchanged.
    ...(payment.partial ? { is_order_revamp: 1, partial_cod_collected: payment.paid, ...shiprocketShippingFields(params),
      billing_customer_name: shiprocketCustomerName(params.delivery.name).first,
      billing_last_name: shiprocketCustomerName(params.delivery.name).last } : {}),
    length: params.length, breadth: params.breadth, height: params.height, weight: params.weight / 1000,
  };
}

/** Normal COD for the exact outstanding amount. Original products/invoice and
 * paid amount remain in WOW Shipping's immutable payment snapshot, not a fake discount.
 * Full-COD and prepaid payloads are intentionally unchanged.
 */
export function shiprocketOrderPayload(params: OrderCreationParams) {
  const payment = shiprocketPaymentAmounts(params);
  return shiprocketIdentityPayload(payment.partial ? { ...params, orderAmount: payment.collectable,
    codAmount: payment.collectable, shippingCharges: 0, discount: 0 } : params);
}

export function shiprocketBookingFingerprint(params: OrderCreationParams): string {
  // Business-input identity is stable across wire-format changes. A mapping
  // version is pinned separately so a legacy pending order cannot be mistaken
  // for a new collectable-only create.
  return createHash("sha256").update(JSON.stringify({ ...canonicalBookingPayload(shiprocketIdentityPayload(params)), order_id: undefined, courierId: params.metaData?.courierId ?? null, codAmount: params.codAmount, orderType: params.orderType })).digest("hex");
}

/** Revamp requires explicit shipping fields even when shipping_is_billing=true.
 * These are mirrors, not a shipment edit. Preserve pre-fix checkpoint hashes
 * only when every added shipping field exactly matches its billing source.
 * Non-mirrored shipping details must still change the fingerprint.
 */
function canonicalBookingPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const fields = ["customer_name", "phone", "email", "address", "address_2", "city", "state", "country", "pincode"];
  if (payload.is_order_revamp !== 1 || payload.shipping_is_billing !== true ||
      !fields.every((key) => payload[`shipping_${key}`] === payload[`billing_${key}`])) return payload;
  const canonical = { ...payload };
  for (const key of fields) delete canonical[`shipping_${key}`];
  if (Object.hasOwn(payload, "shipping_last_name")) {
    if (payload.shipping_last_name !== payload.billing_last_name) return payload;
    // Old checkpoints carried the full name in customer_name and an empty
    // billing_last_name. A corrected name representation is not a new order.
    canonical.billing_customer_name = [payload.billing_customer_name, payload.billing_last_name].filter(Boolean).join(" ");
    canonical.billing_last_name = "";
    delete canonical.shipping_last_name;
  }
  return canonical;
}

/** Delivery address/name/email and an unassigned courier may change; phone stays pinned. */
export function shiprocketImmutableFingerprint(params: OrderCreationParams): string {
  return shiprocketImmutablePayloadFingerprint(shiprocketIdentityPayload(params), params.codAmount, params.orderType);
}

export function shiprocketImmutablePayloadFingerprint(payload: Record<string, unknown>, codAmount: number, orderType: string): string {
  const immutable = Object.fromEntries(Object.entries(canonicalBookingPayload(payload)).filter(([key]) => key !== "order_id" && (!key.startsWith("billing_") || key === "billing_phone")));
  return createHash("sha256").update(JSON.stringify({ ...immutable, codAmount, orderType })).digest("hex");
}

export function shiprocketCustomerName(name: string) {
  const [first = "", ...rest] = name.trim().split(/\s+/);
  // Never invent a surname for a single-name customer. The optional field is
  // present explicitly, matching billing_last_name's existing empty handling.
  return { first, last: rest.join(" ") };
}

function shiprocketShippingFields(params: OrderCreationParams) {
  const name = shiprocketCustomerName(params.delivery.name);
  return {
    shipping_customer_name: name.first, shipping_last_name: name.last,
    shipping_phone: params.delivery.phone, shipping_email: params.delivery.email || "",
    shipping_address: params.delivery.addressLine1, shipping_address_2: params.delivery.addressLine2 || "",
    shipping_city: params.delivery.city, shipping_state: params.delivery.state,
    shipping_country: params.delivery.country || "India", shipping_pincode: params.delivery.pincode,
  };
}

export function shiprocketDeliveryPayload(params: OrderCreationParams, orderId: string) {
  return { order_id: Number(orderId), ...shiprocketShippingFields(params) };
}

/** Retain actionable validation field names without logging customer values or
 * credentials returned inside provider error messages. Scoped to Shiprocket.
 */
export function shiprocketValidationFields(body: unknown): string[] {
  if (!body || typeof body !== "object") return [];
  const errors = (body as { errors?: unknown }).errors;
  if (!errors || typeof errors !== "object" || Array.isArray(errors)) return [];
  return Object.keys(errors).filter((key) => /^(?:(?:billing|shipping)_[a-z_]+|order_items(?:\.\d+\.[a-z_]+)?|order_id|order_date|pickup_location|payment_method|partial_cod_collected|is_order_revamp|sub_total|total_discount|length|breadth|height|weight)$/.test(key)).slice(0, 20);
}

const normalizedText = (value: unknown) => String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
export function shiprocketDeliveryMatches(order: any, params: OrderCreationParams, originalPhoneUnchanged = false): boolean {
  const d = params.delivery;
  // Pending-order responses can mask the entire phone as xxxxxxxxxx. Only a
  // verified immutable baseline (which includes the original phone) permits
  // that representation; an actual different number never matches.
  const phoneMatches = normalizedText(order.customer_phone) === normalizedText(d.phone) ||
    (originalPhoneUnchanged && /^[xX*]+$/.test(String(order.customer_phone ?? "")) && String(order.customer_phone).length === String(d.phone).length);
  return phoneMatches && [[order.customer_name, d.name],
    [order.customer_address, d.addressLine1],
    [order.customer_city, d.city], [order.customer_state, d.state],
    [order.customer_country, d.country || "India"], [order.customer_pincode, d.pincode]]
    .every(([actual, expected]) => actual != null && normalizedText(actual) === normalizedText(expected)) &&
    normalizedText(order.customer_email) === normalizedText(d.email) &&
    normalizedText(order.customer_address_2) === normalizedText(d.addressLine2);
}

/** A mismatched retry must be tied to the exact order AND only one known shipment. */
export function shiprocketPendingOrder(body: any, orderId: string, shipmentId: string, reference: string): any | null {
  const order = body?.data ?? body;
  const shipments = Array.isArray(order?.shipments) ? order.shipments : order?.shipments ? [order.shipments] : [];
  if (String(order?.id) !== orderId || String(order?.channel_order_id) !== reference || shipments.length !== 1 ||
      String(shipments[0]?.id) !== shipmentId || String(shipments[0]?.order_id) !== orderId ||
      order?.last_mile_awb || shipments[0]?.awb || shipments[0]?.awb_code ||
      normalizedText(order?.status) !== "new" || normalizedText(shipments[0]?.status) !== "pending") return null;
  return order;
}

/** Read-back must also confirm merchandise, money and package did not change remotely. */
export function shiprocketPendingDetailsMatch(order: any, params: OrderCreationParams, allowLegacyInvoice = false): boolean {
  const shipment = Array.isArray(order.shipments) ? order.shipments[0] : order.shipments;
  const sameNumber = (actual: unknown, expected: number) => actual !== null && actual !== undefined && actual !== "" &&
    Number.isFinite(Number(actual)) && Math.abs(Number(actual) - expected) < 0.001;
  const products = Array.isArray(order.products) ? order.products : [];
  // The provider strips apostrophes/ampersands from display names. Stable SKU,
  // quantity and price are authoritative here; the original request's complete
  // name/SKU is still protected by the immutable fingerprint.
  const canonicalProducts = (rows: any[]) => rows.map((p) => JSON.stringify([
    String(p.sku || p.name), Number(p.units ?? p.quantity), Number(p.selling_price ?? p.price),
  ])).sort();
  const payment = shiprocketPaymentAmounts(params);
  const providerTotal = payment.partial ? payment.collectable : payment.invoice;
  return normalizedText(order.payment_method) === normalizedText(params.paymentType) &&
    (sameNumber(order.net_total, providerTotal) || (allowLegacyInvoice && sameNumber(order.net_total, payment.invoice))) &&
    sameNumber(shipment?.weight, params.weight / 1000) && sameNumber(shipment?.length, params.length) &&
    sameNumber(shipment?.breadth, params.breadth) && sameNumber(shipment?.height, params.height) &&
    JSON.stringify(canonicalProducts(products)) === JSON.stringify(canonicalProducts(shiprocketOrderPayload(params).order_items));
}

export function shiprocketFailureMessage(data: any): string {
  const values = [data?.response?.data?.awb_assign_error, data?.response?.data?.error, data?.response?.data?.message, data?.response?.message, data?.error, data?.message];
  return values.filter((v): v is string => typeof v === "string" && !!v.trim()).join("; ") || "AWB assignment failed";
}

export function isShiprocketFundingFailure(message: string): boolean {
  return /(?:wallet|balance|funds|recharge)/i.test(message) && /(?:insufficient|not sufficient|not enough|low|minimum|less than|below|recharge|required|at least|greater than)/i.test(message);
}

/** Only known shipment fields are accepted; never mistake an order id for an AWB. */
export function shiprocketShipmentState(body: any, shipmentId: string): { awb?: string; cancelled: boolean; valid: boolean; courierId?: string } {
  const data = body?.data ?? body;
  const id = data?.id ?? data?.shipment_id;
  const awb = data?.awb ?? data?.awb_code;
  const status = String(data?.status ?? data?.status_code ?? "");
  const courierId = data?.courier_id ?? data?.sr_courier_id;
  return { valid: String(id ?? "") === shipmentId, awb: awb ? String(awb) : undefined, cancelled: /cancel/i.test(status) || ["8", "16", "45"].includes(status), courierId: courierId != null ? String(courierId) : undefined };
}

export function findShiprocketCreatedOrder(body: any, reference: string): { orderId: string; shipmentId: string; orderData: unknown } | null {
  const rows = Array.isArray(body?.data) ? body.data : [];
  const matches = rows.filter((row: any) => String(row.channel_order_id ?? "") === reference);
  if (matches.length !== 1) return null;
  const order = matches[0];
  const shipments = Array.isArray(order.shipments) ? order.shipments : order.shipments?.id ? [order.shipments] : [];
  if (!order.id || shipments.length !== 1 || !shipments[0].id || /cancel/i.test(String(order.status ?? "")) || String(order.status_code) === "5") return null;
  const orderId = String(order.id), shipmentId = String(shipments[0].id);
  return { orderId, shipmentId, orderData: { order_id: orderId, shipment_id: shipmentId, recoveredByReference: reference } };
}
