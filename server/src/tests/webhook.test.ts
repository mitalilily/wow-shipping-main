import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { createWebhookEnvelope, signWebhookPayload } from "../services/webhook.js";

test("webhook envelopes expose the stable v1 contract and canonical aliases", () => {
  const envelope = createWebhookEnvelope("order.delivered", {
    order_number: "MERCHANT-42",
    order_id: "06ee54f8-520c-4a65-8645-f0cf177f47a1",
    awb_number: "AWB42",
    status: "delivered",
    courier_partner: "Courier Name",
    event_timestamp: "2026-10-30T10:00:00.000Z",
  }, "evt_fixed");

  assert.equal(envelope.id, "evt_fixed");
  assert.equal(envelope.api_version, "v1");
  assert.equal(envelope.data.order_id, "MERCHANT-42");
  assert.equal(envelope.data.shipment_id, "06ee54f8-520c-4a65-8645-f0cf177f47a1");
  assert.equal(envelope.data.awb, "AWB42");
  assert.equal(envelope.data.courier_name, "Courier Name");
  assert.equal(envelope.data.event_timestamp, "2026-10-30T10:00:00.000Z");
});

test("v1 signatures cover timestamp dot exact raw body", () => {
  const raw = '{"id":"evt_fixed","data":{"status":"delivered"}}';
  const secret = "whsec_test";
  const timestamp = 1_761_812_345;
  const signed = signWebhookPayload(raw, secret, timestamp);
  assert.equal(signed.v1, crypto.createHmac("sha256", secret).update(`${timestamp}.${raw}`).digest("hex"));
  assert.equal(signed.legacy, crypto.createHmac("sha256", secret).update(raw).digest("hex"));
  assert.notEqual(signed.v1, signWebhookPayload(`${raw} `, secret, timestamp).v1);
});
