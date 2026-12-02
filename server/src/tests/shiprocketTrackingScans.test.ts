import test from "node:test";
import assert from "node:assert/strict";

import {
  normalizeShiprocketWebhook,
  normalizeShiprocketWebhookEvents,
  normalizeShiprocketTrackingEvents,
} from "../services/webhookProcessor.js";

const scans = [
  {
    date: "2026-08-31 11:07:00",
    activity: "PICKUP EMPLOYEE IS OUT TO P/U SHIPMENT",
    location: "SAROLI ETAIL OPERATIONS",
    "sr-status": "19",
    "sr-status-label": "OUT FOR PICKUP",
  },
  {
    date: "2026-09-02 13:52:00",
    activity: "SHIPMENT OUT FOR DELIVERY",
    location: "JHILMIL INDUSTRIAL AREA",
    "sr-status": "17",
    "sr-status-label": "OUT FOR DELIVERY",
  },
  {
    date: "2026-09-02 18:13:00",
    activity: "SHIPMENT DELIVERED",
    location: "JHILMIL INDUSTRIAL AREA",
    "sr-status": "7",
    "sr-status-label": "DELIVERED",
  },
];

test("Shiprocket webhook uses the scan that matches the current status", () => {
  const payload = normalizeShiprocketWebhook({
    awb: "77936927714",
    current_status: "DELIVERED",
    current_status_id: 7,
    current_timestamp: "02 09 2026 18:20:32",
    scans,
  });

  assert.equal(payload?.courierStatus, "DELIVERED");
  assert.equal(payload?.courierStatusCode, "7");
  assert.equal(payload?.remark, "SHIPMENT DELIVERED");
  assert.equal(payload?.location, "JHILMIL INDUSTRIAL AREA");
  assert.equal(payload?.eventTimestamp, "2026-09-02 18:13:00");
});

test("Shiprocket scan histories are replayed oldest to newest", () => {
  const payloads = normalizeShiprocketWebhookEvents({
    awb: "77936927714",
    current_status: "DELIVERED",
    current_status_id: 7,
    scans,
  });

  assert.deepEqual(
    payloads.map((payload) => payload.eventTimestamp),
    ["2026-08-31 11:07:00", "2026-09-02 13:52:00", "2026-09-02 18:13:00"],
  );
  assert.deepEqual(
    payloads.map((payload) => payload.location),
    ["SAROLI ETAIL OPERATIONS", "JHILMIL INDUSTRIAL AREA", "JHILMIL INDUSTRIAL AREA"],
  );
});

test("Shiprocket polling exposes every activity instead of only the latest row", () => {
  const payloads = normalizeShiprocketTrackingEvents("77936930245", {
    tracking_data: {
      shipment_track_activities: [...scans].reverse(),
    },
  });

  assert.deepEqual(
    payloads.map((payload) => payload.eventTimestamp),
    ["2026-08-31 11:07:00", "2026-09-02 13:52:00", "2026-09-02 18:13:00"],
  );
});
