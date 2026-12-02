import assert from "node:assert/strict";
import test from "node:test";
import { resolveOrderStatus } from "../config/courierStatusMap.js";

test("RTO OFD wording never resolves to forward OFD", () => {
  assert.equal(resolveOrderStatus("", "RTO Out For Delivery"), "rto_initiated");
  assert.equal(resolveOrderStatus("", "Out For Delivery", "Return OFD to origin"), "rto_initiated");
  assert.equal(resolveOrderStatus("dtdc", "Out For Delivery", "RTO return leg"), "rto_initiated");
  assert.equal(resolveOrderStatus("dtdc", "Return Out For Delivery"), "rto_initiated");
});

test("provider-specific forward OFD mapping remains unchanged", () => {
  assert.equal(resolveOrderStatus("dtdc", "Out For Delivery"), "out_for_delivery");
  assert.equal(resolveOrderStatus("shiprocket", "OUT FOR DELIVERY"), "out_for_delivery");
});

test("physical pickup scans advance shipments into forward movement", () => {
  assert.equal(resolveOrderStatus("shiprocket", "PICKED UP"), "in_transit");
  assert.equal(resolveOrderStatus("xpressbees", "Picked Up"), "in_transit");
  assert.equal(resolveOrderStatus("ekart", "Pickup Done"), "in_transit");
});
