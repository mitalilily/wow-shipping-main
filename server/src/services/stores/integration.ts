import crypto from "crypto";
import { and, desc, eq } from "drizzle-orm";

import { db } from "../../config/db.js";
import { storeIntegrations, storeOrders, storeSyncRuns } from "../../db/schema.js";
import { brand } from "../../config/brand.js";
import logger from "../../config/logger.js";
import { decryptJson, encryptJson } from "../../utils/secretBox.js";
import { createStoreAdapter } from "./registry.js";
import { ensureAccessToken } from "./shopifyClientCredentials.js";
import {
  StoreIntegrationError,
  statusForErrorCode,
  type StoreAdapter,
  type StoreContext,
  type StoreIntegrationStatus,
  type StorePlatform,
} from "./types.js";

const TAG = "[StoreIntegration]";

export type StoreIntegrationRow = typeof storeIntegrations.$inferSelect;

/* ─────────────────────────── URL handling ─────────────────────────── */

/**
 * Canonicalize whatever the seller typed into a stable origin we can key on.
 * WooCommerce stores may live on a sub-path ("example.com/shop"), Shopify is
 * always `<store>.myshopify.com`.
 *
 * HTTPS is forced except for localhost/private hosts, so a production
 * connection can never end up delivering credentials over plain HTTP.
 */
export function normalizeStoreUrl(platform: StorePlatform, input: string): string {
  const raw = (input ?? "").trim();
  if (!raw) {
    throw new StoreIntegrationError(400, "misconfigured", "Store URL is required");
  }

  let candidate = raw;
  if (!/^https?:\/\//i.test(candidate)) candidate = `https://${candidate}`;

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new StoreIntegrationError(400, "misconfigured", `"${raw}" is not a valid store URL`);
  }

  const host = url.hostname.toLowerCase();
  const isLocal =
    host === "localhost" ||
    host.endsWith(".local") ||
    /^127\.|^192\.168\.|^10\./.test(host);
  if (url.protocol !== "https:" && !isLocal) {
    url.protocol = "https:";
  }

  if (platform === "shopify" && !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(host)) {
    throw new StoreIntegrationError(
      400,
      "misconfigured",
      "Enter your permanent Shopify domain, e.g. my-store.myshopify.com",
    );
  }

  const path = url.pathname.replace(/\/+$/, "");
  return `${url.protocol}//${url.host}${path}`;
}

/** Host only — what the UI shows and what Shopify webhooks identify a shop by. */
export function storeHost(storeUrl: string): string {
  return storeUrl.replace(/^https?:\/\//, "");
}

/** Public URL the platform delivers this integration's webhooks to. */
export function buildWebhookUrl(platform: StorePlatform, integrationId: string): string {
  return `${brand.apiUrl.replace(/\/+$/, "")}/api/store-webhooks/${platform}/${integrationId}`;
}

/* ─────────────────────────── Credentials ──────────────────────────── */

export function readCredentials(row: StoreIntegrationRow): Record<string, string> {
  return decryptJson<Record<string, string>>(row.credentials) ?? {};
}

export async function writeCredentials(
  integrationId: string,
  credentials: Record<string, string>,
): Promise<void> {
  await db
    .update(storeIntegrations)
    .set({ credentials: encryptJson(credentials), updatedAt: new Date() })
    .where(eq(storeIntegrations.id, integrationId));
}

/** Build the adapter context for a row (decrypts credentials). */
export function toStoreContext(row: StoreIntegrationRow): StoreContext {
  return {
    id: row.id,
    userId: row.userId,
    platform: row.platform as StorePlatform,
    name: row.name,
    storeUrl: row.storeUrl,
    credentials: readCredentials(row),
    // Non-null column + empty bag ⇒ decryption failed (see secretBox).
    credentialsUnreadable: Boolean(row.credentials) && Object.keys(readCredentials(row)).length === 0,
    settings: (row.settings ?? {}) as Record<string, unknown>,
    storeInfo: (row.storeInfo ?? {}) as Record<string, unknown>,
    webhookIds: (row.webhookIds ?? []) as string[],
    webhookUrl: buildWebhookUrl(row.platform as StorePlatform, row.id),
    refreshAccessToken:
      row.platform === "shopify" ? () => ensureAccessToken(row) : undefined,
  };
}

export function adapterFor(row: StoreIntegrationRow): StoreAdapter {
  return createStoreAdapter(toStoreContext(row));
}

/* ───────────────────────── Serialization ──────────────────────────── */

export interface PublicStoreIntegration {
  id: string;
  platform: StorePlatform;
  name: string;
  storeUrl: string;
  storeDomain: string;
  status: StoreIntegrationStatus;
  lastSyncAt: string | null;
  lastSuccessfulSyncAt: string | null;
  lastFailedSyncAt: string | null;
  syncing: boolean;
  lastError: string | null;
  webhooksRegistered: number;
  /** How the store was connected — "oauth" (Shopify install) or "token". */
  authMode: "oauth" | "token";
  /**
   * The delivery URL registered at the store. Safe to expose (it carries no
   * secret, and the signature check is what protects it) and the panel shows it
   * so a seller debugging a silent store has something concrete to check.
   */
  webhookUrl: string;
  storeInfo: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

/**
 * API view of an integration. The credentials column is never read here — a
 * consumer secret or access token must not be able to leave the server, not
 * even masked, so it simply is not part of the DTO.
 */
export function serializeIntegration(row: StoreIntegrationRow): PublicStoreIntegration {
  return {
    id: row.id,
    platform: row.platform as StorePlatform,
    name: row.name,
    storeUrl: row.storeUrl,
    storeDomain: storeHost(row.storeUrl),
    status: row.status as StoreIntegrationStatus,
    lastSyncAt: row.lastSyncAt?.toISOString() ?? null,
    lastSuccessfulSyncAt: row.lastSuccessfulSyncAt?.toISOString() ?? null,
    lastFailedSyncAt: row.lastFailedSyncAt?.toISOString() ?? null,
    syncing: Boolean(row.syncStartedAt),
    lastError: row.lastError ?? null,
    webhooksRegistered: ((row.webhookIds ?? []) as string[]).length,
    authMode:
      ((row.storeInfo ?? {}) as { authMode?: string }).authMode === "token" ? "token" : "oauth",
    webhookUrl: buildWebhookUrl(row.platform as StorePlatform, row.id),
    storeInfo: (row.storeInfo ?? {}) as Record<string, unknown>,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/* ──────────────────────────── Queries ─────────────────────────────── */

export async function listIntegrations(userId: string): Promise<StoreIntegrationRow[]> {
  return db
    .select()
    .from(storeIntegrations)
    .where(eq(storeIntegrations.userId, userId))
    .orderBy(desc(storeIntegrations.createdAt));
}

/**
 * Fetch an integration the caller owns. Every seller-facing path goes through
 * this — an id belonging to another seller is a 404, never a 403 leak that the
 * id exists.
 */
export async function getOwnedIntegration(
  userId: string,
  integrationId: string,
): Promise<StoreIntegrationRow> {
  const row = await db.query.storeIntegrations.findFirst({
    where: and(eq(storeIntegrations.id, integrationId), eq(storeIntegrations.userId, userId)),
  });
  if (!row) {
    throw new StoreIntegrationError(404, "misconfigured", "Integration not found");
  }
  return row;
}

/** Load by id without an ownership filter — webhook receivers only. */
export async function getIntegrationById(
  integrationId: string,
): Promise<StoreIntegrationRow | null> {
  const row = await db.query.storeIntegrations.findFirst({
    where: eq(storeIntegrations.id, integrationId),
  });
  return row ?? null;
}

/* ────────────────────────── Status writes ─────────────────────────── */

export async function setIntegrationStatus(
  integrationId: string,
  status: StoreIntegrationStatus,
  patch: Partial<StoreIntegrationRow> = {},
): Promise<void> {
  await db
    .update(storeIntegrations)
    .set({ status, updatedAt: new Date(), ...patch })
    .where(eq(storeIntegrations.id, integrationId));
}

/** Park an integration in the right failure state and record a safe message. */
export async function markIntegrationFailure(
  integrationId: string,
  err: unknown,
): Promise<StoreIntegrationStatus> {
  const code = err instanceof StoreIntegrationError ? err.code : "sync_failed";
  const status = statusForErrorCode(code);
  const message = err instanceof Error ? err.message : "Unknown error";
  await setIntegrationStatus(integrationId, status, {
    lastError: message.slice(0, 500),
    lastErrorAt: new Date(),
  });
  logger.warn(`${TAG} ${integrationId} → ${status} (${code}): ${message}`);
  return status;
}

export async function clearIntegrationError(integrationId: string): Promise<void> {
  await db
    .update(storeIntegrations)
    .set({ status: "active", lastError: null, lastErrorAt: null, updatedAt: new Date() })
    .where(eq(storeIntegrations.id, integrationId));
}

/* ───────────────────────── Connect / disconnect ───────────────────── */

export function isUniqueViolation(err: unknown): boolean {
  return (err as { code?: string })?.code === "23505";
}

export interface ConnectWooCommerceInput {
  userId: string;
  storeUrl: string;
  consumerKey: string;
  consumerSecret: string;
  name?: string;
}

/**
 * WooCommerce connect (Phase 5): validate credentials → read store info →
 * register webhooks → ACTIVE. The row is created first because the webhook
 * delivery URL contains its id; if any later step fails the row is removed so
 * the seller can simply try again (and so it doesn't hold the "one live
 * connection per store" index).
 */
export async function connectWooCommerce(
  input: ConnectWooCommerceInput,
): Promise<StoreIntegrationRow> {
  const storeUrl = normalizeStoreUrl("woocommerce", input.storeUrl);
  const consumerKey = input.consumerKey.trim();
  const consumerSecret = input.consumerSecret.trim();
  if (!consumerKey || !consumerSecret) {
    throw new StoreIntegrationError(
      422,
      "invalid_credentials",
      "Consumer key and consumer secret are required",
    );
  }

  // Per-store secret: WooCommerce signs every delivery with it, so a leaked
  // secret from one seller's store can't forge another's webhooks.
  const webhookSecret = crypto.randomBytes(32).toString("hex");

  let row: StoreIntegrationRow;
  try {
    [row] = await db
      .insert(storeIntegrations)
      .values({
        userId: input.userId,
        platform: "woocommerce",
        name: input.name?.trim() || storeHost(storeUrl),
        storeUrl,
        status: "connecting",
        credentials: encryptJson({ consumerKey, consumerSecret, webhookSecret }),
      })
      .returning();
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new StoreIntegrationError(
        409,
        "misconfigured",
        "This store is already connected. Disconnect it first to reconnect.",
      );
    }
    throw err;
  }

  try {
    const adapter = adapterFor(row);
    const info = await adapter.connect();
    const webhooks = await adapter.registerWebhooks();

    const [updated] = await db
      .update(storeIntegrations)
      .set({
        status: "active",
        name: input.name?.trim() || info.name || row.name,
        storeInfo: { ...info, connectedAt: new Date().toISOString() },
        webhookIds: webhooks.map((w) => w.id),
        lastError: null,
        lastErrorAt: null,
        updatedAt: new Date(),
      })
      .where(eq(storeIntegrations.id, row.id))
      .returning();

    logger.info(
      `${TAG} WooCommerce connected — ${storeUrl} (integration ${row.id}, ${webhooks.length} webhooks)`,
    );
    return updated;
  } catch (err) {
    // Best-effort cleanup at the store, then drop the half-made row.
    try {
      await adapterFor(row).removeWebhooks();
    } catch {
      /* ignore */
    }
    await db.delete(storeIntegrations).where(eq(storeIntegrations.id, row.id));
    throw err;
  }
}

/** Re-check credentials/liveness on demand. Also un-sticks an errored row. */
export async function validateIntegration(
  userId: string,
  integrationId: string,
): Promise<{ integration: StoreIntegrationRow; ok: boolean; message: string }> {
  const row = await getOwnedIntegration(userId, integrationId);
  if (row.status === "disconnected") {
    return { integration: row, ok: false, message: "This store is disconnected." };
  }

  try {
    const info = await adapterFor(row).validateConnection();
    await db
      .update(storeIntegrations)
      .set({
        status: "active",
        storeInfo: { ...((row.storeInfo ?? {}) as object), ...info },
        lastError: null,
        lastErrorAt: null,
        updatedAt: new Date(),
      })
      .where(eq(storeIntegrations.id, row.id));
    const fresh = await getOwnedIntegration(userId, integrationId);
    return { integration: fresh, ok: true, message: `Connected to ${info.name}.` };
  } catch (err) {
    await markIntegrationFailure(row.id, err);
    const fresh = await getOwnedIntegration(userId, integrationId);
    return {
      integration: fresh,
      ok: false,
      message: err instanceof Error ? err.message : "Validation failed",
    };
  }
}

/**
 * Disconnect (Phase 12). Removes the webhooks at the platform, wipes the stored
 * credentials, and parks the row as `disconnected`. History (imported orders,
 * webhook events, sync runs) is kept — the orders already exist in the system
 * and must keep their provenance.
 */
export async function disconnectIntegration(
  userId: string,
  integrationId: string,
): Promise<StoreIntegrationRow> {
  const row = await getOwnedIntegration(userId, integrationId);

  if (row.status !== "disconnected") {
    try {
      await adapterFor(row).disconnect();
    } catch (err) {
      // A store that is offline or has already revoked our key must not block
      // the seller from disconnecting on our side.
      logger.warn(
        `${TAG} Remote teardown failed for ${integrationId} — ${(err as Error).message}`,
      );
    }
  }

  const [updated] = await db
    .update(storeIntegrations)
    .set({
      status: "disconnected",
      credentials: null,
      webhookIds: [],
      syncStartedAt: null,
      lastError: null,
      lastErrorAt: null,
      updatedAt: new Date(),
    })
    .where(eq(storeIntegrations.id, row.id))
    .returning();

  logger.info(`${TAG} Disconnected ${row.platform} integration ${integrationId}`);
  return updated;
}

/** Recent sync runs for the details view. */
export async function listSyncRuns(integrationId: string, limit = 10) {
  return db
    .select()
    .from(storeSyncRuns)
    .where(eq(storeSyncRuns.integrationId, integrationId))
    .orderBy(desc(storeSyncRuns.startedAt))
    .limit(limit);
}

/** How many orders this integration has imported (shown on the card). */
export async function countImportedOrders(integrationId: string): Promise<number> {
  const rows = await db
    .select({ id: storeOrders.id })
    .from(storeOrders)
    .where(eq(storeOrders.integrationId, integrationId));
  return rows.length;
}
