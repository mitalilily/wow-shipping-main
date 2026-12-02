import { db } from "../config/db.js";
import { serviceProviders } from "../db/schema.js";
import { resolveCourierLabel } from "../services/courier.js";
import logger from "../config/logger.js";

/**
 * Seller-facing message hygiene.
 *
 * The seller panel is white-labelled: sellers ship with us, not with the
 * aggregator we book through, and every leak of that aggregator's name into an
 * error ("Courier partner (Ship Rocket) rejected the order: AWB assignment
 * failed") has come back as a client complaint. Nothing shown to a seller may
 * name a provider account, a provider slug, or the host we called — the full
 * detail stays in the server logs, where support can still read it.
 *
 * Anything a seller *can* act on ("Invalid pincode", "Address line 1 should
 * have House no") is kept as the courier worded it; only the identifying bits
 * are dropped, and when they can't be separated the whole reason is replaced.
 */

/** Shown when the courier's own wording can't be repeated safely. */
export const GENERIC_COURIER_FAILURE =
  "The courier could not process this request. Please check the shipment details and try again.";

/** Label used when the courier's display name isn't known (or isn't safe). */
export const GENERIC_COURIER_LABEL = "the courier";

/**
 * Aggregator brands we integrate. The live list comes from `service_providers`,
 * but that table is admin-editable and an account can be renamed or removed
 * while its name still comes back inside a courier's error text, so these stay
 * as a floor under the DB lookup.
 */
const KNOWN_PROVIDER_BRANDS = [
  "shiprocket",
  "nimbuspost",
  "shipmozo",
  "shipexindia",
  "shipex",
];

const CACHE_TTL_MS = 5 * 60_000;
let cache: { at: number; names: string[] } | null = null;

/** Strip everything but letters and digits — "Ship Rocket" and "ship-rocket" both become "shiprocket". */
function squash(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Every provider name/slug that must not reach a seller, squashed for
 * comparison. Cached briefly: this runs on error paths, not hot paths, but a
 * failing bulk upload calls it once per row.
 */
async function forbiddenNames(): Promise<string[]> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.names;

  let names = [...KNOWN_PROVIDER_BRANDS];
  try {
    const rows = await db
      .select({ slug: serviceProviders.slug, name: serviceProviders.name })
      .from(serviceProviders);
    names = names.concat(rows.flatMap((r) => [r.slug, r.name]));
  } catch (err) {
    // A DB hiccup while formatting an error must not swallow the error — fall
    // back to the static list, which already covers every integration we ship.
    logger.warn(`[SellerFacing] Could not load provider names: ${(err as Error)?.message}`);
  }

  const squashed = [...new Set(names.map(squash).filter((n) => n.length >= 4))];
  cache = { at: Date.now(), names: squashed };
  return squashed;
}

/** True when the text names an aggregator account or slug in any spelling. */
async function namesAProvider(text: string): Promise<boolean> {
  const squashed = squash(text);
  return (await forbiddenNames()).some((name) => squashed.includes(name));
}

/**
 * Turn a raw provider/courier error into something safe to show a seller.
 *
 * Returns {@link GENERIC_COURIER_FAILURE} when the reason identifies who we
 * booked through, points at a host, or is one of our own plumbing failures
 * (auth, timeouts, sockets) that a seller can do nothing about.
 */
export async function sanitizeCourierError(raw?: string | null): Promise<string> {
  // Drop the "HTTP 422 — " prefix BaseProvider.formatError() adds; what follows
  // is the courier's own sentence.
  const reason = raw?.trim().replace(/^HTTP\s+\d{3}\s+—\s*/i, "");
  if (!reason) return GENERIC_COURIER_FAILURE;

  // A raw JSON body is the provider's response shape, not a message.
  if (/^[[{]/.test(reason)) return GENERIC_COURIER_FAILURE;

  // Network/transport failures read like "getaddrinfo ENOTFOUND apiv2.shiprocket.in".
  if (/https?:\/\//i.test(reason) || /\b[a-z0-9-]+\.(com|in|io|net|org)\b/i.test(reason)) {
    return GENERIC_COURIER_FAILURE;
  }

  // Our own plumbing failures say nothing a seller can act on.
  if (/token|credential|unauthor|timeout|ECONN|ENOTFOUND|ETIMEDOUT|socket/i.test(reason)) {
    return GENERIC_COURIER_FAILURE;
  }

  if (await namesAProvider(reason)) return GENERIC_COURIER_FAILURE;

  return reason;
}

/**
 * The courier name to put in front of a seller-facing failure.
 *
 * Always `couriers.name` (what the seller picked in the rate card) — never the
 * provider slug, which is what `resolveCourierLabel` falls back to elsewhere.
 */
export async function sellerCourierLabel(
  courierId: string | null | undefined,
  fallbackName?: string | null,
): Promise<string> {
  return (await sellerCourierName(courierId, fallbackName)) ?? GENERIC_COURIER_LABEL;
}

/**
 * Same resolution as {@link sellerCourierLabel} but returns null instead of a
 * prose placeholder — for notification data and outgoing webhook payloads,
 * where "the courier" would read as a courier name.
 */
export async function sellerCourierName(
  courierId: string | null | undefined,
  fallbackName?: string | null,
): Promise<string | null> {
  const label = (await resolveCourierLabel(courierId, fallbackName ?? null)).trim();
  if (!label) return null;
  return (await namesAProvider(label)) ? null : label;
}

/**
 * Full seller-facing sentence for a courier-side rejection, e.g.
 * `Courier partner (Ekart DS 500gm) rejected the order: Invalid pincode`.
 */
export async function courierRejectionMessage(
  action: string,
  rawError: string | null | undefined,
  courier: { courierId?: string | null; courierName?: string | null },
): Promise<string> {
  const [label, reason] = await Promise.all([
    sellerCourierLabel(courier.courierId, courier.courierName),
    sanitizeCourierError(rawError),
  ]);

  const who = label === GENERIC_COURIER_LABEL ? "The courier" : `Courier partner (${label})`;

  // Nothing quotable came back — don't tack a generic sentence onto a colon.
  if (reason === GENERIC_COURIER_FAILURE) {
    return `${who} rejected ${action}. Please check the shipment details and try again.`;
  }
  return `${who} rejected ${action}: ${reason}`;
}

/** Clears the provider-name cache. Exported for tests and admin edits. */
export function resetSellerFacingCache(): void {
  cache = null;
}
