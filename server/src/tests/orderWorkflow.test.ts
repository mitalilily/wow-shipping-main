import test from "node:test";
import assert from "node:assert/strict";
import { orderLabelGenerated } from "../utils/orderWorkflow.js";
import { serializeOrder } from "../utils/orderSerializer.js";

test("label generation uses evidence, not AWB/status, and survives cache invalidation", () => {
  assert.equal(orderLabelGenerated({ metadata: {} }), false);
  assert.equal(orderLabelGenerated({ labelUrl: "documents/old.pdf" }), true);
  assert.equal(orderLabelGenerated({ labelUrl: null, metadata: { labelGeneratedAt: "2026-11-28T00:00:00Z" } }), true);
  assert.equal(orderLabelGenerated({ labelUrl: null, metadata: { labelGenerated: true } }), true);
});
test("confirmation is a draft flag, never a tracking status", () => {
  const row = { status: "ready_to_ship", awb: null, metadata: { sellerConfirmation: { confirmedAt: "2026-11-28T00:00:00Z" } } } as any;
  assert.equal(serializeOrder(row).sellerConfirmed, true);
  assert.equal(serializeOrder({ ...row, status: "draft" }).sellerConfirmed, true);
  assert.equal(serializeOrder({ ...row, status: "booked", awb: "QA" }).sellerConfirmed, false);
  assert.equal(serializeOrder({ ...row, status: "delivered", awb: "QA" }).sellerConfirmed, false);
  assert.equal(serializeOrder({ ...row, metadata: {} }).sellerConfirmed, false);
  assert.equal(serializeOrder({ ...row, deliveryAddress: {}, customer: { phone: "9999999998" } }).buyerPhone, "9999999998");
});
