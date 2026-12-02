import test from "node:test";
import assert from "node:assert/strict";
import { courierExceptionFor, isCourierException } from "../utils/courierException.js";
import { resolveOrderStatus } from "../config/courierStatusMap.js";
import { normalizeShiprocketTracking, normalizeShiprocketWebhook } from "../services/webhookProcessor.js";

test("Shiprocket untraceable/shortage/RTO LOCK never infer return or permanent loss", () => {
  for (const status of ["RTO LOCK", "rto_lock", "UNTRACEABLE", "SHIPMENT SHORTAGE"]) {
    assert.equal(isCourierException("shiprocket", status, "SHIPMENT SHORTAGE"), true);
    for (const code of ["76","88",undefined]) assert.equal(resolveOrderStatus("shiprocket",status,"SHIPMENT SHORTAGE",code), null);
  }
  assert.equal(resolveOrderStatus("shiprocket","RTO LOCK"), null);
  assert.equal(resolveOrderStatus("shiprocket","RTO INITIATED","SHIPMENT SHORTAGE"), "rto_initiated");
  assert.equal(resolveOrderStatus("shiprocket","RTO IN TRANSIT"), "rto_in_transit");
  assert.equal(resolveOrderStatus("shiprocket","RTO DELIVERED"), "rto_delivered");
  assert.equal(resolveOrderStatus("shiprocket","LOST"), "lost");
  assert.equal(resolveOrderStatus("shiprocket","LOST","SHIPMENT SHORTAGE"), "lost");
  assert.equal(resolveOrderStatus("shiprocket","DELIVERED","SHIPMENT SHORTAGE"), "delivered");
  assert.equal(resolveOrderStatus("delhivery","In Transit","", "RT"), "rto_initiated");
});

test("Exact matching courier scan wins over conflicting master text without contaminating older scans", () => {
  const raw = { tracking_data: { shipment_track_activities: [{ date:"2026-11-30 08:12:00",
    "sr-status-label":"UNTRACEABLE", activity:"SHIPMENT SHORTAGE", location:"JAIPUR HUB" }] } };
  assert.deepEqual(courierExceptionFor("shiprocket","RTO LOCK","SHIPMENT SHORTAGE",null,"2026-11-30 08:12:00",raw), {
    label:"SHIPMENT SHORTAGE",statusText:"UNTRACEABLE",activity:"SHIPMENT SHORTAGE",location:"JAIPUR HUB",
    at:"2026-11-30T02:42:00.000Z",rawStatus:"RTO LOCK",
  });
  assert.equal(courierExceptionFor("shiprocket","IN TRANSIT","SHIPMENT OUTSCANNED TO NETWORK",null,"2026-11-29 09:40:00",raw), null);
});

test("Ambiguous master status defers to exact scan, including a genuine confirmed return", () => {
  for (const label of ["UNTRACEABLE","RTO INITIATED","RTO DELIVERED"]) {
    const scan={date:"2026-11-30 08:12:00","sr-status-label":label,"sr-status":"76",activity:label};
    const polled=normalizeShiprocketTracking("QA",{tracking_data:{shipment_track:[{current_status:"RTO LOCK"}],shipment_track_activities:[scan]}});
    const webhook=normalizeShiprocketWebhook({awb:"QA",current_status:"RTO LOCK",scans:[scan]});
    assert.equal(polled?.courierStatus,label);assert.equal(webhook?.courierStatus,label);
  }
});
