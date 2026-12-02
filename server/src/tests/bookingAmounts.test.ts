import test from "node:test";
import assert from "node:assert/strict";
import { providerDiscountForOrder } from "../utils/bookingAmounts.js";

test("Shopify discounts are not sent twice to the courier", () => {
  assert.equal(providerDiscountForOrder({ source: { platform: "shopify" } }, 100), 0);
  assert.equal(providerDiscountForOrder({ discountIncludedInTotal: true }, 100), 0);
  assert.equal(providerDiscountForOrder({ bookingDiscount: 0 }, 100), 0);
});

test("manual order discounts remain unchanged", () => {
  assert.equal(providerDiscountForOrder({ source: { platform: "manual" } }, 100), 100);
  assert.equal(providerDiscountForOrder({}, 0), 0);
});
