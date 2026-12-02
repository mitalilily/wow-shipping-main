import assert from "node:assert/strict";
import test from "node:test";
import { ShiprocketProvider } from "../services/providers/ShiprocketProvider.js";
import { axios } from "../services/providers/BaseProvider.js";
import { shiprocketImmutableFingerprint, shiprocketFailureMessage, shiprocketOrderPayload, shiprocketDeliveryMatches } from "../services/providers/shiprocketBooking.js";
import { draftMetadataForUpdate, type DraftOrderInput } from "../services/orderDraft.js";
import type { OrderCreationParams } from "../types/provider.js";

const fixture = (): OrderCreationParams => ({ orderId: "WOWO-QA-RECOVERY", orderType: "B2C", paymentType: "prepaid", orderDate: "2026-11-13",
  pickup: { nickname: "QA", contactName: "QA", phone: "9999999999", addressLine1: "QA", city: "Surat", state: "Gujarat", country: "India", pincode: "394101" },
  delivery: { name: "QA", phone: "9999999998", email: "qa@example.test", addressLine1: "Corrected address", city: "Mumbai", state: "Maharashtra", country: "India", pincode: "400104" },
  weight: 240, length: 10, breadth: 10, height: 10, products: [{ name: "QA Men's & Shirt", sku: "QA", quantity: 1, unitPrice: 1149 }], orderAmount: 976.65, codAmount: 0, shippingCharges: 0, discount: 0, metaData: { courierId: 367 } });

test("Only address/contact and courier are excluded from pending immutable guard", () => {
  const p = fixture(), hash = shiprocketImmutableFingerprint(p);
  assert.equal(shiprocketImmutableFingerprint({ ...p, delivery: { ...p.delivery, addressLine1: "New address", city: "Delhi" }, metaData: { courierId: 785 } }), hash);
  for (const extra of [{ orderAmount: 1149 }, { codAmount: 1149 }, { weight: 500 }, { length: 20 },
    { delivery: { ...p.delivery, phone: "9999999997" } },
    { orderDate: "2026-11-14" }, { products: [{ ...p.products[0], quantity: 2 }] }, { pickup: { ...p.pickup, nickname: "Other pickup" } }]) {
    assert.notEqual(shiprocketImmutableFingerprint({ ...p, ...extra }), hash);
  }
  assert.throws(() => shiprocketImmutableFingerprint({ ...p, paymentType: "cod" }), /COD amount/);
  assert.notEqual(shiprocketImmutableFingerprint({ ...p, paymentType: "cod", codAmount: p.orderAmount }), hash);
  assert.equal(shiprocketFailureMessage({ response: { data: { awb_assign_error: "Invalid Customer Address" } } }), "Invalid Customer Address");
});

test("Address-only saves preserve Shopify discount, totals and server audit metadata", () => {
  const p = fixture();
  const input: DraftOrderInput = { userId: "QA", orderId: "QA", orderType: "B2C", products: p.products, orderAmount: 976.65, codAmount: 0, address: "Corrected" };
  const metadata = { source: { platform: "shopify" }, storeOrder: { subtotal: 976.65, discountAmount: 172.35, totalAmount: 976.65 }, discount: 172.35, discountIncludedInTotal: true, bookingDiscount: 0, audit: { keep: true } };
  const existing = { metadata, declaredValue: "976.65", codAmount: "0", items: p.products };
  const saved = draftMetadataForUpdate(existing, input);
  assert.deepEqual(saved.storeOrder, metadata.storeOrder); assert.equal(saved.discount, 172.35); assert.equal(saved.discountIncludedInTotal, true); assert.deepEqual(saved.audit, { keep: true }); assert.equal(saved.financialSnapshot, undefined);
  const snapshot = { total: 976.65, cod: 0, productSubtotal: 1149 };
  assert.deepEqual(draftMetadataForUpdate({ ...existing, metadata: { ...metadata, financialSnapshot: snapshot } }, input).financialSnapshot, snapshot);
  const edited = draftMetadataForUpdate(existing, { ...input, orderAmount: 900, products: [{ ...p.products[0], unitPrice: 900 }] });
  assert.equal((edited.financialSnapshot as any).total, 900); assert.equal((edited.financialSnapshot as any).productSubtotal, 900);
});

test("Pending corrections verify remote state/read-back before assignment; reject/timeout/AWB are fail-closed", async () => {
  const originalGet = axios.get, originalPost = axios.post;
  const provider = new ShiprocketProvider({ id: "qa", slug: "shiprocket", name: "QA", credentials: null, pollTracking: false });
  (provider as any).getToken = async () => "qa-only";
  let updates = 0, assigns = 0, confirms = 0, awb = "", reject = false, timeout = false, ineffective = false, corruptMoney = false, wrongIdentity = false;
  const p = fixture();
  let address = "Old address";
  p.booking = { phase: "awb_requested", providerOrderId: "10", shipmentId: "20", recoveryRequired: true,
    immutableFingerprint: shiprocketImmutableFingerprint(p),
    beforeCreate: async () => { throw new Error("Must not create"); }, created: async () => { throw new Error("Must not recreate"); },
    recovered: async () => { confirms++; }, beforeAssign: async () => { assert.ok(confirms); } };
  const remoteOrder = () => ({ id: wrongIdentity ? 11 : 10, channel_order_id: p.orderId, status: "NEW", payment_method: "prepaid", net_total: corruptMoney ? 1149 : 976.65,
    customer_name: p.delivery.name, customer_phone: "xxxxxxxxxx", customer_email: p.delivery.email, customer_address: address, customer_address_2: "", customer_city: p.delivery.city,
    customer_state: p.delivery.state, customer_country: p.delivery.country, customer_pincode: p.delivery.pincode,
    products: shiprocketOrderPayload(p).order_items.map(item => ({ ...item, name: item.name.replace(/['&]/g, "") })), shipments: { id: 20, order_id: 10, awb, status: "PENDING", weight: .24, length: 10, breadth: 10, height: 10 } });
  axios.get = (async (url: string) => ({ data: { data: url.includes("orders/show") ? remoteOrder() : { id: 20, order_id: 10, awb, status: "NEW", courier_id: 367 } } })) as any;
  axios.post = (async (url: string, body: any) => {
    if (url.endsWith("orders/address/update")) {
      updates++; assert.equal(body.order_id, 10); assert.equal(body.shipping_address, p.delivery.addressLine1);
      if (reject) throw Object.assign(new Error("Address correction not allowed"), { response: { status: 422, data: { message: "Address correction not allowed" } } });
      if (!ineffective) address = body.shipping_address;
      if (timeout) throw new Error("ETIMEDOUT address");
      return { data: { success: true } };
    }
    assert.ok(url.includes("assign/awb"), "No create/cancel endpoint allowed"); assigns++; return { data: { response: { data: { awb_code: "QA20" } } } };
  }) as any;
  try {
    assert.equal(shiprocketDeliveryMatches({ ...remoteOrder(), customer_address: p.delivery.addressLine1 }, p), false, "Masked phone needs explicit original baseline proof");
    assert.equal(shiprocketDeliveryMatches({ ...remoteOrder(), customer_address: p.delivery.addressLine1 }, p, true), true);
    assert.equal(shiprocketDeliveryMatches({ ...remoteOrder(), customer_address: p.delivery.addressLine1, customer_phone: "9999999997" }, p, true), false, "Different unmasked phone must never pass");
    assert.equal((await provider.correctPendingDelivery({ ...p, delivery: { ...p.delivery, phone: "9999999997" } }, "10", "20", p.booking.immutableFingerprint!)).success, false);
    reject = true; assert.equal((await provider.createOrder(p)).bookingState, "awb_pending"); assert.equal(assigns, 0); assert.equal(confirms, 0);
    reject = false; ineffective = true; assert.equal((await provider.createOrder(p)).success, false); assert.equal(assigns, 0); assert.equal(confirms, 0);
    ineffective = false; timeout = true; assert.equal((await provider.createOrder(p)).bookingState, "unknown"); assert.equal(assigns, 0); assert.equal(confirms, 0);
    const beforeRetry = updates; timeout = false;
    assert.equal((await provider.createOrder(p)).awb, "QA20"); assert.equal(updates, beforeRetry, "Applied-but-timeout address must be read back, not reposted"); assert.equal(assigns, 1); assert.equal(confirms, 1);
    awb = "EXISTING"; assert.equal((await provider.createOrder(p)).bookingState, "unknown"); assert.equal(assigns, 1); assert.equal(updates, beforeRetry);
    awb = ""; corruptMoney = true; assert.equal((await provider.createOrder(p)).success, false); assert.equal(assigns, 1); corruptMoney = false;
    wrongIdentity = true; assert.equal((await provider.createOrder(p)).success, false); assert.equal(assigns, 1); wrongIdentity = false;
    // Courier-only edit: verify existing address, don't send an address POST.
    p.metaData = { courierId: 785 }; assert.equal((await provider.createOrder(p)).awb, "QA20"); assert.equal(updates, beforeRetry); assert.equal(assigns, 2);
  } finally { axios.get = originalGet; axios.post = originalPost; }
});
