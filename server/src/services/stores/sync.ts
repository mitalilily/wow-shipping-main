import { and, eq, isNull, lt, or } from "drizzle-orm";

import { db } from "../../config/db.js";
import { storeIntegrations, storeSyncRuns } from "../../db/schema.js";
import logger from "../../config/logger.js";
import { importNormalizedOrder } from "./orderImport.js";
import {
  adapterFor,
  clearIntegrationError,
  markIntegrationFailure,
  type StoreIntegrationRow,
} from "./integration.js";
import { StoreIntegrationError, type NormalizedOrder } from "./types.js";

const TAG = "[StoreSync]";

/** Safety rails so one "Sync Now" can never walk an entire order history. */
const MAX_PAGES = 40;
const PAGE_SIZE = 50;
/**
 * Re-fetch a few minutes either side of the last successful sync. Store clocks
 * and ours are not the same clock, and an order written during the previous run
 * would otherwise fall in the gap between "fetched" and "lastSyncAt".
 */
const OVERLAP_MS = 5 * 60 * 1000;
/** A sync that has been "running" longer than this is assumed dead. */
const STALE_RUN_MS = 15 * 60 * 1000;
/** How far back a first-ever sync reaches when the seller doesn't say. */
const INITIAL_WINDOW_DAYS = 15;

export type SyncTrigger = "initial" | "manual" | "webhook" | "cron";

export interface SyncSummary {
  runId: string;
  fetched: number;
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  truncated: boolean;
}

/**
 * Claim the sync slot for this integration. Implemented as a conditional
 * UPDATE so two "Sync Now" clicks (or a click racing the initial sync) can't
 * both start: the second one matches no rows and is told a sync is running.
 */
async function claimSyncSlot(integrationId: string): Promise<boolean> {
  const staleBefore = new Date(Date.now() - STALE_RUN_MS);
  const claimed = await db
    .update(storeIntegrations)
    .set({ syncStartedAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(storeIntegrations.id, integrationId),
        or(
          isNull(storeIntegrations.syncStartedAt),
          lt(storeIntegrations.syncStartedAt, staleBefore),
        ),
      ),
    )
    .returning({ id: storeIntegrations.id });
  return claimed.length > 0;
}

async function releaseSyncSlot(integrationId: string): Promise<void> {
  await db
    .update(storeIntegrations)
    .set({ syncStartedAt: null, updatedAt: new Date() })
    .where(eq(storeIntegrations.id, integrationId));
}

/**
 * Bounded incremental sync (Phase 14). `full` ignores lastSuccessfulSyncAt and
 * reaches back INITIAL_WINDOW_DAYS instead — used for the first sync after a
 * connection, never on a repeat click.
 */
export async function runSync(
  integration: StoreIntegrationRow,
  opts: { trigger: SyncTrigger; full?: boolean } = { trigger: "manual" },
): Promise<SyncSummary> {
  if (integration.status === "disconnected") {
    throw new StoreIntegrationError(400, "misconfigured", "This store is disconnected.");
  }

  const got = await claimSyncSlot(integration.id);
  if (!got) {
    throw new StoreIntegrationError(
      409,
      "sync_failed",
      "A sync is already running for this store. Give it a moment.",
    );
  }

  const [run] = await db
    .insert(storeSyncRuns)
    .values({ integrationId: integration.id, trigger: opts.trigger, status: "running" })
    .returning();

  const summary: SyncSummary = {
    runId: run.id,
    fetched: 0,
    created: 0,
    updated: 0,
    skipped: 0,
    failed: 0,
    truncated: false,
  };

  const firstOrRecoverySync = opts.full || !integration.lastSuccessfulSyncAt;
  const since = new Date(
    (integration.lastSuccessfulSyncAt ?? integration.createdAt).getTime() - OVERLAP_MS,
  );
  const createdAfter = firstOrRecoverySync
    ? new Date(Date.now() - INITIAL_WINDOW_DAYS * 24 * 60 * 60 * 1000)
    : undefined;
  const useCreatedWindow = integration.platform === "shopify" && Boolean(createdAfter);

  try {
    const adapter = adapterFor(integration);
    let cursor: string | null = null;
    let page = 1;

    for (; page <= MAX_PAGES; page++) {
      const result = await adapter.getOrders({
        ...(useCreatedWindow ? { createdAfter } : { updatedAfter: since }),
        ...(integration.platform === "shopify" ? { unfulfilledOnly: true } : {}),
        page,
        cursor: cursor ?? undefined,
        limit: PAGE_SIZE,
      });

      summary.fetched += result.orders.length;
      for (const normalized of result.orders) {
        await applyImport(integration, normalized, summary);
      }

      if (!result.hasMore || !result.nextCursor) {
        cursor = null;
        break;
      }
      cursor = result.nextCursor;
    }

    if (cursor) {
      // We stopped on the page cap, not on an empty page — say so rather than
      // reporting a clean finish that quietly dropped the tail.
      summary.truncated = true;
      logger.warn(
        `${TAG} Stopped at the ${MAX_PAGES}-page cap for integration ${integration.id}; ` +
          `${summary.fetched} orders processed, more remain. Next sync resumes from lastSuccessfulSyncAt.`,
      );
    }

    const finishedAt = new Date();
    await db
      .update(storeSyncRuns)
      .set({
        status: summary.failed > 0 ? "partial" : "success",
        ordersFetched: summary.fetched,
        ordersCreated: summary.created,
        ordersUpdated: summary.updated,
        ordersSkipped: summary.skipped,
        ordersFailed: summary.failed,
        finishedAt,
      })
      .where(eq(storeSyncRuns.id, run.id));

    await db
      .update(storeIntegrations)
      .set({
        lastSyncAt: finishedAt,
        // Only a page-complete run advances the incremental watermark, so a
        // truncated run re-reads the tail next time instead of skipping it.
        ...(summary.truncated || summary.failed > 0 ? {} : { lastSuccessfulSyncAt: finishedAt }),
        syncStartedAt: null,
        updatedAt: finishedAt,
      })
      .where(eq(storeIntegrations.id, integration.id));

    if (integration.status !== "active") await clearIntegrationError(integration.id);

    logger.info(
      `${TAG} ${integration.platform} sync (${opts.trigger}) for ${integration.id} — ` +
        `fetched=${summary.fetched} created=${summary.created} updated=${summary.updated} ` +
        `skipped=${summary.skipped} failed=${summary.failed}`,
    );
    return summary;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Sync failed";
    await db
      .update(storeSyncRuns)
      .set({
        status: "failed",
        error: message.slice(0, 500),
        ordersFetched: summary.fetched,
        ordersCreated: summary.created,
        ordersUpdated: summary.updated,
        ordersSkipped: summary.skipped,
        ordersFailed: summary.failed,
        finishedAt: new Date(),
      })
      .where(eq(storeSyncRuns.id, run.id));

    await db
      .update(storeIntegrations)
      .set({ lastSyncAt: new Date(), lastFailedSyncAt: new Date(), syncStartedAt: null })
      .where(eq(storeIntegrations.id, integration.id));
    await markIntegrationFailure(integration.id, err);
    throw err;
  } finally {
    // markIntegrationFailure/success already cleared it; this is the belt-and-
    // braces release for an unexpected throw between the two.
    await releaseSyncSlot(integration.id).catch(() => {});
  }
}

async function applyImport(
  integration: StoreIntegrationRow,
  normalized: NormalizedOrder,
  summary: SyncSummary,
): Promise<void> {
  try {
    const result = await importNormalizedOrder(integration, normalized);
    if (result.action === "created") summary.created++;
    else if (result.action === "updated") summary.updated++;
    else if (result.action === "skipped") summary.skipped++;
    else summary.failed++;
  } catch (err) {
    summary.failed++;
    logger.error(
      `${TAG} Failed to import ${normalized.externalPlatform} order ${normalized.externalOrderId} — ${(err as Error).message}`,
    );
  }
}

/**
 * Import exactly one external order — the path a webhook takes when we choose
 * to re-read from the store rather than trust the delivered body.
 */
export async function syncSingleOrder(
  integration: StoreIntegrationRow,
  externalOrderId: string,
): Promise<void> {
  const adapter = adapterFor(integration);
  const normalized = await adapter.getOrder(externalOrderId);
  if (!normalized) {
    logger.warn(`${TAG} Order ${externalOrderId} not found at ${integration.storeUrl}`);
    return;
  }
  await importNormalizedOrder(integration, normalized);
}

/** Fire-and-forget wrapper used after connect and from webhook handlers. */
export function runSyncInBackground(
  integration: StoreIntegrationRow,
  opts: { trigger: SyncTrigger; full?: boolean },
): void {
  void runSync(integration, opts).catch((err) => {
    logger.warn(
      `${TAG} Background ${opts.trigger} sync failed for ${integration.id} — ${(err as Error).message}`,
    );
  });
}

/** Kept for the sync-status query in the panel. */
export async function isSyncRunning(integrationId: string): Promise<boolean> {
  const row = await db.query.storeIntegrations.findFirst({
    where: eq(storeIntegrations.id, integrationId),
    columns: { syncStartedAt: true },
  });
  return Boolean(row?.syncStartedAt && row.syncStartedAt.getTime() > Date.now() - STALE_RUN_MS);
}
