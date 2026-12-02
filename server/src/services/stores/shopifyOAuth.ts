import crypto from "crypto";
import jwt from "jsonwebtoken";
import { eq } from "drizzle-orm";

import { db } from "../../config/db.js";
import { storeIntegrations } from "../../db/schema.js";
import { shopifyConfig, shopifyStoreScopes, isShopifyConfigured } from "../../config/shopify.js";
import { brand } from "../../config/brand.js";
import logger from "../../config/logger.js";
import { encryptJson } from "../../utils/secretBox.js";
import {
  buildWebhookUrl,
  adapterFor,
  normalizeStoreUrl,
  storeHost,
  type StoreIntegrationRow,
} from "./integration.js";
import { StoreIntegrationError } from "./types.js";
import {
  normalizeShopDomain,
  verifyOAuthHmac,
  exchangeCodeForToken,
} from "../shopify.js";

/**
 * Shopify install/authorization flow for store integrations (Phase 8).
 *
 * The crypto half — callback HMAC verification and the code→token exchange —
 * is reused from services/shopify.ts, which already implements Shopify's
 * current OAuth contract for "Login with Shopify". Bringing in
 * @shopify/shopify-api purely for this would duplicate that with a second
 * session/storage model, so the existing helpers are shared instead.
 *
 * OAuth `state` is a short-lived signed JWT rather than a DB row: it carries
 * the seller id and the shop, so the callback can prove *which* logged-in
 * seller started the install even though Shopify redirects the browser back
 * with no Authorization header.
 */

const TAG = "[ShopifyOAuth]";
const STATE_TTL_SECONDS = 15 * 60;

interface OAuthStatePayload {
  userId: string;
  shop: string;
  nonce: string;
  /** Where to send the merchant's browser once the install completes. */
  returnTo?: string;
}

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new StoreIntegrationError(500, "misconfigured", "JWT_SECRET is not configured");
  }
  return secret;
}

export function signOAuthState(payload: Omit<OAuthStatePayload, "nonce">): string {
  return jwt.sign(
    { ...payload, nonce: crypto.randomBytes(16).toString("hex") },
    getJwtSecret(),
    { expiresIn: STATE_TTL_SECONDS },
  );
}

/** Returns null for a missing/expired/tampered state — the caller must 400. */
export function verifyOAuthState(state: string | undefined): OAuthStatePayload | null {
  if (!state) return null;
  try {
    return jwt.verify(state, getJwtSecret()) as OAuthStatePayload;
  } catch (err) {
    logger.warn(`${TAG} Rejected OAuth state — ${(err as Error).message}`);
    return null;
  }
}

/** Redirect URI Shopify calls back. Must match the app's allowed URLs exactly. */
export function shopifyCallbackUrl(): string {
  if (shopifyConfig.storeRedirectUri) return shopifyConfig.storeRedirectUri;
  return `${brand.apiUrl.replace(/\/+$/, "")}/api/integrations/shopify/callback`;
}

export interface BeginShopifyConnectResult {
  authorizeUrl: string;
  shop: string;
}

/** Step 1 — hand the seller panel the URL to send the merchant to. */
export function beginShopifyConnect(input: {
  userId: string;
  shop: string;
  returnTo?: string;
}): BeginShopifyConnectResult {
  if (!isShopifyConfigured()) {
    throw new StoreIntegrationError(
      503,
      "misconfigured",
      "Shopify is not configured on this environment yet. Contact support.",
    );
  }

  const shop = normalizeShopDomain(input.shop);
  if (!shop) {
    throw new StoreIntegrationError(
      400,
      "misconfigured",
      "Enter your permanent Shopify domain, e.g. my-store.myshopify.com",
    );
  }

  const state = signOAuthState({ userId: input.userId, shop, returnTo: input.returnTo });
  const params = new URLSearchParams({
    client_id: shopifyConfig.apiKey,
    scope: shopifyStoreScopes,
    redirect_uri: shopifyCallbackUrl(),
    state,
  });

  return { authorizeUrl: `https://${shop}/admin/oauth/authorize?${params.toString()}`, shop };
}

export interface CompleteShopifyConnectResult {
  integration: StoreIntegrationRow;
  returnTo?: string;
  userId: string;
}

/**
 * Step 2 — the callback. Order matters: verify the query HMAC *before* the
 * state, and both before any token exchange, so a forged callback never
 * reaches Shopify with our app secret.
 */
export async function completeShopifyConnect(
  query: Record<string, unknown>,
): Promise<CompleteShopifyConnectResult> {
  if (!isShopifyConfigured()) {
    throw new StoreIntegrationError(503, "misconfigured", "Shopify is not configured");
  }

  if (!verifyOAuthHmac(query)) {
    throw new StoreIntegrationError(
      401,
      "invalid_signature",
      "Could not verify this response came from Shopify",
    );
  }

  const state = verifyOAuthState(typeof query.state === "string" ? query.state : undefined);
  if (!state) {
    throw new StoreIntegrationError(
      400,
      "misconfigured",
      "This authorization link has expired. Start the connection again.",
    );
  }

  const shop = normalizeShopDomain(typeof query.shop === "string" ? query.shop : undefined);
  if (!shop || shop !== state.shop) {
    throw new StoreIntegrationError(
      400,
      "misconfigured",
      "The store that authorized does not match the one you started with",
    );
  }

  const code = typeof query.code === "string" ? query.code : "";
  if (!code) {
    throw new StoreIntegrationError(400, "misconfigured", "Shopify did not return an authorization code");
  }

  const accessToken = await exchangeCodeForToken(shop, code);
  const storeUrl = normalizeStoreUrl("shopify", shop);

  // Re-connecting an existing store reuses its row (and therefore its webhook
  // URL and imported-order links) instead of creating a second integration.
  const existing = await db.query.storeIntegrations.findFirst({
    where: eq(storeIntegrations.storeUrl, storeUrl),
  });

  if (existing && existing.userId !== state.userId && existing.status !== "disconnected") {
    throw new StoreIntegrationError(
      409,
      "misconfigured",
      "This Shopify store is already connected to another account.",
    );
  }

  const credentials = encryptJson({
    accessToken,
    shopDomain: shop,
    scopes: shopifyStoreScopes,
  });

  let row: StoreIntegrationRow;
  if (existing) {
    [row] = await db
      .update(storeIntegrations)
      .set({
        userId: state.userId,
        status: "connecting",
        credentials,
        storeUrl,
        lastError: null,
        lastErrorAt: null,
        updatedAt: new Date(),
      })
      .where(eq(storeIntegrations.id, existing.id))
      .returning();
  } else {
    [row] = await db
      .insert(storeIntegrations)
      .values({
        userId: state.userId,
        platform: "shopify",
        name: storeHost(storeUrl),
        storeUrl,
        status: "connecting",
        credentials,
        storeInfo: { apiVersion: shopifyConfig.apiVersion },
      })
      .returning();
  }

  try {
    const adapter = adapterFor(row);
    const info = await adapter.validateConnection();

    // Drop any subscriptions from a previous install before re-registering, so
    // a reconnect can't leave the store double-posting every order to us.
    await adapter.removeWebhooks((row.webhookIds ?? []) as string[]);
    const webhooks = await adapter.registerWebhooks();

    const [updated] = await db
      .update(storeIntegrations)
      .set({
        status: "active",
        name: info.name || row.name,
        storeInfo: {
          ...info,
          apiVersion: shopifyConfig.apiVersion,
          scopes: shopifyStoreScopes,
          connectedAt: new Date().toISOString(),
        },
        webhookIds: webhooks.map((w) => w.id),
        updatedAt: new Date(),
      })
      .where(eq(storeIntegrations.id, row.id))
      .returning();

    logger.info(
      `${TAG} Shopify connected — ${shop} (integration ${row.id}, ${webhooks.length} webhooks, delivery ${buildWebhookUrl("shopify", row.id)})`,
    );
    return { integration: updated, returnTo: state.returnTo, userId: state.userId };
  } catch (err) {
    // Keep the row (the token is valid — the merchant authorized us) but park
    // it in `error` so the panel can offer a retry instead of a silent failure.
    await db
      .update(storeIntegrations)
      .set({
        status: "error",
        lastError: (err as Error).message?.slice(0, 500) ?? "Connection failed",
        lastErrorAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(storeIntegrations.id, row.id));
    throw err;
  }
}
