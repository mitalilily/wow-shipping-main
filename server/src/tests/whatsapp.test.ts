import test from "node:test";
import assert from "node:assert/strict";
import {
  validateWhatsApp,
  whatsAppTemplatePayload,
} from "../services/whatsapp.js";
test("WhatsApp template payload uses approved configured fields and normalized mobile", () => {
  const p = whatsAppTemplatePayload(
    "9999999999",
    { name: "shipment_update", language: "en_US", variables: "orderId,awb" },
    { orderId: "WOW-1", awb: "TEST" },
  );
  assert.equal(p.to, "919999999999");
  assert.deepEqual(p.template.components?.[0].parameters, [
    { type: "text", text: "WOW-1" },
    { type: "text", text: "TEST" },
  ]);
  assert.throws(
    () =>
      validateWhatsApp({
        enabled: true,
        phoneNumberId: "../bad",
        templates: [],
      }),
    /digits/,
  );
  assert.throws(
    () =>
      validateWhatsApp({
        enabled: false,
        phoneNumberId: "123",
        templates: [
          { event: "order.delivered", name: "test", variables: "secret" },
        ],
      }),
    /supported/,
  );
});
