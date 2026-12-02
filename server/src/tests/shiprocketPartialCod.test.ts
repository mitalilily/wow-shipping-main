import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { ShiprocketProvider } from "../services/providers/ShiprocketProvider.js";
import { axios } from "../services/providers/BaseProvider.js";
import { shiprocketOrderPayload, shiprocketIdentityPayload, shiprocketBookingFingerprint, shiprocketImmutableFingerprint, shiprocketImmutablePayloadFingerprint, shiprocketValidationFields } from "../services/providers/shiprocketBooking.js";
import { shiprocketCreateContractErrors } from "./fixtures/shiprocketCreateContract.js";
import { shiprocketPaymentAmounts, verifyShiprocketPartialPayment } from "../services/providers/shiprocketPayments.js";
import { partialCodDraftRepairPlan } from "../services/partialCodDraftRepair.js";
import type { OrderCreationParams } from "../types/provider.js";

const fixture = (): OrderCreationParams => ({ orderId: "QA-PARTIAL", orderDate: "2026-11-26", orderType: "B2C", paymentType: "cod",
  pickup: { nickname: "QA", contactName: "QA", phone: "9999999999", addressLine1: "QA", city: "Surat", state: "Gujarat", country: "India", pincode: "394101" },
  delivery: { name: "QA", phone: "9999999998", addressLine1: "QA", city: "Delhi", state: "Delhi", country: "India", pincode: "110001" },
  products: [{ name: "QA", sku: "QA", quantity: 1, unitPrice: 899 }], weight: 240, length: 10, breadth: 10, height: 10,
  orderAmount: 899, codAmount: 850, shippingCharges: 0, discount: 0, metaData: { courierId: 42 } });
const remote = (p: OrderCreationParams, paid: unknown = null, awb = "") => ({ id: 10, channel_order_id: p.orderId, total: p.codAmount, net_total: p.codAmount, status: "NEW",
  payment_method: "cod", partial_cod_collected: paid, shipments: { id: 20, order_id: 10, awb, status: "PENDING" } });

test("partial COD sends normal COD for exact remaining amount, preserving local invoice and products", () => {
  const p = fixture(), payload = shiprocketOrderPayload(p);
  assert.equal(payload.partial_cod_collected, undefined); assert.equal(payload.is_order_revamp, undefined);
  assert.equal(payload.sub_total, 850); assert.equal(p.orderAmount, 899); assert.equal(payload.order_items[0].selling_price, 899); assert.equal(payload.total_discount, 0);
  assert.deepEqual(shiprocketCreateContractErrors(payload), {});
  assert.equal(payload.billing_customer_name, p.delivery.name); assert.equal(payload.billing_phone, p.delivery.phone);
  assert.equal(shiprocketOrderPayload({ ...p, orderAmount: 1228.48, codAmount: 1126.72 }).sub_total, 1126.72);
  const charges = shiprocketOrderPayload({ ...p, shippingCharges: 99, discount: 20, codAmount: 930 });
  assert.equal(charges.sub_total, 930); assert.equal(charges.shipping_charges, 0); assert.equal(charges.total_discount, 0);
  for (const full of [{ ...p, codAmount: 899 }, { ...p, paymentType: "prepaid" as const, codAmount: 0 }]) {
    assert.equal("is_order_revamp" in shiprocketOrderPayload(full), false); assert.equal("partial_cod_collected" in shiprocketOrderPayload(full), false);
    assert.equal("shipping_address" in shiprocketOrderPayload(full), false);
    assert.deepEqual(shiprocketCreateContractErrors(shiprocketOrderPayload(full)), {});
  }
  for (const cod of [0, -1, 900, NaN, Infinity]) assert.throws(() => shiprocketPaymentAmounts({ ...p, codAmount: cod }));
});

test("revamp shipping mirrors preserve old checkpoint hashes and address-edit/phone/money guards", () => {
  const p = fixture(), payload = shiprocketIdentityPayload(p);
  const legacy = Object.fromEntries(Object.entries(payload).filter(([key]) => !key.startsWith("shipping_") || ["shipping_is_billing", "shipping_charges"].includes(key)));
  assert.equal(shiprocketBookingFingerprint(p), createHash("sha256").update(JSON.stringify({ ...legacy, order_id: undefined, courierId: 42, codAmount: 850, orderType: "B2C" })).digest("hex"));
  assert.equal(shiprocketImmutableFingerprint(p), shiprocketImmutablePayloadFingerprint(legacy, 850, "B2C"));
  const corrected = { ...p, delivery: { ...p.delivery, name: "Corrected", addressLine1: "Corrected address", addressLine2: "Landmark", city: "Mumbai", state: "Maharashtra", pincode: "400104", email: "qa@example.test" }, metaData: { courierId: 43 } };
  assert.notEqual(shiprocketBookingFingerprint(corrected), shiprocketBookingFingerprint(p));
  assert.equal(shiprocketImmutableFingerprint(corrected), shiprocketImmutableFingerprint(p));
  for (const changed of [{ ...p, delivery: { ...p.delivery, phone: "9999999997" } }, { ...p, codAmount: 849 }, { ...p, weight: 500 }, { ...p, products: [{ ...p.products[0], quantity: 2 }] }]) {
    assert.notEqual(shiprocketImmutableFingerprint(changed), shiprocketImmutableFingerprint(p));
  }
  assert.notEqual(shiprocketImmutablePayloadFingerprint({ ...payload, shipping_address: "Not the billing address" }, 850, "B2C"), shiprocketImmutableFingerprint(p));
  assert.ok(Object.keys(shiprocketCreateContractErrors(legacy)).includes("shipping_address"), "The previous payload must fail the independent contract");
});

test("validation diagnostics retain field names but not arbitrary provider values/secrets", () => {
  assert.deepEqual(shiprocketValidationFields({ errors: { shipping_address: ["Sensitive customer value"], "order_items.0.units": ["Invalid quantity"], partial_cod_collected: ["Invalid amount"], authorization: "secret", "unsafe\nkey": "secret" } }), ["shipping_address", "order_items.0.units", "partial_cod_collected"]);
  for (const body of [null, "oops", {}, { errors: ["secret"] }]) assert.deepEqual(shiprocketValidationFields(body), []);
});

test("normal-COD readback confirms remaining amount with no advance echo; rejects double subtraction and identity changes", () => {
  const p = fixture(), r = remote(p);
  assert.equal(verifyShiprocketPartialPayment(r, p, "10", "20")?.collectable, 850);
  assert.equal(verifyShiprocketPartialPayment({ ...r, partial_cod_collected: 0 }, p, "10", "20")?.mode, "normal_cod_collectable");
  for (const bad of [{ ...r, partial_cod_collected: 49 }, { ...r, partial_cod_collected: "" }, { ...r, partial_cod_collected: 50 },
    { ...r, partial_cod_value: 49 }, { ...r, total: 899, net_total: 899 }, { ...r, net_total: 899 }, { ...r, id: 11 }, { ...r, channel_order_id: "OTHER" }, { ...r, cod_amount: 899 },
    { ...r, payment_method: "prepaid" }, { ...r, status: "CANCELLED" }, { ...r, shipments: { ...r.shipments, awb: "EXISTING" } },
    { ...r, shipments: { ...r.shipments, id: 21 } }]) assert.equal(verifyShiprocketPartialPayment(bad, p, "10", "20"), null);
  assert.ok(verifyShiprocketPartialPayment(remote(p, null, "EXISTING"), p, "10", "20", "EXISTING"));
  assert.equal(verifyShiprocketPartialPayment({ ...r, total: 899, net_total: 899, partial_cod_collected: 49 }, p, "10", "20")?.mode, "legacy_partial_cod");
});

test("partial-COD verification failures/timeouts keep a single checkpointed shipment and never assign AWB", async () => {
  const get = axios.get, post = axios.post;
  const provider = new ShiprocketProvider({ id: "qa-partial", slug: "shiprocket", name: "QA", credentials: null, pollTracking: false });
  (provider as any).getToken = async () => "qa-only";
  provider.registerPickupAddress = async () => ({ success: true });
  const p = fixture(); let creates = 0, assigns = 0, paid: unknown = null, total = 899, readTimeout = false, existingAwb = "", verified = false;
  p.booking = { phase: "not_started", beforeCreate: async () => {}, created: async (orderId, shipmentId, orderData) => { Object.assign(p.booking!, { providerOrderId: orderId, shipmentId, orderData, phase: "awb_pending" }); }, beforeAssign: async () => { assert.ok(verified); } };
  axios.post = (async (url: string, body: any) => {
    if (url.includes("orders/create")) { creates++; assert.deepEqual(shiprocketCreateContractErrors(body), {}); assert.equal(body.sub_total, 850); assert.equal(body.partial_cod_collected, undefined); return { data: { order_id: 10, shipment_id: 20 } }; }
    assigns++; existingAwb = "QA20"; return { data: { response: { data: { awb_code: existingAwb } } } };
  }) as any;
  axios.get = (async (url: string) => {
    if (url.includes("orders/show")) { if (readTimeout) throw new Error("ETIMEDOUT verification"); verified = total === 850 && paid == null; return { data: { data: { ...remote(p, paid, existingAwb), total, net_total: total } } }; }
    return { data: { data: { id: 20, status: 11, awb: existingAwb, courier_id: 42 } } };
  }) as any;
  try {
    for (const value of [null, 0, 50]) { paid = value; const result = await provider.createOrder(p); assert.equal(result.paymentVerificationFailed, true); assert.equal(result.bookingState, "awb_pending"); }
    readTimeout = true; assert.equal((await provider.createOrder(p)).paymentVerificationFailed, true); readTimeout = false;
    assert.equal(creates, 1); assert.equal(assigns, 0);
    paid = null; total = 850; const result = await provider.createOrder(p); assert.equal(result.success, true); assert.equal(assigns, 1); assert.equal(creates, 1);
    assert.equal((result.rawResponse as any).paymentVerification.collectable, 850);
    assert.equal((await provider.createOrder(p)).success, true); assert.equal(assigns, 1);
    total = 899; assert.equal((await provider.createOrder(p)).success, false); assert.equal(assigns, 1);
  } finally { axios.get = get; axios.post = post; }
});

test("unbooked backfill preserves edits, refuses missing amounts and is idempotent", () => {
  const o = { status: "ready_to_ship", awb: null, declaredValue: "899", codAmount: "899", paymentMode: "cod", items: [], metadata: { audit: "preserve" } };
  const s = { id: "store-1", normalized: { paymentStatus: "partially_paid", totalAmount: 899, collectableAmount: 850 } };
  const plan = partialCodDraftRepairPlan(o, s); assert.ok(!("skip" in plan)); if ("skip" in plan) return;
  assert.equal(plan.cod, 850); assert.equal(plan.metadata.audit, "preserve"); assert.equal(plan.metadata.partialCodSnapshot.paid, 49);
  assert.equal(partialCodDraftRepairPlan({ ...o, codAmount: "850", metadata: plan.metadata }, s).changed, false);
  const reordered = JSON.parse(JSON.stringify(plan.metadata));
  reordered.partialCodSnapshot = Object.fromEntries(Object.entries(reordered.partialCodSnapshot).reverse());
  assert.equal(partialCodDraftRepairPlan({ ...o, codAmount: "850", metadata: reordered }, s).changed, false);
  assert.equal(partialCodDraftRepairPlan({ ...o, awb: "AWB" }, s).skip, "not_unbooked");
  assert.equal(partialCodDraftRepairPlan({ ...o, declaredValue: "999" }, s).skip, "seller_edits_or_store_mismatch");
  assert.equal(partialCodDraftRepairPlan({ ...o, metadata: { financialSnapshot: { total: 899, cod: 800 } } }, s).skip, "seller_financial_snapshot");
  assert.equal(partialCodDraftRepairPlan(o, { ...s, normalized: { ...s.normalized, collectableAmount: null } }).skip, "missing_or_invalid_store_split");
});
