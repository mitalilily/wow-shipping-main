import test from "node:test";
import assert from "node:assert/strict";
import { normalizeExternalM5c, trackingCarrier } from "../services/externalInternationalTracking.js";

test("M5C live lookup accepts only the requested AWB and omits recipient data", () => {
  const raw = {
    trackDetails: [{ Awbno: "45010639", Status: "Delivered", Consignee: "Private person", ForwardingNo: "1Z123" }],
    Event: [{ EventDescription: "DELIVERED", Location: "Sydney", EventDate: "2026-12-15T00:00:00", EventTime: "13:51:43" }],
  };
  assert.equal(normalizeExternalM5c("45010640", raw), null);
  const result = normalizeExternalM5c("45010639", raw);
  assert.equal(result?.order.status, "Delivered");
  assert.equal(result?.events.length, 1);
  assert.equal(result?.events[0].occurred_at, "2026-12-15 13:51:43");
  assert.equal(JSON.stringify(result).includes("Private person"), false);
});

test("courier choice stays optional and rejects unknown providers", () => {
  assert.equal(trackingCarrier(undefined), undefined);
  assert.equal(trackingCarrier("auto"), undefined);
  assert.equal(trackingCarrier("m5c"), "m5c");
  assert.throws(() => trackingCarrier("ups"));
});
