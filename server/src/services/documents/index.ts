import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { PDFDocument as PDFLibDocument } from "pdf-lib";
import { db } from "../../config/db.js";
import { courierBrands, couriers, orders, pickupAddresses, users } from "../../db/schema.js";
import { generateLabel, fetchLogoBuffer } from "./labelGenerator.js";
import { generateInvoice } from "./invoiceGenerator.js";
import {
  generateManifest as buildManifestPdf,
  type ManifestGroup,
  type ManifestLine,
  type ManifestSeller,
} from "./manifestGenerator.js";
import { generateBarcodePng } from "./barcode.js";
import {
  requiresCourierLabel,
  fetchCourierLabel,
  courierLabelUnavailableMessage,
} from "./courierLabel.js";
import { uploadDocument, downloadDocument, buildDocumentKey, buildLabelDocumentKey } from "../storage.js";
import { brand } from "../../config/brand.js";
import logger from "../../config/logger.js";
import { AppError } from "../../utils/AppError.js";
import { sellerCourierName } from "../../utils/sellerFacing.js";

const TAG = "[Documents]";

type OrderRow = typeof orders.$inferSelect;

async function courierIdentityVersion(courierId: string | null): Promise<string | null> {
  if (!courierId) return null;
  const courier = await db.query.couriers.findFirst({ where: eq(couriers.id, courierId), columns: { updatedAt: true } });
  return courier?.updatedAt?.toISOString() ?? null;
}

/**
 * Generate (or return cached) shipping label for an order.
 *
 * Most orders print the house label. Carriers that issue their own — Amazon
 * Shipping, whose hubs sort on a routing block only they can fill in — get the
 * carrier's PDF fetched from the aggregator instead, and an error rather than
 * a substitute when it can't be retrieved. See documents/courierLabel.ts.
 */
export async function getOrderLabel(
  order: OrderRow,
): Promise<{ buffer: Buffer; contentType: string }> {
  if (!order.awb) throw new AppError(400, "Book the order before generating its shipping label.");
  const needsCourierLabel = await requiresCourierLabel(order);
  const identityVersion = needsCourierLabel ? null : await courierIdentityVersion(order.courierId);

  // A cached label is only reusable if it was produced the way this order needs
  // one. Orders booked before this rule existed have a HOUSE label sitting in
  // storage under `labelUrl`; serving that to an Amazon shipment is the exact
  // bug this replaced, so those caches are treated as cold.
  const metadata = (order.metadata as Record<string, unknown> | null) ?? {};
  const cacheIsCourierIssued = metadata.labelSource === "carrier";
  // A label is tied to the AWB printed into its barcode. Older rows may have a
  // labelUrl without this stamp, so treat those caches as stale and regenerate.
  const cacheMatchesAwb = typeof metadata.labelAwb === "string" && metadata.labelAwb === order.awb;
  const cacheUsable = !!order.labelUrl && cacheMatchesAwb && (!needsCourierLabel || cacheIsCourierIssued) &&
    (needsCourierLabel || metadata.labelCourierIdentityVersion === identityVersion);

  if (cacheUsable) {
    try {
      const document = await downloadDocument(order.labelUrl!);
      if (!metadata.labelGeneratedAt) await db.update(orders).set({
        metadata: sql`coalesce(${orders.metadata}, '{}'::jsonb) || jsonb_build_object('labelGenerated', true,
          'labelGeneratedAt', coalesce(${orders.metadata}->>'labelGeneratedAt', ${new Date().toISOString()}::text))`,
      }).where(and(eq(orders.id, order.id), eq(orders.awb, order.awb!)));
      return document;
    } catch {
      logger.warn(`${TAG} Cached label not found for ${order.awb}, regenerating`);
    }
  } else if (order.labelUrl && needsCourierLabel) {
    logger.info(`${TAG} Discarding the house label cached for AWB ${order.awb} — this carrier issues its own`);
  }

  const contentType = "application/pdf";

  if (needsCourierLabel) {
    const courierPdf = await fetchCourierLabel(order);
    if (!courierPdf) throw new AppError(502, courierLabelUnavailableMessage(order));
    logger.info(`${TAG} Carrier label fetched for AWB ${order.awb} (${courierPdf.length} bytes)`);

    const courierKey = buildLabelDocumentKey(order.userId, order.id, order.awb!);
    await uploadDocument(courierKey, courierPdf, contentType);
    await db
      .update(orders)
      .set({
        labelUrl: courierKey,
        // Stamped so the cache check above knows this PDF came from the carrier.
        metadata: sql`COALESCE(${orders.metadata}, '{}'::jsonb) || ${JSON.stringify({ labelSource: "carrier", labelAwb: order.awb, labelGenerated: true })}::jsonb || jsonb_build_object('labelGeneratedAt', coalesce(${orders.metadata}->>'labelGeneratedAt', ${new Date().toISOString()}::text))`,
        updatedAt: new Date(),
      })
      .where(and(eq(orders.id, order.id), eq(orders.awb, order.awb!)));

    return { buffer: courierPdf, contentType };
  }

  const buffer = await generateLabel(order);
  logger.info(`${TAG} Label generated for AWB ${order.awb} (${buffer.length} bytes)`);

  const key = buildLabelDocumentKey(order.userId, order.id, order.awb!);
  await uploadDocument(key, buffer, contentType);
  await db
    .update(orders)
    .set({
      labelUrl: key,
      metadata: sql`COALESCE(${orders.metadata}, '{}'::jsonb) || ${JSON.stringify({ labelSource: "house", labelAwb: order.awb, labelGenerated: true, labelCourierIdentityVersion: identityVersion })}::jsonb || jsonb_build_object('labelGeneratedAt', coalesce(${orders.metadata}->>'labelGeneratedAt', ${new Date().toISOString()}::text))`,
      updatedAt: new Date(),
    })
    .where(and(eq(orders.id, order.id), eq(orders.awb, order.awb!)));

  return { buffer, contentType };
}

/** Render the seller-configured house label for an international AWB. */
export async function generateInternationalHouseLabel(input: {
  userId: string;
  orderId: string;
  awb: string;
  carrier: string;
  createdAt: Date;
  data: Record<string, any>;
}): Promise<Buffer> {
  const data = input.data;
  const deliveryAddress = {
    contactName: data.name ?? data.recipientName ?? data.contactName,
    phone: data.phone ?? data.recipientPhone,
    email: data.email ?? data.recipientEmail,
    addressLine1: data.address ?? data.addressLine1,
    addressLine2: data.address2 ?? data.addressLine2,
    city: data.city,
    state: data.state,
    pincode: data.postalCode ?? data.pincode,
    country: data.country,
  };
  const rawProducts = Array.isArray(data.products) ? data.products : Array.isArray(data.items) ? data.items : [];
  const items = rawProducts.map((product: Record<string, any>) => ({
    name: String(product.name ?? product.description ?? "Goods"),
    quantity: Number(product.quantity ?? 1),
    unitPrice: Number(product.unitPrice ?? product.price ?? 0),
    sku: product.sku ? String(product.sku) : undefined,
    hsn: product.hsn ? String(product.hsn) : undefined,
  }));
  const firstPackage = Array.isArray(data.packages) ? data.packages[0] ?? {} : {};
  const kg = Number(data.weightKg ?? data.weight ?? 0);
  const order = {
    id: input.orderId,
    userId: input.userId,
    orderId: String(data.orderId ?? input.orderId),
    awb: input.awb,
    serviceProvider: String(data.courierDisplayName ?? data.courierName ?? data.serviceName ?? "Courier Partner"),
    courierId: typeof data.courierId === "string" ? data.courierId : null,
    pickupAddressId: typeof data.pickupAddressId === "string" ? data.pickupAddressId : null,
    createdAt: input.createdAt,
    metadata: { orderDate: data.orderDate },
    deliveryAddress,
    items,
    dimensions: {
      length: Number(firstPackage.length ?? data.length ?? 0),
      breadth: Number(firstPackage.breadth ?? firstPackage.width ?? data.breadth ?? data.width ?? 0),
      height: Number(firstPackage.height ?? data.height ?? 0),
    },
    declaredValue: String(data.declaredValue ?? data.invoiceValue ?? 0),
    codAmount: "0",
    paymentMode: "prepaid",
    weight: Number.isFinite(kg) ? kg * 1000 : 0,
  } as OrderRow;
  return generateLabel(order);
}

/**
 * Generate (or return cached) invoice for an order.
 *
 * NOTE: the Drizzle `orders` schema does not currently have a dedicated
 * `invoiceUrl` column (only `labelUrl` and `manifestUrl`). We stash the
 * generated invoice key under `metadata.invoiceUrl` so subsequent calls can
 * reuse it, while still returning the freshly-generated buffer.
 */
export async function getOrderInvoice(
  order: OrderRow,
): Promise<{ buffer: Buffer; contentType: string }> {
  const metadata = (order.metadata as Record<string, unknown> | null) ?? null;
  const identityVersion = await courierIdentityVersion(order.courierId);
  const cachedKey = typeof metadata?.invoiceUrl === "string" ? (metadata.invoiceUrl as string) : null;

  if (cachedKey && metadata?.invoiceCourierIdentityVersion === identityVersion) {
    try {
      return await downloadDocument(cachedKey);
    } catch {
      logger.warn(`${TAG} Cached invoice not found for ${order.awb}, regenerating`);
    }
  }

  const buffer = await generateInvoice(order);
  const contentType = "application/pdf";

  const key = buildDocumentKey(order.userId, order.id, "invoice");
  await uploadDocument(key, buffer, contentType);

  // Stash invoice key inside the `metadata` jsonb blob (no dedicated column).
  await db
    .update(orders)
    .set({
      metadata: sql`COALESCE(${orders.metadata}, '{}'::jsonb) || ${JSON.stringify({ invoiceUrl: key, invoiceCourierIdentityVersion: identityVersion })}::jsonb`,
      updatedAt: new Date(),
    })
    .where(eq(orders.id, order.id));

  logger.info(`${TAG} Invoice generated for order ${order.orderId} (${buffer.length} bytes)`);
  return { buffer, contentType };
}

/* ─────────────────────────── Bulk labels ─────────────────────────── */

/**
 * One PDF holding every selected order's label, a page each, in the order the
 * seller selected them so the printed stack matches the list on screen.
 *
 * Each label is produced by the same {@link getOrderLabel} path a single
 * download uses — cache included — then the pages are merged with pdf-lib. An
 * order whose label can't be produced is reported as skipped rather than
 * silently dropped: a short stack the seller knows about beats a stack that
 * quietly lost a shipment.
 */
export async function generateBulkLabels(
  orderIds: string[],
  userId: string,
): Promise<{ buffer: Buffer; contentType: string; count: number; skipped: string[]; includedOrderIds: string[] }> {
  const rows = await db
    .select()
    .from(orders)
    .where(and(inArray(orders.id, orderIds), eq(orders.userId, userId)));

  if (rows.length === 0) throw new AppError(404, "No orders found");

  // Preserve the caller's ordering — the DB returns rows in whatever order it likes.
  const byId = new Map(rows.map((o) => [o.id, o]));
  const ordered = orderIds.map((id) => byId.get(id)).filter((o): o is OrderRow => !!o);

  // An order with no AWB was never booked — there is nothing to print, and a
  // blank label in the middle of a stack is worse than a shorter stack.
  const printable = ordered.filter((o) => !!o.awb);
  const skipped = ordered.filter((o) => !o.awb).map((o) => o.orderId);

  if (printable.length === 0) {
    throw new AppError(400, "None of the selected orders have an AWB yet — book them first.");
  }

  const labels = await Promise.all(
    printable.map(async (order) => {
      try {
        const { buffer } = await getOrderLabel(order);
        return { order, buffer };
      } catch (err) {
        logger.warn(`${TAG} Bulk labels — label failed for ${order.orderId}: ${(err as Error).message}`);
        return { order, buffer: null };
      }
    }),
  );

  const merged = await PDFLibDocument.create();
  merged.setTitle("Shipping Labels");
  merged.setProducer(brand.name);
  const includedOrderIds: string[] = [];

  for (const { order, buffer } of labels) {
    if (!buffer) {
      skipped.push(order.orderId);
      continue;
    }
    try {
      const src = await PDFLibDocument.load(buffer);
      const pages = await merged.copyPages(src, src.getPageIndices());
      if (!pages.length) throw new Error("Empty label PDF");
      for (const page of pages) merged.addPage(page);
      includedOrderIds.push(order.id);
    } catch (err) {
      // An unreadable PDF is the same failure as one we couldn't generate —
      // drop the page and say so, never substitute another order's label.
      logger.warn(`${TAG} Bulk labels — label for ${order.orderId} is unreadable: ${(err as Error).message}`);
      skipped.push(order.orderId);
    }
  }

  if (merged.getPageCount() === 0) {
    throw new AppError(502, "None of the selected labels could be generated. Please try again shortly.");
  }

  const buffer = Buffer.from(await merged.save());
  const count = merged.getPageCount();
  logger.info(`${TAG} Bulk labels — ${count} page(s), ${skipped.length} skipped (${buffer.length} bytes)`);
  return { buffer, contentType: "application/pdf", count, skipped, includedOrderIds: [...new Set(includedOrderIds)] };
}

/* ─────────────────────── Manifest (brand-wise) ─────────────────────── */

interface OrderItem {
  name?: string;
  quantity?: number;
  sku?: string;
  hsn?: string;
}

/**
 * Manifest numbers are platform-wide and strictly increasing (MANIFEST-0293),
 * which is what a courier executive quotes back when a handover is disputed.
 * A Postgres sequence is the only counter that stays correct under concurrent
 * generation; it is created lazily so no migration has to be applied first.
 */
let manifestSequenceReady: Promise<void> | null = null;

async function nextManifestId(): Promise<string> {
  if (!manifestSequenceReady) {
    manifestSequenceReady = db
      .execute(sql`CREATE SEQUENCE IF NOT EXISTS manifest_number_seq START 1`)
      .then(() => undefined)
      .catch((err) => {
        // Let the next call retry rather than caching a poisoned promise.
        manifestSequenceReady = null;
        throw err;
      });
  }
  await manifestSequenceReady;

  const result = await db.execute<{ n: string }>(sql`SELECT nextval('manifest_number_seq') AS n`);
  const n = Number(result.rows[0]?.n ?? 0);
  return `MANIFEST-${String(n).padStart(4, "0")}`;
}

/** "Sunglasses x 2 (SKU S131)" — one printable line per product. */
function describeItems(items: unknown): string[] {
  const list = Array.isArray(items) ? (items as OrderItem[]) : [];
  return list
    .map((it) => {
      const name = (it?.name ?? "").toString().trim() || "Item";
      const qty = Number(it?.quantity ?? 1);
      const ref = (it?.sku ?? it?.hsn ?? "").toString().trim();
      const suffix = ref ? ` (${it?.sku ? "SKU" : "HSN"} ${ref})` : "";
      return `${name}${qty > 1 ? ` x ${qty}` : ""}${suffix}`;
    })
    .filter(Boolean);
}

function sellerFromPickup(
  name: string,
  pickup: typeof pickupAddresses.$inferSelect | undefined,
  fallback: { address?: string | null; city?: string | null; state?: string | null; pincode?: string | null; contact?: string | null },
): ManifestSeller {
  if (pickup) {
    const line1 = [pickup.addressLine1, pickup.addressLine2, pickup.landmark].filter(Boolean).join(", ");
    const line2 = [pickup.city, pickup.state].filter(Boolean).join(", ");
    return {
      name,
      addressLines: [line1, `${line2}${pickup.pincode ? ` - ${pickup.pincode}` : ""}`].filter(Boolean),
      contact: pickup.phone ?? fallback.contact ?? null,
    };
  }
  const line2 = [fallback.city, fallback.state].filter(Boolean).join(", ");
  return {
    name,
    addressLines: [fallback.address ?? "", `${line2}${fallback.pincode ? ` - ${fallback.pincode}` : ""}`].filter(
      (l) => l.trim().length > 0,
    ),
    contact: fallback.contact ?? null,
  };
}

/**
 * Generate a pickup manifest PDF for a batch of orders.
 *
 * Orders are grouped by courier BRAND (Blue Dart, Delhivery …) and each brand
 * gets its own numbered section starting on a fresh page — a pickup executive
 * only ever signs for the shipments their own brand is collecting. Mixed
 * selections are therefore always safe.
 *
 * `persist` is opt-in: stamping `orders.manifest_url` marks an order as
 * manifested (it gates the "Manifest & Ship" action), so a plain re-download
 * must never do it. The manifest *number*, however, is always stamped onto
 * metadata so the same shipments keep quoting the same id on re-download.
 */
export async function generateManifest(
  orderIds: string[],
  userId: string,
  opts?: { persist?: boolean },
): Promise<{ buffer: Buffer; contentType: string }> {
  const rows = await db
    .select({
      order: orders,
      courierName: sql<string>`coalesce(nullif(${couriers.metaData}->>'displayName',''),${couriers.name})`,
      brandId: courierBrands.id,
      brandName: courierBrands.name,
    })
    .from(orders)
    .leftJoin(couriers, eq(orders.courierId, couriers.id))
    .leftJoin(courierBrands, eq(couriers.brandId, courierBrands.id))
    .where(and(inArray(orders.id, orderIds), eq(orders.userId, userId)))
    .orderBy(asc(orders.orderId));

  if (rows.length === 0) throw new AppError(400, "No orders found for manifest");

  const [seller, pickupRows, logo] = await Promise.all([
    db.query.users.findFirst({ where: eq(users.id, userId) }),
    db.select().from(pickupAddresses).where(eq(pickupAddresses.userId, userId)),
    // Always the platform's own logo — the manifest is our document, never the
    // aggregator's, and never the seller's custom label logo.
    fetchLogoBuffer(null),
  ]);

  const pickupById = new Map(pickupRows.map((p) => [p.id, p]));
  const primaryPickup = pickupRows.find((p) => p.isPrimary) ?? pickupRows[0];
  const sellerName = seller?.businessName?.trim() || seller?.name?.trim() || "Seller";
  const fallbackContact = seller?.contactNumber ?? seller?.phone ?? null;

  // The last-resort label is the order's serviceProvider, which for a manually
  // booked order is a hand-typed courier — but for an aggregator-booked order
  // is the aggregator itself, and the manifest is a seller document. Resolve
  // each distinct value once and drop the ones that name a provider.
  const providerLabels = new Map<string, string>();
  await Promise.all(
    [...new Set(rows.map((r) => r.order.serviceProvider?.trim()).filter(Boolean))].map(
      async (sp) => {
        const safe = await sellerCourierName(null, sp);
        if (safe) providerLabels.set(sp as string, safe);
      },
    ),
  );

  // ── Group by brand (falling back to the courier service, then the account) ──
  const buckets = new Map<string, { label: string; rows: typeof rows }>();
  for (const row of rows) {
    const key = `${row.order.orderType === "b2b" ? "b2b" : "parcel"}:${row.order.courierId || row.brandId || row.order.serviceProvider || "unassigned"}`;
    const label =
      row.courierName?.trim() ||
      row.brandName?.trim() ||
      providerLabels.get(row.order.serviceProvider?.trim() ?? "") ||
      "Unassigned Courier";
    const bucket = buckets.get(key);
    if (bucket) bucket.rows.push(row);
    else buckets.set(key, { label, rows: [row] });
  }

  const groups: ManifestGroup[] = [];
  const stamped: Array<{ id: string; manifestId: string }> = [];

  for (const bucket of buckets.values()) {
    // Reuse the id these shipments were already manifested under; only mint a
    // new one when the group has no single agreed id yet.
    const existing = new Set(
      bucket.rows.map((r) => ((r.order.metadata as Record<string, unknown> | null)?.manifestId as string) ?? ""),
    );
    const manifestId =
      existing.size === 1 && !existing.has("") ? [...existing][0] : await nextManifestId();

    const lines: ManifestLine[] = await Promise.all(
      bucket.rows.map(async (r) => ({
        orderNo: r.order.orderId,
        awb: r.order.awb ?? "",
        contents: r.order.orderType === "b2b" ? (() => {
          const meta = (r.order.metadata || {}) as Record<string, any>;
          const invoice = Array.isArray(meta.invoices) ? meta.invoices[0] : null;
          const boxes = Array.isArray(meta.packages) ? meta.packages.reduce((n: number, p: any) => n + Number(p.quantity || 1), 0) : 0;
          return [
            `Invoice: ${invoice?.invoiceNumber || "—"}  Value: ₹${invoice?.invoiceValue || r.order.declaredValue || "—"}  Boxes: ${boxes || 1}`,
            ...describeItems(r.order.items),
          ];
        })() : describeItems(r.order.items),
        barcodePng: r.order.awb
          ? await generateBarcodePng(r.order.awb, { height: 7, scale: 2, includetext: false }).catch((err) => {
              logger.warn(`${TAG} Manifest barcode failed for AWB=${r.order.awb}: ${err}`);
              return null;
            })
          : null,
      })),
    );

    // Pickup location for this brand's shipments (they usually share one).
    const pickupId = bucket.rows.find((r) => r.order.pickupAddressId)?.order.pickupAddressId ?? null;
    const pickup = (pickupId ? pickupById.get(pickupId) : undefined) ?? primaryPickup;

    groups.push({
      manifestId,
      courierName: bucket.label,
      businessFreight: bucket.rows.every((r) => r.order.orderType === "b2b"),
      lines,
      seller: sellerFromPickup(sellerName, pickup, {
        address: seller?.address,
        city: seller?.city,
        state: seller?.state,
        pincode: seller?.pincode,
        contact: fallbackContact,
      }),
    });

    for (const r of bucket.rows) stamped.push({ id: r.order.id, manifestId });
  }

  const buffer = await buildManifestPdf({
    platformName: brand.name,
    logo,
    generatedAt: new Date(),
    seller: sellerFromPickup(sellerName, primaryPickup, {
      address: seller?.address,
      city: seller?.city,
      state: seller?.state,
      pincode: seller?.pincode,
      contact: fallbackContact,
    }),
    groups,
  });
  const contentType = "application/pdf";

  // Archiving the PDF is best-effort: a storage outage must not stop the
  // seller from getting the sheet the pickup executive is standing there for.
  const key = buildDocumentKey(userId, `manifest_${Date.now()}`, "manifest");
  let archived = true;
  try {
    await uploadDocument(key, buffer, contentType);
  } catch (err) {
    archived = false;
    logger.warn(`${TAG} Manifest archive upload failed: ${(err as Error).message}`);
  }

  for (const { id, manifestId } of stamped) {
    await db
      .update(orders)
      .set({
        // Never point manifest_url at an object that was not stored.
        ...(opts?.persist && archived ? { manifestUrl: key } : {}),
        metadata: sql`COALESCE(${orders.metadata}, '{}'::jsonb) || ${JSON.stringify({ manifestId })}::jsonb`,
        updatedAt: new Date(),
      })
      .where(and(eq(orders.id, id), eq(orders.userId, userId)));
  }

  logger.info(
    `${TAG} Manifest generated for ${rows.length} orders across ${groups.length} courier brand(s) (${buffer.length} bytes)`,
  );
  return { buffer, contentType };
}
