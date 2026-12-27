import test from "node:test";
import assert from "node:assert/strict";
import { internationalTrackingStatus, normalizeInternationalTracking } from "../services/internationalTrackingPoller.js";

test("M5C tracking keeps carrier scans and recognizes a delivery", () => {
  const update = normalizeInternationalTracking("m5c", {
    trackDetails: [{ Status: "Delivered" }],
    Event: [{ EventDescription: "Delivered to consignee", Location: "Sydney", EventDate: "2026-12-27", EventTime: "14:20" }],
  });
  assert.equal(internationalTrackingStatus(update.status), "delivered");
  assert.equal(update.scans.length, 1);
  assert.equal(update.scans[0].description, "Sydney");
});

test("SkyNet tracking preserves scan details and does not invent a status", () => {
  const update = normalizeInternationalTracking("skynet", {
    docket_events: [{ event_description: "Received at facility", event_location: "London", event_date: "2026-12-27" }],
  });
  assert.equal(update.scans.length, 1);
  assert.equal(update.scans[0].description, "London");
  assert.equal(internationalTrackingStatus("Tracking received"), null);
  assert.equal(internationalTrackingStatus("Not delivered"), null);
});
