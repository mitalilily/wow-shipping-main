import assert from "node:assert/strict";
import test from "node:test";
import type { CreateOrderInput } from "../services/orderCreation.js";
import { validateBookingInput, validateShiprocketAddress } from "../services/bookingValidation.js";
import { assertBookingQuote } from "../services/bookingRate.js";
import { configuredB2cRate } from "../services/configuredB2cRate.js";
import { shiprocketCustomerName, shiprocketOrderPayload, shiprocketIdentityPayload, shiprocketBookingFingerprint, shiprocketImmutableFingerprint, shiprocketImmutablePayloadFingerprint } from "../services/providers/shiprocketBooking.js";
import { createHash } from "node:crypto";

const input = (): CreateOrderInput => ({ userId: "QA", orderId: "QA", orderDate: "2026-11-26", orderType: "B2C", paymentType: "cod", buyerName: "QA Buyer", buyerPhone: "9999999998", address: "QA address", city: "Delhi", state: "Delhi", pincode: "110001", weight: 240, length: 10, breadth: 10, height: 10, chargeableWeight: 240, products: [{ name: "QA", quantity: 1, unitPrice: 899 }], orderAmount: 899, codAmount: 850, courierId: "QA", pickupAddressId: "QA", preferredPickupDate: "2026-11-26", preferredPickupTime: "10:00", rate: { forward: 99, rto: 50, freightCharge: 99, codCharges: 0, otherCharges: 0, totalCharge: 99, zone: "ROI" } });

test("shared service validation rejects incomplete or corrupt data regardless of UI/bulk route", () => {
  for (const extra of [{ buyerPhone: "123" }, { pincode: "123" }, { city: "" }, { weight: 0 }, { height: NaN }, { codAmount: 900 }, { codAmount: -1 }, { paymentType: "prepaid" as const }, { buyerEmail: "not-email" }, { orderDate: "garbage" }, { products: [] }, { products: [{ name: "QA", quantity: 1.5, unitPrice: 899 }] }, { products: [{ name: "QA", quantity: 1, unitPrice: -1 }] }]) assert.throws(() => validateBookingInput({ ...input(), ...extra }));
  for (const p of [input(), { ...input(), codAmount: 899 }, { ...input(), paymentType: "prepaid" as const, codAmount: 0 }]) assert.doesNotThrow(() => validateBookingInput(p));
  assert.throws(() => validateShiprocketAddress({ ...input(), city: "x".repeat(31) }));
  assert.throws(() => validateShiprocketAddress({ ...input(), address: "x".repeat(100), address2: "y".repeat(91) }));
});

test("authoritative quote detects tampered, stale, zone or component changes; all money compared in paise", () => {
  const r = input().rate;
  for (const k of ["forward", "rto", "codCharges", "freightCharge", "otherCharges", "totalCharge"] as const) assert.throws(() => assertBookingQuote({ ...r, [k]: r[k] + 1 }, r), /Refresh courier rates/);
  assert.throws(() => assertBookingQuote({ ...r, totalCharge: 0 }, r));
  assert.throws(() => assertBookingQuote({ ...r, zone: "OTHER" }, r));
  assert.doesNotThrow(() => assertBookingQuote({ ...r, totalCharge: 99.0000000001 }, r));
  const card = { weightSlabs: [{ minWeight: 0, maxWeight: 500 }, { minWeight: 501, maxWeight: null }], zoneRates: [{ zone: "ROI", slabRates: [{ forward: 99, rto: 50, codCharges: 10, codPercent: 2 }, { forward: 150, rto: 80, codCharges: 10, codPercent: 2 }] }], otherCharges: "5" } as any;
  assert.equal(configuredB2cRate(card, { id: "QA", code: "ROI" }, 240, "cod", 899)!.rate.totalCharge, 131.98);
  assert.equal(configuredB2cRate(card, { id: "QA", code: "ROI" }, 240, "prepaid", 899)!.rate.totalCharge, 104);
  assert.equal(configuredB2cRate(card, { id: "QA", code: "ROI" }, 501, "prepaid", 899)!.rate.totalCharge, 155);
  assert.equal(configuredB2cRate(card, { id: "QA", code: "OTHER" }, 240, "cod", 899), null);
});

test("explicit real first/last names preserve old full-name checkpoints; single names are not fabricated", () => {
  assert.deepEqual(shiprocketCustomerName("Rajendra Singh Patil"), { first: "Rajendra", last: "Singh Patil" });
  assert.deepEqual(shiprocketCustomerName("Madonna"), { first: "Madonna", last: "" });
  const p: any = { orderId: "QA", orderType: "B2C", orderDate: "2026-11-26", paymentType: "cod", pickup: { nickname: "QA" }, delivery: { name: "Rajendra Singh Patil", phone: "9999999998", addressLine1: "QA", city: "Delhi", state: "Delhi", pincode: "110001" }, products: input().products, weight: 240, length: 10, breadth: 10, height: 10, orderAmount: 899, codAmount: 850, metaData: { courierId: 42 } };
  const wire = shiprocketOrderPayload(p); assert.equal(wire.billing_customer_name, p.delivery.name); assert.equal(wire.sub_total, 850);
  const body = shiprocketIdentityPayload(p);
  assert.equal(body.shipping_customer_name, "Rajendra"); assert.equal(body.shipping_last_name, "Singh Patil");
  const legacy = Object.fromEntries(Object.entries(body).filter(([key]) => !key.startsWith("shipping_") || ["shipping_is_billing", "shipping_charges"].includes(key)));
  legacy.billing_customer_name = p.delivery.name; legacy.billing_last_name = "";
  assert.equal(shiprocketBookingFingerprint(p), createHash("sha256").update(JSON.stringify({ ...legacy, order_id: undefined, courierId: 42, codAmount: 850, orderType: "B2C" })).digest("hex"));
  assert.equal(shiprocketImmutableFingerprint(p), shiprocketImmutablePayloadFingerprint(legacy, 850, "B2C"));
});
