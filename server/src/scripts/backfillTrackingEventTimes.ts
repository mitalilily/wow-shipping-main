/**
 * Re-stamp historical tracking events with the courier's real scan time.
 *
 * Until utils/courierTime.ts landed, an offset-less courier timestamp
 * ("2026-08-22 14:31:07", which every Indian courier means as IST) was handed
 * to `new Date()` and resolved against the server's zone. On Render (UTC) that
 * stored the scan 5h30m ahead of when it happened. The fix corrects new events;
 * every row already in the table stays wrong, and since the timeline now sorts
 * on `event_timestamp`, those rows also sort wrong.
 *
 * This script re-derives each row's timestamp from its own stored
 * `raw_payload`, through the same normalizers that produced it, and rewrites
 * the column when the answer differs. Nothing is inferred and nothing is
 * shifted by a constant — a row whose payload carried a real offset (or none at
 * all) is left exactly as it is. Idempotent: a second run finds nothing.
 *
 *   npm run fix:tracking-times            # dry run, prints what would change
 *   npm run fix:tracking-times -- --apply # write
 */
import dotenv from "dotenv";
import { eq, isNotNull } from "drizzle-orm";
import { connectDB, disconnectDB, db } from "../config/db.js";
import { orders, trackingEvents } from "../db/schema.js";
import {
  normalizeDelhiveryWebhook,
  normalizeDelhiveryB2bWebhook,
  normalizeEkartWebhook,
  normalizeXpressbeesWebhook,
  normalizeShiprocketWebhook,
  normalizeShipexTracking,
  normalizeXpressbeesTracking,
  normalizeDelhiveryTracking,
  normalizeDelhiveryB2bTracking,
  normalizeShiprocketTracking,
  type NormalizedWebhookPayload,
} from "../services/webhookProcessor.js";
import { normalizeEkartPayload } from "../services/trackingPoller.js";
import { parseCourierTimestamp } from "../utils/courierTime.js";
import logger from "../config/logger.js";

dotenv.config();

const APPLY = process.argv.includes("--apply");

type Raw = Record<string, unknown>;
type Extractor = (awb: string, raw: Raw) => NormalizedWebhookPayload | null;

/** Push payloads — the courier POSTed these to us. */
const WEBHOOK_EXTRACTORS: Record<string, Extractor> = {
  delhivery: (_awb, raw) => normalizeDelhiveryWebhook(raw),
  delhivery_b2b: (_awb, raw) => normalizeDelhiveryB2bWebhook(raw),
  ekart: (_awb, raw) => normalizeEkartWebhook(raw),
  xpressbees: (_awb, raw) => normalizeXpressbeesWebhook(raw),
  xpressbees_b2b: (_awb, raw) => normalizeXpressbeesWebhook(raw),
  shiprocket: (_awb, raw) => normalizeShiprocketWebhook(raw),
};

/** Pull payloads — the poller fetched these from the tracking API. */
const POLLING_EXTRACTORS: Record<string, Extractor> = {
  shipexindia: normalizeShipexTracking,
  ekart: normalizeEkartPayload,
  xpressbees: normalizeXpressbeesTracking,
  xpressbees_b2b: normalizeXpressbeesTracking,
  delhivery: normalizeDelhiveryTracking,
  delhivery_b2b: normalizeDelhiveryB2bTracking,
  shiprocket: normalizeShiprocketTracking,
};

function extractorFor(slug: string, source: string | null): Extractor | null {
  if (source === "polling") return POLLING_EXTRACTORS[slug] ?? null;
  if (source === "webhook") return WEBHOOK_EXTRACTORS[slug] ?? null;
  // "system" rows are ours; their stamp was already a real instant.
  return null;
}

async function main() {
  await connectDB();
  logger.info(`[BackfillScanTimes] ${APPLY ? "APPLY" : "DRY RUN"} — re-deriving scan times from raw payloads`);

  const rows = await db
    .select({
      id: trackingEvents.id,
      awb: trackingEvents.awb,
      source: trackingEvents.source,
      statusText: trackingEvents.statusText,
      rawPayload: trackingEvents.rawPayload,
      eventTimestamp: trackingEvents.eventTimestamp,
      slug: orders.serviceProvider,
    })
    .from(trackingEvents)
    .innerJoin(orders, eq(trackingEvents.orderId, orders.id))
    .where(isNotNull(trackingEvents.rawPayload));

  let examined = 0;
  let changed = 0;
  let unchanged = 0;
  let noExtractor = 0;
  let unparseable = 0;

  for (const row of rows) {
    examined++;

    if (!row.slug) { noExtractor++; continue; }
    const extract = extractorFor(row.slug, row.source);
    if (!extract) { noExtractor++; continue; }

    let payload: NormalizedWebhookPayload | null = null;
    try {
      payload = extract(row.awb ?? "", (row.rawPayload ?? {}) as Raw);
    } catch {
      payload = null;
    }

    const corrected = parseCourierTimestamp(payload?.eventTimestamp);
    if (!corrected) { unparseable++; continue; }

    if (row.eventTimestamp && row.eventTimestamp.getTime() === corrected.getTime()) {
      unchanged++;
      continue;
    }

    changed++;
    const before = row.eventTimestamp ? row.eventTimestamp.toISOString() : "null";
    logger.info(
      `[BackfillScanTimes] ${row.slug}/${row.source} AWB=${row.awb} "${row.statusText}" ${before} → ${corrected.toISOString()}`,
    );

    if (APPLY) {
      await db
        .update(trackingEvents)
        .set({ eventTimestamp: corrected })
        .where(eq(trackingEvents.id, row.id));
    }
  }

  logger.info(
    `[BackfillScanTimes] examined=${examined} ${APPLY ? "updated" : "would update"}=${changed} ` +
      `alreadyCorrect=${unchanged} noExtractor=${noExtractor} unparseable=${unparseable}`,
  );
  if (!APPLY && changed > 0) {
    logger.info("[BackfillScanTimes] Re-run with --apply to write these changes.");
  }

  await disconnectDB();
}

main().catch(async (err) => {
  logger.error(`[BackfillScanTimes] Failed: ${(err as Error).message}`);
  await disconnectDB();
  process.exit(1);
});
