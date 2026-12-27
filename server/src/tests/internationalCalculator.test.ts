import test from "node:test";
import assert from "node:assert/strict";
import { calculatorInput } from "../services/internationalRateCalculator.js";
import { demoEnabled } from "../services/internationalDemo.js";
const input = () => ({ country: "GB", originPostalCode: "110001", postalCode: "SW1A 1AA", shipmentType: "goods", purpose: "Commercial", orderValue: "1000", packages: [{ weight: "1", length: "20", breadth: "10", height: "10" }] });
test("calculator validates countries, postcodes, package dimensions and declared values before requesting rates", () => {
  assert.equal(calculatorInput(input()).packages[0].weight, 1);
  assert.throws(() => calculatorInput({ ...input(), country: "IN" }), /international destination/);
  assert.throws(() => calculatorInput({ ...input(), originPostalCode: "bad" }), /pickup pincode/);
  assert.equal(calculatorInput({ ...input(), postalCode: undefined }).postalCode, "");
  assert.equal(calculatorInput({ ...input(), postalCode: " " }).postalCode, "");
  assert.equal(calculatorInput({ ...input(), postalCode: " SW1A 1AA " }).postalCode, "SW1A 1AA");
  assert.throws(() => calculatorInput({ ...input(), postalCode: 12345 }), /postal code/);
  assert.throws(() => calculatorInput({ ...input(), postalCode: "A".repeat(31) }), /postal code/);
  assert.throws(() => calculatorInput({ ...input(), packages: [] }), /1–50 packages/);
  assert.throws(() => calculatorInput({ ...input(), packages: [{ weight: -1, length: 20, breadth: 10, height: 10 }] }), /weight/);
  assert.throws(() => calculatorInput({ ...input(), orderValue: "" }), /declared value/);
});

test("calculator preserves every box for multi-package courier quotes", () => {
  const first = input().packages[0];
  const second = { weight: "2.5", length: "30", breadth: "20", height: "15" };
  const result = calculatorInput({ ...input(), packages: [first, second] });
  assert.deepEqual(result.packages, [
    { weight: 1, length: 20, breadth: 10, height: 10 },
    { weight: 2.5, length: 30, breadth: 20, height: 15 },
  ]);
  assert.throws(() => calculatorInput({ ...input(), packages: Array(51).fill(first) }), /1–50 packages/);
});
test("production cannot enable simulated bookings even with a stale environment flag", () => {
  const env = { node: process.env.NODE_ENV, demo: process.env.DEMO_MODE_ENABLED };
  try {
    process.env.NODE_ENV = "production"; process.env.DEMO_MODE_ENABLED = "true";
    assert.equal(demoEnabled(), false);
    process.env.NODE_ENV = "test"; delete process.env.DEMO_MODE_ENABLED;
    assert.equal(demoEnabled(), false);
  } finally {
    if (env.node === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = env.node;
    if (env.demo === undefined) delete process.env.DEMO_MODE_ENABLED; else process.env.DEMO_MODE_ENABLED = env.demo;
  }
});
