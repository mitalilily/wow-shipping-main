import test from "node:test";
import assert from "node:assert/strict";
import { ShiprocketProvider } from "../services/providers/ShiprocketProvider.js";
import { axios } from "../services/providers/BaseProvider.js";
import { shiprocketImmutableFingerprint, shiprocketOrderPayload } from "../services/providers/shiprocketBooking.js";
import { shiprocketPaymentSnapshot } from "../services/providers/shiprocketPayments.js";
import { collectableCodBackfillPlan } from "../services/collectableCodBackfill.js";
import type { OrderCreationParams } from "../types/provider.js";
import { labelMoney } from "../services/documents/labelGenerator.js";

const fixture = (): OrderCreationParams => ({ orderId: "QA-NET", orderDate: "2026-11-26", orderType: "B2C", paymentType: "cod",
  pickup: { nickname: "QA", contactName: "QA", phone: "9999999999", addressLine1: "QA", city: "Surat", state: "Gujarat", country: "India", pincode: "394101" },
  delivery: { name: "QA Buyer", phone: "9999999998", addressLine1: "QA", city: "Delhi", state: "Delhi", country: "India", pincode: "110001" },
  products: [{ name: "QA", sku: "QA", quantity: 1, unitPrice: 899 }], weight: 240, length: 10, breadth: 10, height: 10,
  orderAmount: 899, codAmount: 850, shippingCharges: 0, discount: 0 });

test("dynamic paid/remaining audit and idempotent unbooked-only backfill preserve invoice and edits", () => {
  const p = fixture(); assert.deepEqual(shiprocketPaymentSnapshot(p), { version: 2, mode: "normal_cod_collectable", originalOrderTotal: 899,
    invoice: 899, collectable: 850, paid: 49, partial: true, providerTotal: 850, buyerShipping: 0, merchandiseDiscount: 0 });
  const decimal = shiprocketPaymentSnapshot({ ...p, orderAmount: 1228.48, codAmount: 1126.72 });
  assert.equal(decimal.paid, 101.76); assert.equal(decimal.providerTotal, 1126.72);
  assert.equal(labelMoney(decimal.providerTotal), "1126.72"); assert.equal(labelMoney(899), "899");
  assert.equal(shiprocketPaymentSnapshot({ ...p, paymentType: "prepaid", codAmount: 0 }).paid, 899);
  const o = { status: "ready_to_ship", paymentMode: "cod", declaredValue: "899", codAmount: "850", metadata: { audit: "keep" } };
  const plan = collectableCodBackfillPlan(o); assert.ok(!("skip" in plan)); if ("skip" in plan) return;
  assert.equal(plan.metadata.financialSnapshot.paid, 49); assert.equal(plan.metadata.audit, "keep");
  assert.equal(collectableCodBackfillPlan({ ...o, metadata: JSON.parse(JSON.stringify(plan.metadata)) }).changed, false);
  for (const invalid of [{ ...o, awb: "AWB" }, { ...o, deletedAt: new Date() }, { ...o, status: "booked" },
    { ...o, codAmount: "0" }, { ...o, codAmount: null }, { ...o, metadata: { financialSnapshot: { total: 899, cod: 800 } } }]) {
    assert.ok("skip" in collectableCodBackfillPlan(invalid));
  }
});

test("legacy pending migration is in-place, dry-run first, idempotent after applied timeout, and never books", async () => {
  const originalGet = axios.get, originalPost = axios.post, p = fixture();
  const provider = new ShiprocketProvider({ id: "qa-net", slug: "shiprocket", name: "QA", credentials: null, pollTracking: false });
  (provider as any).getToken = async () => "QA";
  let total = 899, updates = 0, awb = "", timeout = false, differentProduct = false;
  axios.get = (async (url: string) => url.includes("orders/show") ? { data: { data: {
    id: 10, channel_order_id: p.orderId, status: "NEW", total, net_total: total, payment_method: "cod", partial_cod_collected: null,
    customer_name: p.delivery.name, customer_phone: "xxxxxxxxxx", customer_email: "", customer_address: p.delivery.addressLine1,
    customer_address_2: "", customer_city: p.delivery.city, customer_state: p.delivery.state, customer_country: "India", customer_pincode: p.delivery.pincode,
    products: differentProduct ? [{ sku: "OTHER", units: 1, selling_price: 899 }] : shiprocketOrderPayload(p).order_items,
    shipments: { id: 20, order_id: 10, awb, status: "PENDING", weight: 0.24, length: 10, breadth: 10, height: 10 },
  } } } : { data: { data: { id: 20, order_id: 10, awb, status: 11 } } }) as any;
  axios.post = (async (url: string, body: any) => {
    assert.ok(url.endsWith("orders/update/adhoc"), "No create/AWB/pickup/cancel endpoint is allowed");
    assert.equal(body.order_id, p.orderId); assert.equal(body.sub_total, 850); assert.equal(body.order_items[0].selling_price, 899);
    assert.equal(body.partial_cod_collected, undefined); updates++; total = 850;
    if (timeout) throw new Error("ETIMEDOUT update applied"); return { data: { success: true } };
  }) as any;
  const fingerprint = shiprocketImmutableFingerprint(p);
  try {
    assert.equal((await provider.repairPendingCollectable(p, "10", "20", fingerprint)).action, "would_update"); assert.equal(updates, 0);
    awb = "ALREADY-ASSIGNED"; assert.equal((await provider.repairPendingCollectable(p, "10", "20", fingerprint, true)).success, false); assert.equal(updates, 0); awb = "";
    differentProduct = true; assert.equal((await provider.repairPendingCollectable(p, "10", "20", fingerprint, true)).success, false); differentProduct = false;
    assert.equal((await provider.repairPendingCollectable({ ...p, codAmount: 800 }, "10", "20", fingerprint, true)).success, false);
    timeout = true; await assert.rejects(() => provider.repairPendingCollectable(p, "10", "20", fingerprint, true), /ETIMEDOUT/); assert.equal(updates, 1);
    const recovered = await provider.repairPendingCollectable(p, "10", "20", fingerprint, true);
    assert.equal(recovered.success, true); assert.equal(recovered.action, "unchanged"); assert.equal(updates, 1);
    total = 899; timeout = false;
    const result = await provider.repairPendingCollectable(p, "10", "20", fingerprint, true); assert.equal(result.action, "updated");
    assert.equal("verification" in result && result.verification?.collectable, 850);
  } finally { axios.get = originalGet; axios.post = originalPost; }
});
