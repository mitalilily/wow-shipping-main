import test from "node:test";
import assert from "node:assert/strict";
import { normalizedShopifyItems, shopifyOrderMismatch } from "../services/stores/orderReconciliation.js";

test("Shopify quantity-two line items are detected when the draft stores one unit", () => {
  const normalized = {
    totalAmount: 2498,
    lineItems: [{ productId: "p1", variantId: "v1", sku: "DB121", name: "Shirt", quantity: 2, unitPrice: 1299 }],
  };
  const mismatch = shopifyOrderMismatch(normalized, [
    { productId: "p1", variantId: "v1", sku: "DB121", name: "Shirt", quantity: 1, unitPrice: 1280 },
  ], 1280);
  assert.match(mismatch ?? "", /quantity mismatch/);
});

test("matching Shopify quantities and full declared value pass reconciliation", () => {
  const normalized = {
    totalAmount: 2498,
    lineItems: [{ productId: "p1", variantId: "v1", sku: "DB121", name: "Shirt", quantity: 2, unitPrice: 1299 }],
  };
  assert.equal(shopifyOrderMismatch(normalized, normalizedShopifyItems(normalized), 2498), null);
});

test("stable Shopify identifiers tolerate a changed display name or SKU", () => {
  const normalized = {
    totalAmount: 1299,
    lineItems: [{ productId: "p1", variantId: "v1", sku: "NEW-SKU", name: "Updated title", quantity: 1 }],
  };
  const draft = [{ productId: "p1", variantId: "v1", sku: "OLD-SKU", name: "Old title", quantity: 1 }];
  assert.equal(shopifyOrderMismatch(normalized, draft, 1299), null);
});

test("a missing Shopify item remains a booking-blocking mismatch", () => {
  const normalized = {
    totalAmount: 1299,
    lineItems: [{ productId: "p1", variantId: "v1", sku: "SKU-1", name: "Shirt", quantity: 1 }],
  };
  assert.match(shopifyOrderMismatch(normalized, [], 1299) ?? "", /quantity mismatch/);
});
