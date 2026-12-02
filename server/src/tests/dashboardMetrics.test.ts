import assert from "node:assert/strict";
import test from "node:test";

import {
  completedOutcomeRate,
  netLogisticsRevenue,
  rtoOutcomeRate,
} from "../utils/dashboardMetrics.js";

test("delivery and RTO rates use only completed shipment outcomes", () => {
  assert.equal(completedOutcomeRate(180, 137), (180 / 317) * 100);
  assert.equal(rtoOutcomeRate(180, 137), (137 / 317) * 100);
  assert.equal(completedOutcomeRate(0, 0), 0);
  assert.equal(rtoOutcomeRate(0, 0), 0);
});

test("net logistics revenue subtracts the courier and operating cost", () => {
  assert.equal(netLogisticsRevenue(55_371, 55_371), 0);
  assert.equal(netLogisticsRevenue(12_500, 9_800), 2_700);
});
