import test from "node:test";
import assert from "node:assert/strict";
import { applyB2bLiveMargin } from "../utils/b2bLiveQuote.js";
import { b2bGeographicZone } from "../utils/b2bGeographicZone.js";

test("B2B margins use exact service quotes and separate or shared RTO margins", () => {
  const quotes = [{ serviceId: "42", total: 840, rto: 300 }];
  assert.deepEqual(applyB2bLiveMargin(quotes, "42", 12, 5, false),
    { total: 940.8, rtoRate: 315, rtoQuoteAvailable: true });
  assert.equal(applyB2bLiveMargin(quotes, "42", 12, 5, true)?.rtoRate, 336);
  assert.equal(applyB2bLiveMargin([{serviceId:"42",total: 840}], "42", 12, 5, true)?.rtoQuoteAvailable, false);
});
test("missing, ambiguous and invalid quotes never become bookable", () => {
  const q = {serviceId:"42",total: 840};
  assert.equal(applyB2bLiveMargin([q], "43", 0, 0, true), null);
  assert.equal(applyB2bLiveMargin([q,q], "42", 0, 0, true), null);
  assert.equal(applyB2bLiveMargin([q], "42", -1, 0, true), null);
  assert.equal(applyB2bLiveMargin([{...q,rto:-1}], "42", 0, 0, true), null);
});
test("B2B zone city exceptions precede states and unknown locations stay unmapped", () => {
  assert.equal(b2bGeographicZone("Gurgaon", "Haryana"), "N1");
  assert.equal(b2bGeographicZone("Pune", "Maharashtra"), "W2");
  assert.equal(b2bGeographicZone("Guwahati", "Assam"), "NE1");
  assert.equal(b2bGeographicZone("Jammu", "Jammu and Kashmir"), "N3");
  assert.equal(b2bGeographicZone("district", "Haryana", "122001"), "N1");
  assert.equal(b2bGeographicZone("Unknown", "Unknown"), null);
});
