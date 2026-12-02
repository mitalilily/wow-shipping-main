type JsonRecord = Record<string, unknown>;

/**
 * Shopify's imported total_price/subtotal_price values already include the
 * storefront discount. Sending that discount again to a courier would reduce
 * the collection amount twice. Manual orders keep the existing behavior.
 */
export function providerDiscountForOrder(
  metadata: JsonRecord | null | undefined,
  discount: number | null | undefined,
): number {
  const source = metadata?.source as JsonRecord | null | undefined;
  const platform = typeof source?.platform === "string" ? source.platform : "";

  if (metadata?.discountIncludedInTotal === true || metadata?.bookingDiscount === 0) {
    return 0;
  }

  // Legacy Shopify drafts predate the explicit marker. Their imported totals
  // have the same net-of-discount semantics, so keep them safe as well.
  if (platform.toLowerCase() === "shopify") return 0;

  const value = Number(discount ?? 0);
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}
