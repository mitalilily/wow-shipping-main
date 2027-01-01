import test from "node:test";
import assert from "node:assert/strict";
import { publicExternalTracking } from "../services/publicExternalTracking.js";

test("external M5C scans render as public tracking without account or recipient data", () => {
  const raw = {
    order: { awb: "45010639", carrier: "m5c", status: "Delivered", accountCode: "PB2169", consignee: "Private person" },
    events: [{ title: "DELIVERED", description: "LAKE CHARLES", occurred_at: "2026-12-15 13:51:43" }],
  };
  const result = publicExternalTracking(raw);
  assert.equal(result.awb, "45010639");
  assert.equal(result.status, "delivered");
  assert.equal(result.events[0].location, "LAKE CHARLES");
  assert.equal(JSON.stringify(result).includes("PB2169"), false);
  assert.equal(JSON.stringify(result).includes("Private person"), false);
});

test("public tracking maps courier stages and keeps SkyNet details out of location", () => {
  const result = publicExternalTracking({
    order: { awb: "TESTAWB123", carrier: "skynet", status: "Out for Delivery" },
    events: [{ title: "Out for Delivery", description: "Attempt scheduled", occurred_at: "2026-12-15T09:28:00Z" }],
  });
  assert.equal(result.status, "out_for_delivery");
  assert.equal(result.events[0].status, "out_for_delivery");
  assert.equal(result.events[0].location, null);
  assert.equal(result.events[0].remarks, "Attempt scheduled");
});
