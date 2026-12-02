import { and, eq, isNull, sql } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import logger from "../config/logger.js";
import { orders, storeOrders } from "../db/schema.js";

const TAG = "[BackfillShopifyProductMetadata]";

const apply = process.argv.includes("--apply");
const draftsOnly = process.argv.includes("--drafts-only");

type JsonRecord = Record<string, unknown>;

interface ProductItem extends JsonRecord {
  name?: string;
  sku?: string;
  size?: string;
  color?: string;
  variantTitle?: string;
  variantId?: string;
  productId?: string;
  variantOptions?: string[];
  properties?: Array<{ name: string; value: string }>;
}

function cleanString(value: unknown): string | undefined {
  const text = String(value ?? "").trim();
  if (!text || text.toLowerCase() === "default title") return undefined;
  return text;
}

function cleanProperties(value: unknown): Array<{ name: string; value: string }> | undefined {
  if (!Array.isArray(value)) return undefined;
  const cleaned = value
    .map((prop) => {
      const row = prop as JsonRecord;
      return { name: cleanString(row?.name), value: cleanString(row?.value) };
    })
    .filter((prop): prop is { name: string; value: string } => Boolean(prop.name && prop.value));
  return cleaned.length ? cleaned : undefined;
}

function propertyByName(properties: Array<{ name: string; value: string }> | undefined, names: string[]) {
  if (!properties?.length) return undefined;
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  return properties.find((prop) => wanted.has(prop.name.replace(/^_+/, "").toLowerCase()))?.value;
}

function inferFromRaw(raw: JsonRecord | undefined): Partial<ProductItem> {
  if (!raw) return {};

  const properties = cleanProperties(raw.properties);
  const variantTitle = cleanString(raw.variant_title);
  const explicitOptions = [raw.option1, raw.option2, raw.option3].map(cleanString).filter(Boolean) as string[];
  const variantOptions = Array.isArray(raw.variant_options)
    ? raw.variant_options.map(cleanString).filter(Boolean) as string[]
    : [];
  const options = variantOptions.length ? variantOptions : explicitOptions;

  let size = propertyByName(properties, ["size"]);
  let color = propertyByName(properties, ["color", "colour"]);

  if (!size && options.length === 1) size = options[0];
  if (!size && !color && variantTitle) {
    const parts = variantTitle.split("/").map(cleanString).filter(Boolean) as string[];
    if (parts.length === 1) size = parts[0];
    if (parts.length >= 2) {
      color = parts[0];
      size = parts[parts.length - 1];
    }
  }

  return {
    sku: cleanString(raw.sku),
    size,
    color,
    variantTitle,
    variantId: cleanString(raw.variant_id),
    productId: cleanString(raw.product_id),
    variantOptions: options.length ? options : undefined,
    properties,
  };
}

function hasValue(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  return cleanString(value) !== undefined;
}

function mergeMissing(item: ProductItem, candidate: Partial<ProductItem>): { item: ProductItem; changed: boolean } {
  let changed = false;
  const next: ProductItem = { ...item };
  for (const key of ["sku", "size", "color", "variantTitle", "variantId", "productId", "variantOptions", "properties"] as const) {
    if (!hasValue(next[key]) && hasValue(candidate[key])) {
      next[key] = candidate[key] as never;
      changed = true;
    }
  }
  return { item: next, changed };
}

function candidateForIndex(normalized: JsonRecord, index: number): Partial<ProductItem> {
  const normalizedItems = Array.isArray(normalized.lineItems) ? normalized.lineItems as JsonRecord[] : [];
  const raw = normalized.raw as JsonRecord | undefined;
  const rawItems = Array.isArray(raw?.line_items) ? raw.line_items as JsonRecord[] : [];
  const normalizedLine = normalizedItems[index] ?? {};
  return {
    ...inferFromRaw(rawItems[index]),
    sku: cleanString(normalizedLine.sku) ?? inferFromRaw(rawItems[index]).sku,
    size: cleanString(normalizedLine.size) ?? inferFromRaw(rawItems[index]).size,
    color: cleanString(normalizedLine.color) ?? inferFromRaw(rawItems[index]).color,
    variantTitle: cleanString(normalizedLine.variantTitle) ?? inferFromRaw(rawItems[index]).variantTitle,
    variantId: cleanString(normalizedLine.variantId) ?? inferFromRaw(rawItems[index]).variantId,
    productId: cleanString(normalizedLine.productId) ?? inferFromRaw(rawItems[index]).productId,
    variantOptions: Array.isArray(normalizedLine.variantOptions)
      ? normalizedLine.variantOptions.map(cleanString).filter(Boolean) as string[]
      : inferFromRaw(rawItems[index]).variantOptions,
    properties: cleanProperties(normalizedLine.properties) ?? inferFromRaw(rawItems[index]).properties,
  };
}

async function main() {
  await connectDB();

  const where = draftsOnly
    ? and(eq(storeOrders.platform, "shopify"), eq(orders.status, "ready_to_ship"), isNull(orders.deletedAt))
    : and(eq(storeOrders.platform, "shopify"), isNull(orders.deletedAt));

  const rows = await db
    .select({
      storeOrderId: storeOrders.id,
      externalOrderNumber: storeOrders.externalOrderNumber,
      normalized: storeOrders.normalized,
      orderId: orders.id,
      orderNumber: orders.orderId,
      status: orders.status,
      awb: orders.awb,
      items: orders.items,
      labelUrl: orders.labelUrl,
      metadata: orders.metadata,
    })
    .from(storeOrders)
    .innerJoin(orders, eq(storeOrders.orderId, orders.id))
    .where(where);

  let changedOrders = 0;
  let clearedLabels = 0;
  let enrichedItems = 0;

  for (const row of rows) {
    const items = Array.isArray(row.items) ? row.items as ProductItem[] : [];
    const normalized = (row.normalized ?? {}) as JsonRecord;
    if (!items.length) continue;

    let orderChanged = false;
    const nextItems = items.map((item, index) => {
      const merged = mergeMissing(item, candidateForIndex(normalized, index));
      if (merged.changed) {
        orderChanged = true;
        enrichedItems += 1;
      }
      return merged.item;
    });

    if (!orderChanged) continue;

    changedOrders += 1;
    const metadata = (row.metadata ?? {}) as JsonRecord;
    const shouldClearHouseLabel = Boolean(row.labelUrl) && metadata.labelSource !== "carrier";
    if (shouldClearHouseLabel) clearedLabels += 1;

    logger.info(
      `${TAG} ${apply ? "Updating" : "Would update"} ${row.orderNumber} (${row.status})` +
        `${shouldClearHouseLabel ? " and refresh house label" : ""}`,
    );

    if (apply) {
      await db
        .update(orders)
        .set({
          items: nextItems,
          labelUrl: shouldClearHouseLabel ? null : row.labelUrl,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, row.orderId));
    }
  }

  logger.info(
    `${TAG} ${apply ? "Applied" : "Dry run"}: scanned=${rows.length}, ` +
      `changedOrders=${changedOrders}, enrichedItems=${enrichedItems}, labelsToRefresh=${clearedLabels}`,
  );

  if (!apply) logger.info(`${TAG} Re-run with --apply to write these additive updates.`);
}

main()
  .catch((err) => {
    logger.error(`${TAG} Failed`, err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDB();
  });
