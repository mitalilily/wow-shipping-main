import { and, eq, isNull, lt, or } from "drizzle-orm";

import { db } from "../config/db.js";
import { storeIntegrations } from "../db/schema.js";
import logger from "../config/logger.js";
import { registerCron } from "./index.js";
import { runSync } from "../services/stores/sync.js";
import { retryFailedWebhookEvents } from "../services/stores/webhooks.js";
import { retryFailedTrackingPushes } from "../services/stores/tracking.js";

const TAG = "[StoreSyncCron]";

/**
 * Safety net behind the real-time path (Phase 15).
 *
 * Webhooks are the primary mechanism; this catches what they miss — a delivery
 * that never arrived, an event whose processing failed on a transient error, or
 * a tracking push to a store that was briefly offline.
 */

/** Integrations whose last successful sync is older than this get swept. */
const STALE_SYNC_MS = 5 * 60 * 1000;

registerCron({
  name: "store-integration-sweep",
  // Store orders should appear without the seller babysitting "Sync now".
  // Webhooks still carry most changes, but this frequent overlap sweep catches
  // missed Shopify/WooCommerce events quickly and also runs once on boot.
  schedule: "*/5 * * * *",
  runOnStartup: true,
  handler: async () => {
    const staleBefore = new Date(Date.now() - STALE_SYNC_MS);
    const due = await db
      .select()
      .from(storeIntegrations)
      .where(
        and(
          eq(storeIntegrations.status, "active"),
          isNull(storeIntegrations.syncStartedAt),
          or(
            isNull(storeIntegrations.lastSuccessfulSyncAt),
            lt(storeIntegrations.lastSuccessfulSyncAt, staleBefore),
          ),
        ),
      );

    for (const integration of due) {
      try {
        await runSync(integration, { trigger: "cron" });
      } catch (err) {
        // runSync already recorded the failure on the integration row.
        logger.warn(`${TAG} Sweep sync failed for ${integration.id} — ${(err as Error).message}`);
      }
    }
    if (due.length > 0) logger.info(`${TAG} Swept ${due.length} integration(s)`);
  },
});

registerCron({
  name: "store-webhook-retry",
  schedule: "*/10 * * * *",
  handler: async () => {
    const retried = await retryFailedWebhookEvents();
    const pushed = await retryFailedTrackingPushes();
    if (retried || pushed) {
      logger.info(`${TAG} Retried ${retried} webhook event(s), ${pushed} tracking push(es)`);
    }
  },
});
