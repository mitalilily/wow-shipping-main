import assert from "node:assert/strict";
import test from "node:test";
import { ShiprocketProvider } from "../services/providers/ShiprocketProvider.js";
import { axios } from "../services/providers/BaseProvider.js";
import { shiprocketOrderPayload, shiprocketBookingFingerprint, shiprocketShipmentState, shiprocketFailureMessage, isShiprocketFundingFailure, findShiprocketCreatedOrder } from "../services/providers/shiprocketBooking.js";
import type { OrderCreationParams } from "../types/provider.js";

export function bookingFixture(): OrderCreationParams {
  return { orderId: "WOWO-QA-1", orderType: "B2C", paymentType: "cod", orderDate: "2026-11-12", pickup: { nickname: "QA", contactName: "QA", phone: "9999999999", addressLine1: "QA", city: "Surat", state: "Gujarat", country: "India", pincode: "394101" }, delivery: { name: "QA Buyer", phone: "9999999998", addressLine1: "QA", city: "Delhi", state: "Delhi", country: "India", pincode: "110001" }, weight: 500, length: 10, breadth: 10, height: 10, products: [{ name: "QA Item", unitPrice: 899, quantity: 1 }], orderAmount: 899, codAmount: 899, shippingCharges: 0, metaData: { courierId: 42 } };
}

test("Shiprocket request/fingerprint preserves original pricing and detects changed shipment/courier", () => {
  const p = bookingFixture(), payload = shiprocketOrderPayload(p);
  assert.deepEqual(payload, { order_id: "WOWO-QA-1", order_date: "2026-11-12", pickup_location: "QA",
    billing_customer_name: "QA Buyer", billing_last_name: "", billing_address: "QA", billing_address_2: "", billing_city: "Delhi", billing_pincode: "110001",
    billing_state: "Delhi", billing_country: "India", billing_email: "", billing_phone: "9999999998", shipping_is_billing: true,
    order_items: [{ name: "QA Item", sku: "QA Item", units: 1, selling_price: 899, hsn: "", tax: "" }], payment_method: "COD",
    shipping_charges: 0, total_discount: 0, sub_total: 899, length: 10, breadth: 10, height: 10, weight: 0.5 });
  assert.equal(payload.weight, 0.5); assert.equal(payload.sub_total, 899); assert.equal(payload.shipping_charges, 0);
  assert.equal(shiprocketBookingFingerprint(p), shiprocketBookingFingerprint({ ...p, orderId: "RETRY-CANDIDATE" }));
  for (const changed of [{ ...p, orderAmount: 900 }, { ...p, weight: 1000 }, { ...p, metaData: { courierId: 43 } }, { ...p, delivery: { ...p.delivery, addressLine1: "Changed" } }]) assert.notEqual(shiprocketBookingFingerprint(changed), shiprocketBookingFingerprint(p));
  assert.equal(isShiprocketFundingFailure(shiprocketFailureMessage({ response: { data: { error: "Your wallet balance is less than the minimum amount of Rs. 100" } } })), true);
  assert.equal(isShiprocketFundingFailure("Wallet balance is not sufficient"), true);
  assert.equal(isShiprocketFundingFailure("Invalid customer address"), false);
  assert.deepEqual(shiprocketShipmentState({ data: { id: 20, awb: "AWB", status: 7 } }, "20"), { valid: true, awb: "AWB", cancelled: false, courierId: undefined });
  assert.equal(shiprocketShipmentState({ data: { id: 21 } }, "20").valid, false);
  assert.equal(shiprocketShipmentState({ data: { id: 20, sr_courier_id: 42, status: 11 } }, "20").courierId, "42");
  assert.equal(findShiprocketCreatedOrder({ data: [{ id: 10, channel_order_id: "OTHER", shipments: [{ id: 20 }] }] }, p.orderId), null);
  assert.equal(findShiprocketCreatedOrder({ data: [{ id: 10, channel_order_id: p.orderId, shipments: [{ id: 20 }, { id: 21 }] }] }, p.orderId), null);
});

test("Shiprocket checkpoints precede AWB; funded retry reuses shipment and reconciles existing AWB", async () => {
  const originalPost = axios.post, originalGet = axios.get;
  const provider = new ShiprocketProvider({ id: "qa", slug: "shiprocket", name: "QA", credentials: null, pollTracking: false });
  (provider as any).getToken = async () => "qa-token";
  provider.registerPickupAddress = async () => ({ success: true });
  const p = bookingFixture();
  let phase = "not_started", creates = 0, assigns = 0, reads = 0, funded = false, remoteAwb = "";
  p.booking = { phase, beforeCreate: async () => { phase = "create_requested"; }, created: async (orderId, shipmentId, orderData) => { assert.equal(orderId, "10"); assert.equal(shipmentId, "20"); phase = "awb_pending"; Object.assign(p.booking!, { providerOrderId: orderId, shipmentId, orderData }); }, beforeAssign: async () => { assert.equal(phase, "awb_pending"); phase = "awb_requested"; } };
  axios.post = (async (url: string, body: any) => {
    if (url.includes("orders/create")) { creates++; assert.equal(phase, "create_requested"); return { data: { order_id: 10, shipment_id: 20 } }; }
    assert.equal(body.shipment_id, "20"); assert.equal(body.courier_id, 42); assigns++;
    return { data: funded ? { response: { data: { awb_code: "AWB20" } } } : { response: { data: { error: "Insufficient wallet balance" } } } };
  }) as any;
  axios.get = (async () => { reads++; phase = "awb_pending"; return { data: { data: { id: 20, awb: remoteAwb, status: "NEW", courier_id: 42 } } }; }) as any;
  try {
    const first = await provider.createOrder(p);
    assert.equal(first.success, false); assert.equal(first.fundingBlocked, true); assert.equal(first.bookingState, "awb_pending");
    assert.equal(first.shipmentId, "20"); assert.equal(creates, 1);
    funded = true; p.booking.phase = "awb_requested";
    const second = await provider.createOrder(p);
    assert.equal(second.awb, "AWB20"); assert.equal(creates, 1); assert.equal(assigns, 2); assert.equal(reads, 1);
    remoteAwb = "AWB20";
    assert.equal((await provider.createOrder(p)).awb, "AWB20"); assert.equal(assigns, 2);
    p.booking.created = async () => { throw new Error("Database unavailable"); }; delete p.booking.shipmentId; p.booking.phase = "not_started";
    const failedCheckpoint = await provider.createOrder(p);
    assert.equal(failedCheckpoint.bookingState, "unknown"); assert.equal(assigns, 2, "No AWB call before a durable created checkpoint");
    axios.post = (async () => { throw Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }); }) as any;
    assert.equal((await provider.createOrder(p)).bookingState, "unknown");
  } finally { axios.post = originalPost; axios.get = originalGet; }
});

test("Unknown create is reconciled by exact reference, never recreated blindly", async () => {
  const originalPost = axios.post, originalGet = axios.get;
  const provider = new ShiprocketProvider({ id: "qa", slug: "shiprocket", name: "QA", credentials: null, pollTracking: false });
  (provider as any).getToken = async () => "qa-token";
  const p = bookingFixture(); let createCalls = 0, recovered = false, matches = false;
  p.booking = { phase: "create_requested", beforeCreate: async () => { createCalls++; }, created: async () => { recovered = true; }, beforeAssign: async () => {} };
  axios.get = (async (url: string, config: any) => {
    if (url.endsWith("/orders")) { assert.equal(config.params.filter, p.orderId); return { data: { data: matches ? [{ id: 10, channel_order_id: p.orderId, shipments: [{ id: 20 }] }] : [] } }; }
    return { data: { data: { id: 20, status: "NEW", awb: "AWB20", courier_id: 42 } } };
  }) as any;
  axios.post = (async () => { throw new Error("No POST expected"); }) as any;
  try {
    assert.equal((await provider.createOrder(p)).bookingState, "unknown"); assert.equal(createCalls, 0);
    matches = true; assert.equal((await provider.createOrder(p)).awb, "AWB20"); assert.equal(recovered, true); assert.equal(createCalls, 0);
    (provider as any).getToken = async () => null;
    assert.equal((await provider.createOrder(p)).bookingState, "unknown", "Expired auth must not reset an ambiguous create into a fresh booking");
  } finally { axios.post = originalPost; axios.get = originalGet; }
});

test("a returned AWB cannot override an explicit failed/mismatched assignment response", async () => {
  const post = axios.post;
  const provider = new ShiprocketProvider({ id: "qa-conflict", slug: "shiprocket", name: "QA", credentials: null, pollTracking: false });
  (provider as any).getToken = async () => "qa-only"; provider.registerPickupAddress = async () => ({ success: true });
  let raw: any;
  axios.post = (async (url: string) => ({ data: url.includes("orders/create") ? { order_id: 10, shipment_id: 20 } : raw })) as any;
  try {
    for (const r of [
      { awb_assign_status: 0, response: { data: { awb_code: "CONFLICT" } } },
      { awb_assign_status: 1, response: { data: { awb_code: "CONFLICT", awb_assign_error: "Assignment rejected" } } },
      { awb_assign_status: 1, response: { data: { awb_code: "CONFLICT", shipment_id: 21 } } },
      { awb_assign_status: 1, response: { data: { awb_code: "CONFLICT", courier_company_id: 43 } } },
    ]) { raw = r; const result = await provider.createOrder(bookingFixture()); assert.equal(result.success, false); assert.equal(result.bookingState, "unknown"); }
    raw = { awb_assign_status: 1, response: { data: { awb_code: "VALID", shipment_id: 20, courier_company_id: 42 } } };
    assert.equal((await provider.createOrder(bookingFixture())).success, true);
  } finally { axios.post = post; }
});
