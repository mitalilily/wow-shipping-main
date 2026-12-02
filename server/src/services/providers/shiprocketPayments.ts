import type { OrderCreationParams } from "../../types/provider.js";

const cents = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};

/** Seller invoice and courier collection are distinct. Keep the original
 * invoice locally; the Shiprocket adapter sends the remaining COD as normal COD.
 */
type PaymentInput = Pick<OrderCreationParams, "orderAmount" | "codAmount" | "paymentType" | "shippingCharges" | "discount">;
export function shiprocketPaymentAmounts(params: PaymentInput) {
  const subtotal = cents(params.orderAmount), shipping = cents(params.shippingCharges ?? 0), discount = cents(params.discount ?? 0);
  if (subtotal === null || shipping === null || discount === null) throw new Error("Invalid shipment payment amounts");
  const invoice = subtotal + shipping - discount;
  if (invoice <= 0) throw new Error("Shipment invoice amount must be greater than zero");
  if (params.paymentType !== "cod") return { invoice: invoice / 100, collectable: 0, paid: invoice / 100, partial: false };
  const cod = cents(params.codAmount);
  if (cod === null || cod <= 0 || cod > invoice) throw new Error("COD amount must be greater than zero and cannot exceed the shipment invoice amount");
  const paid = invoice - cod;
  return { invoice: invoice / 100, collectable: cod / 100, paid: paid / 100, partial: paid > 0 };
}

export function shiprocketPaymentSnapshot(params: PaymentInput) {
  const payment = shiprocketPaymentAmounts(params);
  return { version: 2, mode: payment.partial ? "normal_cod_collectable" : params.paymentType,
    originalOrderTotal: params.orderAmount, ...payment,
    providerTotal: payment.partial ? payment.collectable : payment.invoice,
    buyerShipping: params.shippingCharges ?? 0, merchandiseDiscount: params.discount ?? 0 };
}

/** Verify the remaining collection, not an optional advance echo. A nonzero
 * remote advance with an already-reduced total is rejected (double subtraction).
 * Verified legacy partial orders remain resumable without rewriting them.
 */
export function verifyShiprocketPartialPayment(order: any, params: OrderCreationParams, orderId: string, shipmentId: string, awb?: string) {
  const expected = shiprocketPaymentAmounts(params);
  if (!expected.partial) throw new Error("Partial payment verification requested for a non-partial order");
  const shipments = Array.isArray(order?.shipments) ? order.shipments : order?.shipments ? [order.shipments] : [];
  const shipment = shipments[0];
  if (String(order?.id) !== orderId || String(order?.channel_order_id) !== params.orderId || shipments.length !== 1 ||
      String(shipment?.id) !== shipmentId || String(shipment?.order_id) !== orderId ||
      String(shipment?.awb ?? shipment?.awb_code ?? "") !== (awb ?? "") ||
      String(order?.payment_method ?? "").toLowerCase() !== "cod") return null;
  if (!awb && (String(order?.status ?? "").toLowerCase() !== "new" ||
      !["pending", "11"].includes(String(shipment?.status ?? "").toLowerCase()) || order?.last_mile_awb)) return null;
  const total = cents(order.total ?? order.net_total), paid = cents(order.partial_cod_collected);
  if (total === null || (order.net_total != null && cents(order.net_total) !== total)) return null;
  const direct = total === cents(expected.collectable) && (order.partial_cod_collected == null || paid === 0) &&
    (order.partial_cod_value == null || cents(order.partial_cod_value) === 0);
  const legacy = total === cents(expected.invoice) && paid !== null && paid === cents(expected.paid) && total - paid === cents(expected.collectable);
  if (!direct && !legacy) return null;
  // If the provider also exposes a named collectable field, it must agree.
  for (const key of ["cod_amount", "collectable_amount"]) {
    if (order[key] != null && cents(order[key]) !== cents(expected.collectable)) return null;
  }
  return { version: 2, mode: direct ? "normal_cod_collectable" : "legacy_partial_cod", providerTotal: total / 100,
    invoice: expected.invoice, paid: expected.paid, collectable: expected.collectable,
    providerOrderId: orderId, shipmentId, verifiedAt: new Date().toISOString(), source: "orders/show" };
}
