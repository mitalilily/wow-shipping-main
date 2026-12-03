import { and, eq, sql } from "drizzle-orm";

import { db } from "../../config/db.js";
import { orders, orderNotDeleted, storeOrders } from "../../db/schema.js";
import logger from "../../config/logger.js";
import { DRAFT_STATUS } from "../orderDraft.js";
import type { NormalizedOrder, StorePlatform } from "./types.js";
import type { StoreIntegrationRow } from "./integration.js";
import { toIstDateString } from "../../utils/normalizeDate.js";
import { storedLabelDownloadAudit } from "../../utils/orderMetadata.js";
import { packageDefaults,type PackageDefault } from '../operationalSettings.js';

const TAG = "[StoreOrderImport]";

/**
 * Turns a NormalizedOrder into an internal draft order, exactly once.
 *
 * The idempotency boundary is `store_orders (integration_id, external_order_id)`
 * — a unique index, so the four ways an order can arrive (initial sync, manual
 * sync, webhook, redelivered webhook) converge on one internal order even when
 * two of them run at the same moment.
 *
 * Imported orders land as *drafts* (`ready_to_ship`): they carry no AWB, no
 * courier and no wallet debit, and the seller ships them from the existing
 * drafts screen. That is deliberate — a storefront order must never book a
 * courier and spend a seller's balance without them choosing a courier.
 */

/** Fallback package details when the storefront doesn't know them. */
const DEFAULT_WEIGHT_GRAMS = 500;
const DEFAULT_DIMENSION_CM = 10;

export interface ImportResult {
  action: "created" | "updated" | "skipped" | "failed";
  internalOrderId?: string;
  storeOrderId?: string;
  reason?: string;
}

function platformTag(platform: StorePlatform): string {
  return platform === "shopify" ? "SHP" : "WOO";
}

/** Store-order numbers can contain characters our order id column shouldn't. */
function sanitizeOrderNumber(value: string): string {
  const cleaned = value.trim().replace(/[^\w\-#/.]/g, "").slice(0, 100);
  return cleaned || `EXT-${Date.now()}`;
}

function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const e = err as { code?: string; constraint?: string };
  if (e?.code !== "23505") return false;
  return constraint ? e.constraint === constraint : true;
}

/**
 * Re-run a transaction once if it lost a unique-index race. The losing side of
 * a real race (two importers picking the same free order number in the same
 * millisecond) needs a *new* transaction — the aborted one can't continue.
 */
async function withUniqueRetry<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    return run();
  }
}

/**
 * Shopify reports "fulfilled" (and "partial" once some items ship);
 * WooCommerce maps its "completed" status onto the same word. Either way the
 * goods have left the seller — there is nothing for us to book.
 */
function isFulfilledAtStore(normalized: NormalizedOrder): boolean {
  const status = normalized.fulfillmentStatus?.toLowerCase() ?? "";
  return status === "fulfilled" || status === "partial" || status === "restocked";
}

function buildOrderValues(
  integration: StoreIntegrationRow,
  normalized: NormalizedOrder,
  orderNumber: string,
  defaults:PackageDefault[] = [],
) {
  const settings = (integration.settings ?? {}) as Record<string, unknown>;
  const addr = normalized.shippingAddress ?? normalized.billingAddress;
  const weight =
    normalized.weightGrams && normalized.weightGrams > 0
      ? normalized.weightGrams
      : Number(settings.defaultWeightGrams ?? DEFAULT_WEIGHT_GRAMS);
  const dim = Number(settings.defaultDimensionCm ?? DEFAULT_DIMENSION_CM);
  const preset = settings.defaultDimensionCm==null ? defaults.find(row=>row.weight>=weight) : undefined;

  return {
    userId: integration.userId,
    orderId: orderNumber,
    orderType: "b2c",
    status: DRAFT_STATUS,
    paymentMode: normalized.paymentMode,
    courierId: null,
    serviceProvider: null,
    awb: null,
    // Imported drafts have no pickup address yet — the seller picks one when
    // shipping, the same as a CSV-uploaded draft.
    pickupAddressId: null,
    customer: {
      name: normalized.customer.name,
      phone: normalized.customer.phone ?? addr?.phone ?? "",
      email: normalized.customer.email,
    },
    deliveryAddress: {
      contactName: addr?.name ?? normalized.customer.name,
      phone: addr?.phone ?? normalized.customer.phone ?? "",
      email: addr?.email ?? normalized.customer.email,
      addressLine1: addr?.addressLine1 ?? "",
      addressLine2: addr?.addressLine2,
      city: addr?.city ?? "",
      state: addr?.state ?? "",
      country: addr?.country ?? "India",
      pincode: addr?.pincode ?? "",
    },
    items: normalized.lineItems.map((li) => ({
      name: li.name,
      sku: li.sku,
      size: li.size,
      color: li.color,
      variantTitle: li.variantTitle,
      variantId: li.variantId,
      productId: li.productId,
      variantOptions: li.variantOptions,
      properties: li.properties,
      unitPrice: li.unitPrice,
      quantity: li.quantity,
    })),
    weight,
    dimensions: { length: preset?.length??dim, breadth: preset?.breadth??dim, height: preset?.height??dim },
    declaredValue: String(normalized.totalAmount),
    // Shopify partial payments remain COD, but only the outstanding balance is
    // collected/remitted. Keep declaredValue at the full order total for labels.
    codAmount: String(
      normalized.paymentMode === "cod"
        ? Math.max(0, Number(normalized.collectableAmount ?? normalized.totalAmount))
        : 0,
    ),
    rateSnapshot: null,
    metadata: {
      // Date-only, like every other order source. `metadata.orderDate` is an
      // untyped JSON string that flows straight into courier payloads
      // (Shiprocket `order_date`, Ekart `invoice_date`) and into the ship form,
      // both of which expect YYYY-MM-DD — a full ISO timestamp here 400s the
      // ship-draft call and would reach the courier on the bulk path.
      //
      // IST, not `toISOString().slice(0,10)`: the store gives us an instant, and
      // reading it in UTC dates every order placed between midnight and 05:30 IST
      // to the previous day — which is not the date the seller sees in their store.
      orderDate: toIstDateString(normalized.createdAt) ?? undefined,
      discount: normalized.discountAmount,
      /**
       * Provenance. `source.platform` is what the drafts screen badges, and
       * what tells the shipment layer there is a store to notify.
       */
      source: {
        channel: "store_integration",
        platform: normalized.externalPlatform,
        integrationId: integration.id,
        externalOrderId: normalized.externalOrderId,
        externalOrderNumber: normalized.orderNumber,
        storeDomain: integration.storeUrl.replace(/^https?:\/\//, ""),
        /**
         * The label the seller gave this store, if any. Someone running three
         * shops named them for a reason — "Retail" reads better on an order row
         * than a myshopify subdomain nobody chose.
         */
        storeName: integration.name,
      },
      storeOrder: {
        currency: normalized.currency,
        paymentStatus: normalized.paymentStatus,
        fulfillmentStatus: normalized.fulfillmentStatus,
        orderStatus: normalized.orderStatus,
        subtotal: normalized.subtotal,
        shippingAmount: normalized.shippingAmount,
        discountAmount: normalized.discountAmount,
        taxAmount: normalized.taxAmount,
        totalAmount: normalized.totalAmount,
        outstandingAmount: normalized.paymentMode === "cod"
          ? normalized.collectableAmount
          : 0,
      },
      // Shopify subtotal/total values are already net of storefront discounts.
      // Keep the original discount for display/audit, but never send it to the
      // courier as a second deduction during booking.
      ...(normalized.externalPlatform === "shopify" && {
        discountIncludedInTotal: true,
        bookingDiscount: 0,
      }),
    },
    updatedAt: new Date(),
  };
}

/**
 * Insert the draft, giving way on a per-seller order-number collision. A seller
 * can already have a manual order numbered "1002"; we suffix rather than fail,
 * because refusing the import would silently drop a real storefront order.
 *
 * The free number is *looked up* before inserting rather than found by
 * retrying failed inserts: this runs inside a transaction, and in Postgres one
 * failed statement aborts the whole transaction — every retry after it would
 * fail with "current transaction is aborted". A genuine race still throws
 * 23505, which the caller retries as a fresh transaction.
 */
async function insertDraft(
  tx: typeof db,
  values: ReturnType<typeof buildOrderValues>,
  platform: StorePlatform,
): Promise<{ id: string; orderId: string }> {
  const base = values.orderId;
  let candidate = base;

  for (let attempt = 0; attempt < 6; attempt++) {
    candidate = attempt === 0 ? base : `${base}-${platformTag(platform)}${attempt}`;
    const taken = await tx
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.orderId, candidate), eq(orders.userId, values.userId), orderNotDeleted))
      .limit(1);
    if (taken.length === 0) break;
    if (attempt === 5) {
      throw new Error(`Could not allocate a unique order number for "${base}"`);
    }
  }

  const [created] = await tx
    .insert(orders)
    .values({ ...values, orderId: candidate })
    .returning({ id: orders.id, orderId: orders.orderId });
  return created;
}

/**
 * Import (or re-import) one normalized order.
 *
 * Updates only ever touch an order that is still an un-booked draft. Once a
 * seller has booked it, the courier and the buyer are committed and a later
 * store edit must not rewrite the address, the COD amount or the status —
 * so those arrive as a link-row snapshot update and nothing else.
 */
export async function importNormalizedOrder(
  integration: StoreIntegrationRow,
  normalized: NormalizedOrder,
): Promise<ImportResult> {
  const platform = integration.platform as StorePlatform;
  const defaults = await packageDefaults(integration.userId);
  const existingLink = await db.query.storeOrders.findFirst({
    where: and(
      eq(storeOrders.integrationId, integration.id),
      eq(storeOrders.externalOrderId, normalized.externalOrderId),
    ),
  });

  const linkSnapshot = {
    externalOrderNumber: normalized.orderNumber.slice(0, 128),
    normalized: normalized as unknown as Record<string, unknown>,
    externalStatus: normalized.orderStatus.slice(0, 64),
    financialStatus: normalized.paymentStatus.slice(0, 64),
    fulfillmentStatus: normalized.fulfillmentStatus.slice(0, 64),
    externalUpdatedAt: normalized.updatedAt,
    updatedAt: new Date(),
  };

  // ── Already imported ──
  if (existingLink) {
    // Out-of-order delivery: a webhook that is older than what we already have
    // must not roll the snapshot back.
    if (
      existingLink.externalUpdatedAt &&
      normalized.updatedAt.getTime() < existingLink.externalUpdatedAt.getTime()
    ) {
      logger.info(
        `${TAG} Stale update for ${platform} order ${normalized.externalOrderId} — ignored`,
      );
      return { action: "skipped", storeOrderId: existingLink.id, reason: "stale_update" };
    }

    await db
      .update(storeOrders)
      .set({ ...linkSnapshot, syncStatus: "imported", lastError: null })
      .where(eq(storeOrders.id, existingLink.id));

    if (!existingLink.orderId) {
      // A previous import failed before the order row existed — create it now.
      const values = buildOrderValues(integration, normalized, sanitizeOrderNumber(normalized.orderNumber),defaults);
      const created = await insertDraft(db, values, platform);
      await db
        .update(storeOrders)
        .set({ orderId: created.id, syncStatus: "imported", updatedAt: new Date() })
        .where(eq(storeOrders.id, existingLink.id));
      return { action: "created", internalOrderId: created.id, storeOrderId: existingLink.id };
    }

    const internal = await db.query.orders.findFirst({
      where: eq(orders.id, existingLink.orderId),
      columns: { id: true, status: true, awb: true, deletedAt: true },
    });

    if (!internal || internal.deletedAt) {
      return { action: "skipped", storeOrderId: existingLink.id, reason: "order_deleted" };
    }

    const stillDraft = internal.status === DRAFT_STATUS || internal.status === "draft";
    if (!stillDraft) {
      logger.info(
        `${TAG} ${platform} order ${normalized.externalOrderId} already booked (AWB ${internal.awb}) — snapshot updated only`,
      );
      return { action: "skipped", storeOrderId: existingLink.id, reason: "already_booked" };
    }

    if (normalized.cancelled) {
      // Cancelled at the store before it shipped: retire the draft so nobody
      // ships an order the buyer has already cancelled.
      await db
        .update(orders)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(orders.id, internal.id), eq(orders.status, DRAFT_STATUS), orderNotDeleted));
      await db
        .update(storeOrders)
        .set({ syncStatus: "cancelled_at_store", updatedAt: new Date() })
        .where(eq(storeOrders.id, existingLink.id));
      logger.info(`${TAG} ${platform} order ${normalized.externalOrderId} cancelled at store — draft removed`);
      return { action: "updated", internalOrderId: internal.id, storeOrderId: existingLink.id };
    }

    const values = buildOrderValues(integration, normalized, "",defaults);
    const { orderId: _ignored, userId: _userId, ...patch } = values;
    await db
      .update(orders)
      .set({ ...patch, metadata: sql`${JSON.stringify(patch.metadata)}::jsonb ||
        CASE WHEN ${orders.metadata} ? 'sellerConfirmation' THEN jsonb_build_object('sellerConfirmation', ${orders.metadata}->'sellerConfirmation') ELSE '{}'::jsonb END ||
        CASE WHEN ${orders.metadata} ? 'sellerConfirmationHistory' THEN jsonb_build_object('sellerConfirmationHistory',${orders.metadata}->'sellerConfirmationHistory') ELSE '{}'::jsonb END || ${storedLabelDownloadAudit}` })
      // Status-conditional: if it got booked between the read and this write,
      // the update matches nothing rather than rewriting a live shipment.
      .where(and(eq(orders.id, internal.id), eq(orders.status, DRAFT_STATUS), orderNotDeleted));

    return { action: "updated", internalOrderId: internal.id, storeOrderId: existingLink.id };
  }

  // ── First time ──
  if (isFulfilledAtStore(normalized)) {
    /**
     * The merchant already shipped this one themselves — typically the tail of
     * the 30-day backfill on a store that has been trading for years. Importing
     * it would drop weeks of completed orders into New Orders as if they still
     * needed shipping. Record the link so the id stays claimed and a later
     * webhook doesn't re-import it, but create no draft.
     */
    const [link] = await db
      .insert(storeOrders)
      .values({
        integrationId: integration.id,
        userId: integration.userId,
        platform,
        externalOrderId: normalized.externalOrderId,
        ...linkSnapshot,
        syncStatus: "fulfilled_at_store",
      })
      .onConflictDoNothing()
      .returning();
    return { action: "skipped", storeOrderId: link?.id, reason: "fulfilled_at_store" };
  }

  if (normalized.cancelled) {
    // Nothing to ship — record it so a later webhook doesn't resurrect it.
    const [link] = await db
      .insert(storeOrders)
      .values({
        integrationId: integration.id,
        userId: integration.userId,
        platform,
        externalOrderId: normalized.externalOrderId,
        ...linkSnapshot,
        syncStatus: "cancelled_at_store",
      })
      .onConflictDoNothing()
      .returning();
    return { action: "skipped", storeOrderId: link?.id, reason: "cancelled_at_store" };
  }

  try {
    return await withUniqueRetry(async () => db.transaction(async (tx) => {
      // Claim the external id first: the unique index is what makes two
      // concurrent importers produce one order instead of two.
      const [link] = await (tx as unknown as typeof db)
        .insert(storeOrders)
        .values({
          integrationId: integration.id,
          userId: integration.userId,
          platform,
          externalOrderId: normalized.externalOrderId,
          ...linkSnapshot,
          syncStatus: "importing",
        })
        .onConflictDoNothing()
        .returning();

      if (!link) {
        // Someone else claimed it in this instant — their import wins.
        return { action: "skipped", reason: "concurrent_import" } as ImportResult;
      }

      const values = buildOrderValues(
        integration,
        normalized,
        sanitizeOrderNumber(normalized.orderNumber),
        defaults,
      );
      const created = await insertDraft(tx as unknown as typeof db, values, platform);

      await (tx as unknown as typeof db)
        .update(storeOrders)
        .set({ orderId: created.id, syncStatus: "imported", updatedAt: new Date() })
        .where(eq(storeOrders.id, link.id));

      logger.info(
        `${TAG} Imported ${platform} order ${normalized.externalOrderId} → draft ${created.orderId} (${created.id})`,
      );
      return { action: "created", internalOrderId: created.id, storeOrderId: link.id };
    }));
  } catch (err) {
    logger.error(
      `${TAG} Import failed for ${platform} order ${normalized.externalOrderId} — ${(err as Error).message}`,
    );
    // Leave a breadcrumb so the next sync retries this one specifically.
    await db
      .insert(storeOrders)
      .values({
        integrationId: integration.id,
        userId: integration.userId,
        platform,
        externalOrderId: normalized.externalOrderId,
        ...linkSnapshot,
        syncStatus: "failed",
        lastError: (err as Error).message?.slice(0, 500),
      })
      .onConflictDoUpdate({
        target: [storeOrders.integrationId, storeOrders.externalOrderId],
        set: { syncStatus: "failed", lastError: (err as Error).message?.slice(0, 500), updatedAt: new Date() },
      });
    return { action: "failed", reason: (err as Error).message };
  }
}
