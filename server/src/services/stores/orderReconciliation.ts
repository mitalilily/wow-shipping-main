type JsonRecord = Record<string, unknown>;

type LineItem = {
  name?: unknown;
  sku?: unknown;
  productId?: unknown;
  variantId?: unknown;
  quantity?: unknown;
};

function text(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function number(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function identityKeys(item: LineItem): string[] {
  const productId = text(item.productId);
  const variantId = text(item.variantId);
  const sku = text(item.sku);
  const name = text(item.name);
  const keys: string[] = [];
  if (productId || variantId) keys.push(`variant:${productId}:${variantId}`);
  if (sku) keys.push(`sku:${sku}`);
  if (name) keys.push(`name:${name}`);
  return keys;
}

function matchedQuantities(expectedItems: unknown, actualItems: unknown): { expected: Map<string, number>; actual: Map<string, number> } {
  const expected = new Map<string, number>();
  const actual = new Map<string, number>();
  if (!Array.isArray(expectedItems) || !Array.isArray(actualItems)) return { expected, actual };

  const remainingActual = actualItems.map((value) => ({
    item: (value ?? {}) as LineItem,
    quantity: number((value as LineItem)?.quantity) ?? 0,
    used: false,
  }));

  for (const expectedValue of expectedItems) {
    const expectedItem = (expectedValue ?? {}) as LineItem;
    const expectedKeys = new Set(identityKeys(expectedItem));
    const expectedQuantity = number(expectedItem.quantity) ?? 0;
    const match = remainingActual.find((candidate) =>
      !candidate.used && identityKeys(candidate.item).some((candidateKey) => expectedKeys.has(candidateKey)),
    );
    const identity = match ? identityKeys(match.item)[0] ?? identityKeys(expectedItem)[0] : identityKeys(expectedItem)[0];
    if (!identity) continue;
    expected.set(identity, (expected.get(identity) ?? 0) + expectedQuantity);
    if (match) {
      match.used = true;
      actual.set(identity, (actual.get(identity) ?? 0) + match.quantity);
    }
  }

  for (const candidate of remainingActual) {
    if (candidate.used) continue;
    const identity = identityKeys(candidate.item)[0];
    if (identity) actual.set(identity, (actual.get(identity) ?? 0) + candidate.quantity);
  }
  return { expected, actual };
}

/** Compare the storefront snapshot with the internal draft before booking. */
export function shopifyOrderMismatch(
  normalizedValue: unknown,
  internalItems: unknown,
  declaredValue: unknown,
): string | null {
  const normalized = (normalizedValue ?? {}) as JsonRecord;
  if (!Array.isArray(normalized.lineItems)) return null;

  const { expected, actual } = matchedQuantities(normalized.lineItems, internalItems);
  const keys = new Set([...expected.keys(), ...actual.keys()]);
  for (const itemKey of keys) {
    const expectedQuantity = expected.get(itemKey) ?? 0;
    const actualQuantity = actual.get(itemKey) ?? 0;
    if (expectedQuantity !== actualQuantity) {
      return `Shopify item quantity mismatch (${actualQuantity} saved, ${expectedQuantity} expected)`;
    }
  }

  const expectedTotal = number(normalized.totalAmount);
  const actualTotal = number(declaredValue);
  if (expectedTotal != null && actualTotal != null && Math.abs(expectedTotal - actualTotal) > 0.01) {
    return `Shopify order total mismatch (₹${actualTotal.toFixed(2)} saved, ₹${expectedTotal.toFixed(2)} expected)`;
  }

  return null;
}

export function normalizedShopifyItems(normalizedValue: unknown): unknown[] | null {
  const normalized = (normalizedValue ?? {}) as JsonRecord;
  return Array.isArray(normalized.lineItems) ? normalized.lineItems : null;
}

export function normalizedShopifyTotal(normalizedValue: unknown): number | null {
  const normalized = (normalizedValue ?? {}) as JsonRecord;
  return number(normalized.totalAmount);
}
