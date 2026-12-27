import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, orderNotDeleted, storeOrders } from "../db/schema.js";
import { AppError } from "../utils/AppError.js";
import logger from "../config/logger.js";
import { packageDefaults } from "./operationalSettings.js";

const TAG = "[OrderDraft]";
async function validateBookingStaff(input: DraftOrderInput) {
  if (!input.bookingStaffId) return;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.bookingStaffId)) throw new AppError(400,'Choose a valid staff member');
  const found = await db.execute(sql`SELECT id FROM users WHERE id=${input.bookingStaffId}::uuid AND is_active=true AND ((role='admin' AND assigned_seller_ids ? ${input.userId}) OR (role='user' AND parent_user_id=${input.userId}::uuid))`);
  if (!found.rows.length) throw new AppError(400,'The selected staff member is not assigned to this seller');
}

type OrderRow = typeof orders.$inferSelect;
type DraftRow = Pick<
  OrderRow,
  | "id"
  | "userId"
  | "orderId"
  | "orderType"
  | "status"
  | "paymentMode"
  | "customer"
  | "deliveryAddress"
  | "items"
  | "weight"
  | "dimensions"
  | "declaredValue"
  | "codAmount"
  | "pickupAddressId"
  | "metadata"
  | "createdAt"
>;

/**
 * Status for a saved-but-not-yet-shipped order. The seller has captured order
 * info but not booked a courier / paid — no AWB, no wallet debit. It can be
 * edited, deleted, or shipped later (which promotes it to `booked` via
 * createOrder's draftId path).
 */
export const DRAFT_STATUS = "ready_to_ship";

export class OrderDraftError extends AppError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = "OrderDraftError";
  }
}

type DraftProductItem = {
  name: string;
  unitPrice: number;
  quantity: number;
  description?: string;
  sku?: string;
  size?: string;
  color?: string;
  variantTitle?: string;
  variantId?: string;
  productId?: string;
  variantOptions?: string[];
  properties?: Array<{ name: string; value: string }>;
  hsn?: string;
  taxRate?: number;
  sourceOrderId?: string;
};

export interface DraftOrderInput {
  bookingStaffId?: string;
  invoiceNumber?: string;
  userId: string;
  orderId: string;
  orderType: "B2B" | "B2C";

  orderDate?: string;
  paymentType?: "prepaid" | "cod";

  // Delivery — all optional so a partially-filled form can still be saved.
  buyerName?: string;
  buyerPhone?: string;
  buyerEmail?: string;
  address?: string;
  address2?: string;
  city?: string;
  state?: string;
  pincode?: string;

  // Package
  weight?: number;
  length?: number;
  breadth?: number;
  height?: number;

  // Products & value
  products?: DraftProductItem[];
  orderAmount?: number;
  codAmount?: number;
  discount?: number;

  // Pickup
  pickupAddressId?: string;
  preferredPickupDate?: string;
  preferredPickupTime?: string;

  // B2B-specific
  companyName?: string;
  companyGst?: string;
  packages?: Array<{
    boxId: string;
    quantity?: number;
    weight: number;
    length: number;
    breadth: number;
    height: number;
  }>;
  invoices?: Array<{
    invoiceNumber: string;
    invoiceDate: string;
    invoiceValue: number;
    ebn?: string;
    ebnExpiry?: string;
    fileUrl?: string;
  }>;
}

/** Build the `orders` column set for a draft row from a (possibly partial) input. */
function toDraftRow(input: DraftOrderInput, carryOver?: { source?: unknown }) {
  if (input.invoices?.some((invoice) => invoice.fileUrl &&
    (!invoice.fileUrl.startsWith(`order-invoices/${input.userId}/`) || !/\/[0-9a-f-]{36}\.(pdf|png|jpg)$/i.test(invoice.fileUrl)))) {
    throw new AppError(400, "Invoice file does not belong to this seller");
  }
  return {
    userId: input.userId,
    orderId: input.orderId,
    orderType: input.orderType.toLowerCase(),
    paymentMode: input.paymentType ?? null,
    status: DRAFT_STATUS,
    // A draft has no courier / AWB yet.
    courierId: null,
    serviceProvider: null,
    awb: null,
    // Empty string → null so we don't violate the pickup FK.
    pickupAddressId: input.pickupAddressId || null,
    deliveryAddress: {
      contactName: input.buyerName ?? "",
      phone: input.buyerPhone ?? "",
      email: input.buyerEmail,
      addressLine1: input.address ?? "",
      addressLine2: input.address2,
      city: input.city ?? "",
      state: input.state ?? "",
      country: "India",
      pincode: input.pincode ?? "",
    },
    customer: {
      name: input.buyerName ?? "",
      phone: input.buyerPhone ?? "",
      email: input.buyerEmail,
    },
    items: cleanProductItems(input.products),
    weight: input.weight ?? null,
    dimensions: {
      length: input.length ?? null,
      breadth: input.breadth ?? null,
      height: input.height ?? null,
    },
    declaredValue: input.orderAmount != null ? String(input.orderAmount) : null,
    codAmount: input.codAmount != null ? String(input.codAmount) : null,
    // No rate snapshot until a courier is chosen at ship-time.
    rateSnapshot: null,
    metadata: {
      ...(input.bookingStaffId ? { bookingStaffId: input.bookingStaffId } : {}),
      ...(input.invoiceNumber !== undefined ? { invoiceNumber: input.invoiceNumber } : {}),
      // Provenance the submitted form cannot know about — see updateDraftOrder.
      ...(carryOver?.source ? { source: carryOver.source } : {}),
      orderDate: input.orderDate ?? null,
      preferredPickupDate: input.preferredPickupDate ?? null,
      preferredPickupTime: input.preferredPickupTime ?? null,
      discount: input.discount ?? 0,
      ...(input.packages?.length ? { packages: input.packages } : {}),
      ...(input.invoices?.length ? { invoices: input.invoices } : {}),
      ...(input.orderType === "B2B" && {
        companyName: input.companyName,
        companyGst: input.companyGst,
      }),
    },
    updatedAt: new Date(),
  };
}

/** Forms do not carry server/store audit metadata. Address saves must not erase it. */
export function draftMetadataForUpdate(existing: Pick<OrderRow, "metadata" | "declaredValue" | "codAmount" | "items">, input: DraftOrderInput): Record<string, unknown> {
  const previous = (existing.metadata ?? {}) as Record<string, unknown>;
  const editable = toDraftRow(input).metadata;
  const result: Record<string, unknown> = { ...previous, ...editable, discount: input.discount ?? previous.discount ?? 0 };
  const financialItems = (items: unknown) => cleanProductItems(items).map(p => [p.name, p.sku ?? "", p.quantity, p.unitPrice]);
  const changed = Math.abs(numeric(existing.declaredValue) - numeric(input.orderAmount)) > 0.01 ||
    Math.abs(numeric(existing.codAmount) - numeric(input.codAmount)) > 0.01 ||
    JSON.stringify(financialItems(existing.items)) !== JSON.stringify(financialItems(input.products));
  if (changed && (previous.financialSnapshot || previous.storeOrder)) {
    result.financialSnapshot = { version: 1, total: numeric(input.orderAmount),
      cod: numeric(input.codAmount), paid: Math.max(numeric(input.orderAmount) - numeric(input.codAmount), 0),
      productSubtotal: productSubtotal(input.products), capturedAt: new Date().toISOString() };
  }
  return result;
}

/**
 * Create a new draft order. Fails if the seller already has an order (draft or
 * booked) with the same orderId — mirroring the per-seller uniqueness rule.
 */
export async function createDraftOrder(input: DraftOrderInput): Promise<OrderRow> {
  await validateBookingStaff(input);
  if(input.orderType==='B2C'&&input.weight&&!(input.length&&input.breadth&&input.height)){
    const preset=(await packageDefaults(input.userId)).find(r=>r.weight>=input.weight!);
    if(preset)input={...input,length:input.length||preset.length,breadth:input.breadth||preset.breadth,height:input.height||preset.height};
  }
  const dupe = await db.query.orders.findFirst({
    // A deleted draft doesn't hold its order number hostage.
    where: and(eq(orders.orderId, input.orderId), eq(orders.userId, input.userId), orderNotDeleted),
    columns: { id: true },
  });
  if (dupe) {
    throw new OrderDraftError(400, `Order number "${input.orderId}" already exists`);
  }

  const [created] = await db.insert(orders).values(toDraftRow(input)).returning();
  logger.info(`${TAG} Draft created — ${created.id} (${input.orderId})`);
  return created;
}

async function uniqueCloneOrderId(userId: string, baseOrderId: string): Promise<string> {
  const trimmed = optionalText(baseOrderId) ?? "ORDER";
  const base = `${trimmed.slice(0, 112)}-COPY`;

  for (let i = 1; i <= 100; i += 1) {
    const candidate = i === 1 ? base : `${base}-${i}`;
    const existing = await db.query.orders.findFirst({
      where: and(eq(orders.orderId, candidate), eq(orders.userId, userId), orderNotDeleted),
      columns: { id: true },
    });
    if (!existing) return candidate;
  }

  throw new OrderDraftError(409, "Could not allocate a unique clone order number");
}

/**
 * Clone any visible shipment/order into a new editable draft.
 *
 * The clone deliberately drops courier booking state: AWB, courier, provider,
 * label, tracking, rate and wallet/COD side effects are not copied. The seller
 * reviews the draft and chooses a courier again before any live shipment exists.
 */
export async function cloneOrderToDraft(orderId: string, userId: string): Promise<OrderRow> {
  const source = await db.query.orders.findFirst({
    where: and(eq(orders.id, orderId), eq(orders.userId, userId), orderNotDeleted),
  });
  if (!source) {
    throw new OrderDraftError(404, "Order not found");
  }

  const metadata = metadataOf(source as DraftRow);
  const address = (source.deliveryAddress ?? {}) as Record<string, unknown>;
  const dims = dimensionsOf(source as DraftRow);
  const clonedOrderId = await uniqueCloneOrderId(userId, source.orderId);
  const orderType = text(source.orderType).toUpperCase() === "B2B" ? "B2B" : "B2C";
  const draftInput: DraftOrderInput = {
    userId,
    orderId: clonedOrderId,
    orderType,
    orderDate: text(metadata.orderDate) || undefined,
    paymentType: source.paymentMode === "cod" || source.paymentMode === "prepaid" ? source.paymentMode : undefined,
    buyerName: text(address.contactName),
    buyerPhone: text(address.phone),
    buyerEmail: text(address.email) || undefined,
    address: text(address.addressLine1),
    address2: text(address.addressLine2) || undefined,
    city: text(address.city),
    state: text(address.state),
    pincode: text(address.pincode),
    weight: source.weight ?? undefined,
    length: dims.length ?? undefined,
    breadth: dims.breadth ?? undefined,
    height: dims.height ?? undefined,
    products: cleanProductItems(source.items),
    orderAmount: numeric(source.declaredValue),
    codAmount: numeric(source.codAmount),
    discount: numeric(metadata.discount),
    pickupAddressId: source.pickupAddressId ?? undefined,
    preferredPickupDate: text(metadata.preferredPickupDate) || undefined,
    preferredPickupTime: text(metadata.preferredPickupTime) || undefined,
    companyName: text(metadata.companyName) || undefined,
    companyGst: text(metadata.companyGst) || undefined,
    packages: Array.isArray(metadata.packages) ? metadata.packages as DraftOrderInput["packages"] : undefined,
    invoices: Array.isArray(metadata.invoices) ? metadata.invoices as DraftOrderInput["invoices"] : undefined,
  };
  const draftRow = toDraftRow(draftInput);
  const total = numeric(source.declaredValue);
  const cod = numeric(source.codAmount);
  const financialSnapshot = {
    version: 1,
    total,
    paid: Math.max(total - cod, 0),
    cod,
    productSubtotal: productSubtotal(source.items),
    capturedAt: new Date().toISOString(),
  };

  const [created] = await db
    .insert(orders)
    .values({
      ...draftRow,
      metadata: {
        ...(draftRow.metadata as Record<string, unknown>),
        source: {
          channel: "cloned_order",
          platform: null,
          storeName: "Cloned shipment",
          storeDomain: null,
          externalOrderNumber: source.orderId,
          externalOrderId: source.id,
        },
        clonedFrom: {
          id: source.id,
          orderId: source.orderId,
          systemOrderId: source.systemOrderId,
          awb: source.awb,
          clonedAt: new Date().toISOString(),
        },
        // Preserve the exact financial state across repeated clones. The
        // product subtotal is only the edit-detection baseline; total/COD are
        // the authoritative values until the seller changes financial inputs.
        financialSnapshot,
      },
    })
    .returning();

  logger.info(`${TAG} Cloned order ${source.id} (${source.orderId}) into draft ${created.id} (${clonedOrderId})`);
  return created;
}

/**
 * Update an existing draft. Only rows the user owns that are still drafts
 * (never-booked) can be edited this way.
 */
export async function updateDraftOrder(
  draftId: string,
  input: DraftOrderInput,
): Promise<OrderRow> {
  await validateBookingStaff(input);
  const existing = await db.query.orders.findFirst({
    where: and(eq(orders.id, draftId), eq(orders.userId, input.userId), orderNotDeleted),
    columns: { id: true, status: true, orderId: true, metadata: true, declaredValue: true, codAmount: true, items: true },
  });
  if (!existing) {
    throw new OrderDraftError(404, "Draft order not found");
  }
  if (existing.status !== DRAFT_STATUS && existing.status !== "draft") {
    throw new OrderDraftError(400, "Only un-booked draft orders can be edited");
  }

  // Guard against colliding with a *different* order that already uses the new
  // orderId (allow keeping the draft's own orderId).
  if (input.orderId !== existing.orderId) {
    const dupe = await db.query.orders.findFirst({
      where: and(eq(orders.orderId, input.orderId), eq(orders.userId, input.userId), orderNotDeleted),
      columns: { id: true },
    });
    if (dupe && dupe.id !== draftId) {
      throw new OrderDraftError(400, `Order number "${input.orderId}" already exists`);
    }
  }

  // `toDraftRow` rebuilds `metadata` from the submitted form, which knows
  // nothing about where the order came from — so an edit would otherwise erase
  // the store provenance the Channel badge is drawn from.
  const [updated] = await db
    .update(orders)
    .set({ ...toDraftRow(input), metadata: sql`coalesce(${orders.metadata}, '{}'::jsonb) || ${JSON.stringify(draftMetadataForUpdate(existing, input))}::jsonb ||
      CASE WHEN ${orders.metadata} ? 'sellerConfirmation' THEN jsonb_build_object('sellerConfirmation', ${orders.metadata}->'sellerConfirmation') ELSE '{}'::jsonb END ||
      CASE WHEN ${orders.metadata} ? 'sellerConfirmationHistory' THEN jsonb_build_object('sellerConfirmationHistory',${orders.metadata}->'sellerConfirmationHistory') ELSE '{}'::jsonb END` })
    .where(and(eq(orders.id, draftId), eq(orders.userId, input.userId), inArray(orders.status, [DRAFT_STATUS, "draft"]), isNull(orders.awb), orderNotDeleted))
    .returning();
  if (!updated) throw new OrderDraftError(409, "This draft changed or was booked. Refresh before editing.");
  logger.info(`${TAG} Draft updated — ${updated.id} (${input.orderId})`);
  return updated;
}

/**
 * Delete drafts — soft: the row is stamped `deletedAt` and drops out of every
 * list and count, but nothing is destroyed, so a mistaken delete is recoverable
 * and the audit trail survives.
 *
 * Only un-booked drafts the user owns can go: a booked order is cancelled (with
 * its refund), never deleted. Already-deleted rows are excluded by the same
 * predicate, so a repeated request is a no-op rather than a resurrection.
 *
 * Returns the ids actually deleted — the caller reports the rest per-row rather
 * than failing the whole selection.
 */
async function softDeleteDrafts(draftIds: string[], userId: string): Promise<Set<string>> {
  if (draftIds.length === 0) return new Set();
  const deleted = await db
    .update(orders)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        inArray(orders.id, draftIds),
        eq(orders.userId, userId),
        inArray(orders.status, [DRAFT_STATUS, "draft"]),
        orderNotDeleted,
      ),
    )
    .returning({ id: orders.id });
  return new Set(deleted.map((d) => d.id));
}

/** Delete one draft. */
export async function deleteDraftOrder(draftId: string, userId: string): Promise<void> {
  const deleted = await softDeleteDrafts([draftId], userId);
  if (deleted.size === 0) {
    throw new OrderDraftError(404, "Draft order not found or already booked");
  }
  logger.info(`${TAG} Draft deleted — ${draftId}`);
}

export interface BulkDeleteDraftsResult {
  total: number;
  successCount: number;
  failedCount: number;
  results: Array<{ id: string; success: boolean; error?: string }>;
}

/** Delete a selection of drafts in one statement. Partial success is normal. */
export async function bulkDeleteDrafts(
  draftIds: string[],
  userId: string,
): Promise<BulkDeleteDraftsResult> {
  const deleted = await softDeleteDrafts(draftIds, userId);
  const results = draftIds.map((id) =>
    deleted.has(id)
      ? { id, success: true }
      : { id, success: false, error: "Not found, already booked, or already deleted" },
  );
  logger.info(`${TAG} Bulk delete — userId=${userId}, ${deleted.size}/${draftIds.length} deleted`);
  return {
    total: draftIds.length,
    successCount: deleted.size,
    failedCount: draftIds.length - deleted.size,
    results,
  };
}

/** Bulk-create draft orders (used by the bulk wizard for rows a seller defers). */
export async function bulkCreateDraftOrders(
  inputs: DraftOrderInput[],
): Promise<{ total: number; successCount: number; failedCount: number; results: Array<{ orderId: string; success: boolean; id?: string; error?: string }> }> {
  const results: Array<{ orderId: string; success: boolean; id?: string; error?: string }> = [];
  const seen = new Set<string>();

  for (const input of inputs) {
    try {
      // In-request duplicate guard (the DB unique index is the source of truth).
      const uniqueKey = `${input.userId}:${input.orderId}`;
      if (seen.has(uniqueKey)) {
        throw new OrderDraftError(400, `Duplicate order number "${input.orderId}" in this batch`);
      }
      seen.add(uniqueKey);
      const created = await createDraftOrder(input);
      results.push({ orderId: input.orderId, success: true, id: created.id });
    } catch (err) {
      results.push({
        orderId: input.orderId,
        success: false,
        error: err instanceof Error ? err.message : "Failed to save draft",
      });
    }
  }

  const successCount = results.filter((r) => r.success).length;
  return {
    total: inputs.length,
    successCount,
    failedCount: inputs.length - successCount,
    results,
  };
}

function optionalText(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  const textValue = String(v).trim();
  return textValue ? textValue : undefined;
}

function optionalNumber(v: unknown): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function numeric(v: unknown): number {
  if (v === null || v === undefined || v === "") return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function productSubtotal(items: unknown): number {
  return cleanProductItems(items).reduce(
    (sum, item) => sum + numeric(item.unitPrice) * Math.max(1, Math.trunc(numeric(item.quantity) || 1)),
    0,
  );
}

function cleanProductItem(item: unknown): DraftProductItem {
  const raw = item && typeof item === "object" ? { ...(item as Record<string, unknown>) } : {};
  const cleaned: Record<string, unknown> = {
    ...raw,
    name: optionalText(raw.name) ?? "",
    unitPrice: numeric(raw.unitPrice),
    quantity: Math.max(1, Math.trunc(numeric(raw.quantity) || 1)),
  };

  for (const key of ["description", "sku", "size", "color", "variantTitle", "variantId", "productId", "hsn", "sourceOrderId"]) {
    const value = optionalText(cleaned[key]);
    if (value) cleaned[key] = value;
    else delete cleaned[key];
  }

  const taxRate = optionalNumber(cleaned.taxRate);
  if (taxRate === undefined) delete cleaned.taxRate;
  else cleaned.taxRate = taxRate;

  if (Array.isArray(cleaned.variantOptions)) {
    const options = cleaned.variantOptions.map(optionalText).filter((value): value is string => Boolean(value));
    if (options.length > 0) cleaned.variantOptions = options;
    else delete cleaned.variantOptions;
  }

  if (Array.isArray(cleaned.properties)) {
    const properties = cleaned.properties
      .map((property) => {
        const prop = property && typeof property === "object" ? property as Record<string, unknown> : {};
        return {
          name: optionalText(prop.name) ?? "",
          value: optionalText(prop.value) ?? "",
        };
      })
      .filter((property) => property.name || property.value);
    if (properties.length > 0) cleaned.properties = properties;
    else delete cleaned.properties;
  }

  return cleaned as DraftProductItem;
}

function cleanProductItems(items: unknown): DraftProductItem[] {
  return Array.isArray(items) ? items.map(cleanProductItem) : [];
}

function text(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function addressKey(row: DraftRow): string {
  const addr = (row.deliveryAddress ?? {}) as Record<string, unknown>;
  return [
    addr.contactName,
    addr.phone,
    addr.addressLine1,
    addr.addressLine2,
    addr.city,
    addr.state,
    addr.pincode,
  ].map((v) => text(v).toLowerCase()).join("|");
}

function metadataOf(row: DraftRow): Record<string, unknown> {
  return (row.metadata ?? {}) as Record<string, unknown>;
}

function dimensionsOf(row: DraftRow): { length?: number | null; breadth?: number | null; height?: number | null } {
  return (row.dimensions ?? {}) as { length?: number | null; breadth?: number | null; height?: number | null };
}

function mergedSources(rows: DraftRow[]) {
  const sources = rows
    .map((row) => metadataOf(row).source)
    .filter((source): source is Record<string, unknown> => Boolean(source) && typeof source === "object");
  if (sources.length === 0) return {};
  return {
    source: {
      channel: "merged_orders",
      platform: sources.every((s) => text(s.platform) === text(sources[0].platform)) ? text(sources[0].platform) : "mixed",
      storeName: sources.every((s) => text(s.storeName) === text(sources[0].storeName)) ? text(sources[0].storeName) : "Multiple stores",
      storeDomain: sources.every((s) => text(s.storeDomain) === text(sources[0].storeDomain)) ? text(sources[0].storeDomain) : null,
      externalOrderNumber: rows.map((row) => row.orderId).join(", "),
      externalOrderId: null,
    },
    mergedSources: sources,
  };
}

export interface MergeDraftsResult {
  order: OrderRow;
  mergedCount: number;
  sourceOrderIds: string[];
}

/**
 * Merge selected un-booked drafts into the first selected draft. The remaining
 * drafts are soft-deleted, and any storefront links are repointed to the merged
 * draft so shipment tracking can still be written back to every external order.
 */
export async function mergeDraftOrders(
  draftIds: string[],
  userId: string,
): Promise<MergeDraftsResult> {
  if (draftIds.length < 2) {
    throw new OrderDraftError(400, "Select at least two drafts to merge");
  }
  if (draftIds.length > 50) {
    throw new OrderDraftError(400, "Merge at most 50 drafts at a time");
  }

  const uniqueIds = [...new Set(draftIds)];
  if (uniqueIds.length !== draftIds.length) {
    throw new OrderDraftError(400, "Duplicate draft selected");
  }

  const rows = await db.query.orders.findMany({
    where: and(inArray(orders.id, uniqueIds), eq(orders.userId, userId), orderNotDeleted),
    columns: {
      id: true,
      userId: true,
      orderId: true,
      orderType: true,
      status: true,
      paymentMode: true,
      customer: true,
      deliveryAddress: true,
      items: true,
      weight: true,
      dimensions: true,
      declaredValue: true,
      codAmount: true,
      pickupAddressId: true,
      metadata: true,
      createdAt: true,
    },
  });
  const byId = new Map(rows.map((row) => [row.id, row as DraftRow]));
  const ordered = uniqueIds.map((id) => byId.get(id));

  if (ordered.some((row) => !row)) {
    throw new OrderDraftError(404, "One or more selected drafts were not found");
  }
  const drafts = ordered as DraftRow[];
  for (const row of drafts) {
    if (row.status !== DRAFT_STATUS && row.status !== "draft") {
      throw new OrderDraftError(400, "Only un-booked draft orders can be merged");
    }
  }

  const first = drafts[0];
  const orderType = text(first.orderType).toLowerCase();
  if (drafts.some((row) => text(row.orderType).toLowerCase() !== orderType)) {
    throw new OrderDraftError(400, "Merge B2C drafts with B2C, and B2B drafts with B2B");
  }
  if (drafts.some((row) => row.paymentMode !== first.paymentMode)) {
    throw new OrderDraftError(400, "Selected drafts must use the same payment type");
  }
  if (drafts.some((row) => addressKey(row) !== addressKey(first))) {
    throw new OrderDraftError(400, "Selected drafts must have the same customer and delivery address");
  }

  const allItems = cleanProductItems(drafts.flatMap((row) =>
    (Array.isArray(row.items) ? row.items : []).map((item) => ({
      ...(item as Record<string, unknown>),
      sourceOrderId: row.orderId,
    })),
  ));
  if (allItems.length === 0) {
    throw new OrderDraftError(400, "Selected drafts have no products to merge");
  }

  const declaredValue = drafts.reduce((sum, row) => sum + numeric(row.declaredValue), 0);
  const codAmount = drafts.reduce((sum, row) => sum + numeric(row.codAmount), 0);
  const meta = metadataOf(first);
  const packages = drafts.flatMap((row) => {
    const rowPackages = metadataOf(row).packages;
    return Array.isArray(rowPackages) ? rowPackages : [];
  });
  const invoices = drafts.flatMap((row) => {
    const rowInvoices = metadataOf(row).invoices;
    return Array.isArray(rowInvoices) ? rowInvoices : [];
  });
  const dims = dimensionsOf(first);
  const mergedDimensions =
    orderType === "b2b" && packages.length > 0
      ? {
          length: Math.max(...packages.map((pkg) => numeric((pkg as Record<string, unknown>).length))),
          breadth: Math.max(...packages.map((pkg) => numeric((pkg as Record<string, unknown>).breadth))),
          height: Math.max(...packages.map((pkg) => numeric((pkg as Record<string, unknown>).height))),
        }
      : dims;
  const mergedWeight =
    orderType === "b2b" && packages.length > 0
      ? Math.ceil(packages.reduce((sum, pkg) => {
          const p = pkg as Record<string, unknown>;
          return sum + numeric(p.weight) * Math.max(1, Math.floor(numeric(p.quantity) || 1));
        }, 0) * 1000)
      : drafts.reduce((sum, row) => sum + numeric(row.weight), 0);

  const [updated] = await db.transaction(async (tx) => {
    const [primary] = await tx
      .update(orders)
      .set({
        orderId: first.orderId,
        items: allItems,
        weight: mergedWeight || first.weight,
        dimensions: mergedDimensions,
        declaredValue: String(declaredValue),
        codAmount: String(codAmount),
        pickupAddressId: first.pickupAddressId,
        metadata: {
          ...meta,
          ...mergedSources(drafts),
          mergedOrderIds: drafts.map((row) => row.orderId),
          mergedDraftIds: drafts.map((row) => row.id),
          ...(orderType === "b2b" && {
            packages,
            invoices,
          }),
        },
        updatedAt: new Date(),
      })
      .where(and(eq(orders.id, first.id), eq(orders.userId, userId), inArray(orders.status, [DRAFT_STATUS, "draft"]), orderNotDeleted))
      .returning();

    if (!primary) {
      throw new OrderDraftError(400, "Primary draft is no longer mergeable");
    }

    const secondaryIds = drafts.slice(1).map((row) => row.id);
    await tx
      .update(orders)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(and(inArray(orders.id, secondaryIds), eq(orders.userId, userId), inArray(orders.status, [DRAFT_STATUS, "draft"]), orderNotDeleted));

    await tx
      .update(storeOrders)
      .set({ orderId: first.id, updatedAt: new Date() })
      .where(and(inArray(storeOrders.orderId, uniqueIds), eq(storeOrders.userId, userId)));

    return [primary];
  });

  logger.info(`${TAG} Merged ${drafts.length} drafts into ${updated.id} (${updated.orderId})`);
  return {
    order: updated,
    mergedCount: drafts.length,
    sourceOrderIds: drafts.map((row) => row.orderId),
  };
}
