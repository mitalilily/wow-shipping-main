import type { orders } from "../db/schema.js";
import { normalizeRateSnapshotForStatus } from "./rateSnapshot.js";
import { orderLabelGenerated, orderLabelDownloaded } from "./orderWorkflow.js";
import { storedCourierException } from "./courierException.js";

type OrderRow = typeof orders.$inferSelect;

/**
 * Seller-facing courier name for an order.
 *
 * `couriers.name` (resolved via `order.courierId`) is the actual delivery
 * courier the seller should see — e.g. "Delhivery Surface", "Bluedart Surface
 * 1KG". `order.serviceProvider` is the aggregator/integration slug (shiprocket,
 * shipexindia, …) and must NEVER be shown to sellers. When no courier is
 * resolved yet (e.g. a draft with no courier picked), we return null so the UI
 * can render a neutral placeholder instead of leaking the provider.
 */

/**
 * Convert a row from the `orders` table into the shape the existing frontend
 * (built against the old Mongo model) expects.
 *
 * The SQL schema reorganised several fields:
 *  - `rateSnapshot`     → `rate`
 *  - `paymentMode`      → `paymentType`
 *  - `declaredValue`    → `orderAmount` (Postgres numeric → JS number)
 *  - `codAmount`        → number (was a numeric string)
 *  - `items`            → `products`
 *  - `dimensions` JSONB → flat `length` / `breadth` / `height`
 *  - misc fields stashed in `metadata` (orderDate, chargeableWeight, rtoAddress,
 *    providerOrderId, preferredPickup*, B2B fields) → lifted to the top level
 *
 * `_id` is also exposed for frontends that haven't been switched to `id` yet.
 */
/**
 * Metadata keys that identify the aggregator we booked through. They are
 * routing/audit data, never anything a seller needs, and shipping them to the
 * seller panel puts "Ship Rocket" (and its raw API response) one network tab
 * away on a white-labelled product. Admin responses keep them.
 */
const PROVIDER_METADATA_KEYS = [
  "serviceProviderId",
  "serviceProviderName",
  "providerRawResponse",
  "providerShipmentId",
  // Commercial audit evidence is available to authorised admins, but seller
  // order responses should expose only the booked rate already shown in the
  // UI, not the complete platform rate-card configuration.
  "pricingAuditSnapshot",
] as const;

/** Normalized provenance, or null for orders typed straight into the panel. */
function orderSource(meta: Record<string, unknown>): {
  channel: string;
  platform: string | null;
  storeName: string | null;
  storeDomain: string | null;
  externalOrderNumber: string | null;
  externalOrderId: string | null;
} | null {
  const raw = meta.source as Record<string, unknown> | undefined;
  if (!raw || typeof raw !== "object") return null;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const channel = str(raw.channel);
  if (!channel) return null;
  return {
    channel,
    platform: str(raw.platform),
    storeName: str(raw.storeName),
    storeDomain: str(raw.storeDomain),
    externalOrderNumber: str(raw.externalOrderNumber),
    externalOrderId: str(raw.externalOrderId),
  };
}

function stripProviderMetadata(meta: Record<string, unknown>): Record<string, unknown> {
  const clean = { ...meta };
  for (const key of PROVIDER_METADATA_KEYS) delete clean[key];
  return clean;
}

export function serializeOrder<T extends OrderRow & Record<string, unknown>>(
  row: T,
  courierName?: string | null,
  courierLogo?: string | null,
  /** "admin" keeps the provider routing metadata; sellers never see it. */
  audience: "seller" | "admin" = "seller",
) {
  const {
    rateSnapshot,
    paymentMode,
    declaredValue,
    codAmount,
    items,
    dimensions,
    metadata,
    labelPending,
    ...rest
  } = row;

  const dims = (dimensions ?? {}) as { length?: number; breadth?: number; height?: number };
  const meta = (metadata ?? {}) as Record<string, unknown>;

  return {
    ...rest,
    _id: row.id,
    courierException: storedCourierException(metadata),
    sellerConfirmed: ["ready_to_ship", "draft"].includes(row.status) && !row.awb && !!(meta.sellerConfirmation as Record<string, unknown> | undefined)?.confirmedAt,
    labelGenerated: orderLabelGenerated(row),
    labelDownloaded: orderLabelDownloaded(row),
    labelDownloadStatus: orderLabelDownloaded(row) ? "downloaded" as const : labelPending === true ? "pending" as const : null,
    buyerPhone: (row.deliveryAddress as Record<string, unknown> | null)?.phone || (row.customer as Record<string, unknown> | null)?.phone || null,
    // Actual courier name for seller display (never the provider/aggregator).
    courierName: courierName ?? null,
    // Brand mark for that courier (courier_brands.logo_url), null if unmapped.
    courierLogo: courierLogo ?? null,
    rate: normalizeRateSnapshotForStatus(row.status, rateSnapshot),
    // The column stores lowercase ("b2c"/"b2b") but every frontend — seller
    // forms, the bulk-manifest guard, the admin type tag — is written against
    // "B2C"/"B2B". Normalising here (rather than at each `===` site) keeps one
    // casing on the wire; server-side code that queries the column keeps using
    // lowercase, which is why the two drifted apart in the first place.
    orderType: (row.orderType ?? "b2c").toUpperCase() as "B2B" | "B2C",
    paymentType: paymentMode ?? null,
    orderAmount: declaredValue == null ? 0 : Number(declaredValue),
    codAmount: codAmount == null ? 0 : Number(codAmount),
    products: items ?? [],
    length: dims.length ?? null,
    breadth: dims.breadth ?? null,
    height: dims.height ?? null,
    // Lift commonly-read metadata fields so the old frontend doesn't need to
    // know about the metadata bag. The full bag is also exposed for anything
    // that wants the rest.
    orderDate: meta.orderDate ?? null,
    chargeableWeight: meta.chargeableWeight ?? null,
    providerOrderId: meta.providerOrderId ?? null,
    preferredPickupDate: meta.preferredPickupDate ?? null,
    preferredPickupTime: meta.preferredPickupTime ?? null,
    rtoAddress: meta.rtoAddress ?? null,
    companyName: meta.companyName ?? null,
    companyGst: meta.companyGst ?? null,
    packages: meta.packages ?? null,
    invoices: meta.invoices ?? null,
    chargesBreakdown: meta.chargesBreakdown ?? null,
    /**
     * Where the order came from. A seller with two storefronts, CSV uploads and
     * hand-typed orders otherwise sees one undifferentiated list — and when a
     * buyer asks about "order 1002", knowing which shop that number belongs to
     * is the whole question.
     */
    source: orderSource(meta),
    metadata: audience === "admin" ? meta : stripProviderMetadata(meta),
  };
}

export type SerializedOrder = ReturnType<typeof serializeOrder>;
