import { and, eq, gte, inArray, or } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders } from "../db/schema.js";
import {
  processWebhookEvent,
  normalizeShipexTracking,
  normalizeXpressbeesTracking,
  normalizeDelhiveryTracking,
  normalizeDelhiveryB2bTracking,
  normalizeDtdcTracking,
  normalizeShiprocketTracking,
  type NormalizedWebhookPayload,
} from "./webhookProcessor.js";
import { createProvider, loadActiveAccounts, type BaseProvider, type ProviderAccount } from "./providers/index.js";
import logger from "../config/logger.js";
import { normalizeShipmozoTracking } from "./shipmozoTracking.js";

const TAG = "[TrackingPoller]";

// Inlined ORDER_STATUSES so we don't depend on the legacy models file.
type OrderStatus =
  | "created"
  | "processing"
  | "booked"
  | "pickup_initiated"
  | "shipped"
  | "in_transit"
  | "out_for_delivery"
  | "delivered"
  | "ndr"
  | "rto_initiated"
  | "rto_in_transit"
  | "rto_delivered"
  | "cancelled"
  | "lost";

/**
 * Active statuses that need tracking updates.
 * Terminal statuses (delivered, cancelled, rto_delivered, lost) are excluded
 * so we don't waste API calls (and avoid hitting rate limits) on shipments
 * that are already in a final state.
 */
const ACTIVE_STATUSES: OrderStatus[] = [
  "booked",
  "pickup_initiated",
  "shipped",
  "in_transit",
  "out_for_delivery",
  "ndr",
  "rto_initiated",
  "rto_in_transit",
];
const DELIVERY_CORRECTION_RECHECK_DAYS = 30;
// Shiprocket rate-limits Track by AWB. Pace its calls so a full reconciliation
// completes instead of losing the tail of a run to HTTP 429 responses.
const PROVIDER_REQUEST_INTERVAL_MS: Record<string, number> = {
  shiprocket: 1_000,
  shipmozo: 350,
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Provider slugs we actively poll. Each provider must have:
 *   - A `trackOrder(awb)` implementation that returns the raw tracking payload.
 *   - A normalize function that converts that payload to NormalizedWebhookPayload.
 */
const POLL_TARGETS: Array<{
  slug: string;
  normalize: (awb: string, data: Record<string, unknown>) => NormalizedWebhookPayload | null;
}> = [
  { slug: "shipexindia", normalize: normalizeShipexTracking },
  { slug: "ekart", normalize: normalizeEkartPayload },
  { slug: "xpressbees", normalize: normalizeXpressbeesTracking },
  { slug: "xpressbees_b2b", normalize: (awb, data) => {
    const payload = normalizeXpressbeesTracking(awb, data);
    if (payload) payload.provider = "xpressbees_b2b";
    return payload;
  } },
  { slug: "delhivery", normalize: normalizeDelhiveryTracking },
  { slug: "delhivery_b2b", normalize: normalizeDelhiveryB2bTracking },
  { slug: "dtdc", normalize: normalizeDtdcTracking },
  { slug: "shiprocket", normalize: normalizeShiprocketTracking },
  { slug: "shipmozo", normalize: normalizeShipmozoTracking },
];

export interface PollTrackingOptions {
  sellerIds?: string[] | null;
  orderIds?: string[];
  force?: boolean;
  limit?: number;
  /** Restrict a repair/backfill run to one provider without touching others. */
  provider?: string;
}

/**
 * Poll tracking updates for all configured providers.
 *
 * Per provider:
 *   1. Find every order whose `status` is in ACTIVE_STATUSES.
 *   2. Call provider.trackOrder(awb) for each.
 *   3. Normalize the response and feed it through processWebhookEvent.
 */
export async function pollTrackingUpdates(options: PollTrackingOptions = {}): Promise<{
  polled: number;
  updated: number;
  errors: number;
  skipped: number;
}> {
  let polled = 0;
  let updated = 0;
  let errors = 0;
  let skipped = 0;

  const normalizeBySlug = new Map(POLL_TARGETS.map((t) => [t.slug, t.normalize]));

  // Load all active accounts once and group by slug.
  //
  // Polling is opt-out per account (`service_providers.poll_tracking`). A
  // provider whose webhooks we trust needs no pull for ordinary orders. Store
  // integration orders are the exception: when Shopify/WooCommerce missed a
  // courier update, polling is the only way to make the panel catch up.
  const allAccounts = await loadActiveAccounts();
  // Shiprocket webhooks are useful for low-latency updates, but they are not a
  // sufficient source of truth on their own: a missed terminal webhook leaves
  // an order permanently stuck in an active state. Always reconcile active
  // Shiprocket accounts, including legacy rows which were marked webhook-only.
  // Other providers retain their explicit per-account polling preference.
  const requiresPolling = (account: ProviderAccount) =>
    account.pollTracking || account.slug === "shiprocket";
  const accounts = allAccounts.filter(requiresPolling);
  const optedOut = allAccounts.filter((a) => !requiresPolling(a));
  if (optedOut.length && !options.force) {
    logger.info(
      `${TAG} ${optedOut.length} webhook-only account(s) will only be polled for storefront orders: ${optedOut.map((a) => a.name).join(", ")}`,
    );
  }

  const accountsBySlug = new Map<string, ProviderAccount[]>();
  const accountById = new Map<string, ProviderAccount>();
  for (const a of accounts) {
    accountById.set(a.id, a);
    const list = accountsBySlug.get(a.slug) ?? [];
    list.push(a);
    accountsBySlug.set(a.slug, list);
  }
  const allAccountsBySlug = new Map<string, ProviderAccount[]>();
  const allAccountById = new Map<string, ProviderAccount>();
  for (const a of allAccounts) {
    allAccountById.set(a.id, a);
    const list = allAccountsBySlug.get(a.slug) ?? [];
    list.push(a);
    allAccountsBySlug.set(a.slug, list);
  }

  // Only slugs we can normalize *and* have an active account for. Whether
  // a webhook-only account is allowed is decided per order below.
  const slugsWePoll = [...normalizeBySlug.keys()].filter((slug) => allAccountsBySlug.has(slug));

  if (slugsWePoll.length === 0) {
    logger.info(`${TAG} No active provider account can be polled — nothing to do`);
    return { polled: 0, updated: 0, errors: 0, skipped: 0 };
  }

  // Pull every active order plus recently delivered shipments. Couriers can
  // correct a false delivery later (wrong POD, consignee refusal, etc.), so a
  // delivered row is not exempt from reconciliation forever.
  const deliveredRecheckSince = new Date(Date.now() - DELIVERY_CORRECTION_RECHECK_DAYS * 24 * 60 * 60 * 1000);
  const query = db
    .select({
      awb: orders.awb,
      serviceProvider: orders.serviceProvider,
      userId: orders.userId,
      metadata: orders.metadata,
    })
    .from(orders)
    .where(
      and(
        options.sellerIds == null ? undefined : inArray(orders.userId, options.sellerIds.length ? options.sellerIds : ['00000000-0000-0000-0000-000000000000']),
        options.orderIds ? inArray(orders.id, options.orderIds.length ? options.orderIds : ['00000000-0000-0000-0000-000000000000']) : undefined,
        options.provider
          ? eq(orders.serviceProvider, options.provider)
          : inArray(orders.serviceProvider, slugsWePoll),
        or(
          inArray(orders.status, ACTIVE_STATUSES),
          and(eq(orders.status, "delivered"), gte(orders.deliveredAt, deliveredRecheckSince)),
        ),
      ),
    );
  const rows = options.limit ? await query.limit(options.limit) : await query;

  logger.info(`${TAG} Polling ${rows.length} active order(s) across ${slugsWePoll.length} slug(s)`);

  // Cache provider instances per accountId — one auth + token cache per account
  const providerByAccount = new Map<string, BaseProvider>();
  const lastRequestAtByProvider = new Map<string, number>();

  for (const order of rows) {
    try {
      if (!order.awb || !order.serviceProvider) {
        skipped++;
        continue;
      }

      const meta = (order.metadata ?? {}) as Record<string, unknown>;
      const explicitAccountId = typeof meta.serviceProviderId === "string" ? meta.serviceProviderId : null;
      const source = meta.source as Record<string, unknown> | undefined;
      const storeOrder = meta.storeOrder as Record<string, unknown> | undefined;
      const isStorefrontOrder =
        source?.channel === "store_integration" ||
        source?.platform === "shopify" ||
        storeOrder?.platform === "shopify";
      const canUseWebhookOnlyAccount = options.force || isStorefrontOrder;

      // Prefer the account the order was actually booked through; otherwise the
      // first polling account for the slug (pre-multi-account orders).
      //
      // Resolution stays on the polling-enabled set for ordinary orders. Store
      // integration orders and explicit backfills may use webhook-only accounts
      // because those runs are meant to repair missed status movement.
      const account = explicitAccountId
        ? (canUseWebhookOnlyAccount ? allAccountById.get(explicitAccountId) : accountById.get(explicitAccountId))
        : (canUseWebhookOnlyAccount ? allAccountsBySlug.get(order.serviceProvider)?.[0] : accountsBySlug.get(order.serviceProvider)?.[0]);

      if (!account) {
        skipped++;
        continue;
      }

      // Counted here, not at the top of the loop: `polled` should mean calls we
      // actually made, so a run that skips everything reads as 0 and not as a
      // full sweep that found nothing.
      polled++;

      let provider = providerByAccount.get(account.id);
      if (!provider) {
        const created = createProvider(account);
        if (!created) {
          logger.warn(`${TAG} No provider class for slug "${account.slug}" — skipping ${account.name}`);
          continue;
        }
        provider = created;
        providerByAccount.set(account.id, provider);
      }

      const normalize = normalizeBySlug.get(order.serviceProvider);
      if (!normalize) continue;

      const minInterval = PROVIDER_REQUEST_INTERVAL_MS[order.serviceProvider] ?? 0;
      const lastRequestAt = lastRequestAtByProvider.get(order.serviceProvider) ?? 0;
      const waitMs = minInterval - (Date.now() - lastRequestAt);
      if (waitMs > 0) await sleep(waitMs);
      lastRequestAtByProvider.set(order.serviceProvider, Date.now());

      const data = await provider.trackOrder(order.awb);
      if (!data) continue;

      const payload = normalize(order.awb, data);
      // Routine polling reconciles the latest courier state only. Replaying
      // Shiprocket's full scan history on every cycle can briefly move an order
      // backwards through old states and repeat downstream store updates. The
      // dedicated scan-timeline backfill remains responsible for historical
      // event reconstruction when needed.
      const payloads = payload ? [payload] : [];
      if (payloads.length === 0) continue;

      for (const eventPayload of payloads) {
        const result = await processWebhookEvent(eventPayload, "polling");
        if (result.newStatus) updated++;
      }
    } catch (err) {
      errors++;
      logger.error(`${TAG} ${order.serviceProvider} poll error AWB=${order.awb}: ${(err as Error).message}`);
    }
  }

  logger.info(
    `${TAG} Polling complete: polled=${polled} updated=${updated} errors=${errors} skipped=${skipped}`,
  );
  return { polled, updated, errors, skipped };
}

/**
 * Ekart's track response shape doesn't match either webhook or generic-tracking
 * normalizers, so it gets its own translator.
 */
export function normalizeEkartPayload(
  awb: string,
  data: Record<string, unknown>,
): NormalizedWebhookPayload | null {
  const courierStatus = (data.status as string) || (data.tracking_status as string) || "";
  if (!courierStatus) return null;

  return {
    awb,
    provider: "ekart",
    courierStatus,
    courierStatusCode: (data.status_code as string) || undefined,
    remark: (data.remark as string) || (data.ndrStatus as string) || undefined,
    location: (data.current_location as string) || undefined,
    eventTimestamp: (data.updated_at as string) || (data.last_update as string) || undefined,
    rawPayload: data,
  };
}
