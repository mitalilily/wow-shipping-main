import { desc, sql } from "drizzle-orm";
import { trackingEvents } from "./schema.js";

/**
 * Newest-scan-first ordering for a shipment timeline.
 *
 * `created_at` is when *we* wrote the row, which is not when the scan happened.
 * The poller runs every three hours, so a shipment that moved through three
 * scans overnight gets all three rows written within the same millisecond and
 * the timeline showed them in whatever order the courier's array happened to
 * be in — frequently reversed. A webhook that retried after an outage landed at
 * the top of the list days later.
 *
 * Sort by the courier's own scan time, falling back to our receipt time for the
 * rows that genuinely have none (our own cancel/manifest entries stamp both, so
 * they interleave correctly). `created_at` stays as the tiebreaker for scans
 * sharing a timestamp to the second.
 */
export const trackingEventOrder = [
  desc(sql`coalesce(${trackingEvents.eventTimestamp}, ${trackingEvents.createdAt})`),
  desc(trackingEvents.createdAt),
];
