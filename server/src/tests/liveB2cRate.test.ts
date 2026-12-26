import test from "node:test";
import assert from "node:assert/strict";
import { liveB2cRate } from "../services/configuredB2cRate.js";

const source = [
  { serviceId: "100", total: 80 },
  { serviceId: "110", total: 101.23, rto: 40.25 },
];

test("live pricing applies the plan margin to the exact courier service and rounds once", () => {
  const rate = liveB2cRate("12.5", source, 110);
  assert.deepEqual(rate, {
    forward: 113.88, freightCharge: 113.88, totalCharge: 113.88, rto: 45.28,
    codCharges: 0, otherCharges: 0,
  });
  assert.equal(liveB2cRate(0, source, "100", 36)?.rto, 36);
});

test("an unavailable, invalid or ambiguous carrier quote cannot be used to book", () => {
  assert.equal(liveB2cRate(10, undefined, "110"), null);
  assert.equal(liveB2cRate(10, source, "999"), null);
  assert.equal(liveB2cRate(10, [...source, source[1]], "110"), null);
  assert.equal(liveB2cRate(-1, source, "110"), null);
});
