import test from "node:test";
import assert from "node:assert/strict";
import { calculateWeightAdjustment } from "../services/weightPricing.js";

const audit = { version: 1, captureStatus: "complete", pricingModel: "b2c", chargeableWeightGrams: 300,
  sellerPlan: { slug: "basic" }, pricingCard: { weightSlabs: [{ minWeight: 0, maxWeight: 500 }, { minWeight: 501, maxWeight: 1000 }, { minWeight: 1001, maxWeight: null }],
    selectedZoneRate: { slabRates: [{ forward: 100, rto: 80, codCharges: 20, codPercent: 1 }, { forward: 150, rto: 100, codCharges: 25, codPercent: 2 }, { forward: 200, rto: 120, codCharges: 30, codPercent: 2 }] } } };
const order = { weight: 300, paymentMode: "prepaid", declaredValue: "1000", rateSnapshot: { freightCharge: 100, codCharges: 0, otherCharges: 5, totalCharge: 105, rto: 80, zone: "A" } };

test("prices both weights against the same booked card and includes 500g in the first slab", () => {
  assert.equal(calculateWeightAdjustment(order, audit, 0.5).charge, 0);
  assert.equal(calculateWeightAdjustment(order, audit, 1).charge, 50);
  assert.equal(calculateWeightAdjustment(order, audit, 1.5).charge, 100);
});
test("lower weight refunds only the true booked slab difference", () => {
  const heavier = { ...order, rateSnapshot: { ...order.rateSnapshot, freightCharge: 150, totalCharge: 155 } };
  assert.equal(calculateWeightAdjustment(heavier, { ...audit, chargeableWeightGrams: 1000 }, 0.3).charge, -50);
  assert.equal(calculateWeightAdjustment(order, audit, 0.2).charge, 0);
});
test("COD slab deltas are included and uncharged RTO quotes are excluded", () => {
  const cod = { ...order, paymentMode: "cod", rateSnapshot: { ...order.rateSnapshot, codCharges: 30, totalCharge: 135 } };
  const result = calculateWeightAdjustment(cod, audit, 1);
  assert.equal(result.charge, 65); // freight +50, COD +15; RTO quote not debited
  assert.equal(result.pricingBasis.revised.total, 200);
});
test("missing history and mismatched booking debit require review rather than current-rate guesses", () => {
  assert.throws(() => calculateWeightAdjustment(order, null, 1), /booking-time rate card is unavailable/);
  assert.throws(() => calculateWeightAdjustment({ ...order, rateSnapshot: { ...order.rateSnapshot, freightCharge: 99, totalCharge: 104 } }, audit, 1), /does not reproduce/);
  assert.throws(() => calculateWeightAdjustment(order, { ...audit, pricingCard: {} }, 1), /saved zone\/slab/);
});
test("B2B repricing preserves fixed overheads and adjusts saved handling/fuel rules", () => {
  const b2b = { pricingModel: "b2b", chargeableWeightGrams: 1000, pricingCard: { zoneRate: { ratePerKg: 100, rtoRatePerKg: 50 }, additionalCharges: { minimumChargeableWeight: 1, minimumChargeableAmount: 100, fuelSurchargePercent: 10, handlingCharges: [{ min: 0, max: 1, charge: 5 }, { min: 1.5, max: 10, charge: 15 }] } } };
  const booked = { ...order, rateSnapshot: { freightCharge: 100, codCharges: 0, otherCharges: 25, totalCharge: 125, rto: 50 } };
  const result = calculateWeightAdjustment(booked, b2b, 1.3);
  assert.equal(result.charge, 65); // +50 freight, +5 fuel, +10 handling
  assert.equal(result.pricingBasis.revised.total, 190);
});
