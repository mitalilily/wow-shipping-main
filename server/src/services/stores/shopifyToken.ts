import { eq } from "drizzle-orm";

import { db } from "../../config/db.js";
import { storeIntegrations } from "../../db/schema.js";
import logger from "../../config/logger.js";
import { encryptJson } from "../../utils/secretBox.js";
import { shopifyConfig } from "../../config/shopify.js";
import { normalizeShopDomain } from "../shopify.js";
import {
  adapterFor,
  buildWebhookUrl,
  normalizeStoreUrl,
  storeHost,
  isUniqueViolation,
  type StoreIntegrationRow,
} from "./integration.js";
import { StoreIntegrationError } from "./types.js";
import { mintAccessToken } from "./shopifyClientCredentials.js";

/**
 * Connecting a Shopify store with an admin-created custom app (Phase 8b).
 *
 * The OAuth flow needs a Partner app, and Shopify only lets a Partner app be
 * installed on a live store after review — which blocks every seller until we
 * pass that review. A custom app made inside the merchant's own admin has no
 * such gate: the merchant picks the scopes, installs it on their own store and
 * gets a permanent Admin API token. They paste that token here.
 *
 * Everything downstream is identical to OAuth — same adapter, same webhooks,
 * same sync — because the adapter only ever needed `accessToken` + `shopDomain`.
 * The one real difference is the webhook secret: a custom app signs deliveries
 * with *its own* API secret, so we store it per integration and the webhook
 * verifier prefers it over the platform app's.
 */

const TAG = "[ShopifyToken]";

export interface ConnectShopifyTokenInput {
  userId: string;
  shop: string;
  /**
   * Either half of this pair. Shopify's Dev Dashboard issues a client id and
   * secret (we mint tokens from them), while stores whose custom app predates
   * that change still hold a permanent `shpat_` token.
   */
  clientId?: string;
  clientSecret?: string;
  accessToken?: string;
  /** The app's API secret key — used to verify incoming webhooks. */
  apiSecret?: string;
  name?: string;
}

export async function connectShopifyWithToken(
  input: ConnectShopifyTokenInput,
): Promise<StoreIntegrationRow> {
  const shop = normalizeShopDomain(input.shop);
  if (!shop) {
    throw new StoreIntegrationError(
      400,
      "misconfigured",
      "Enter your permanent Shopify domain, e.g. my-store.myshopify.com",
    );
  }

  const clientId = input.clientId?.trim() ?? "";
  const clientSecret = input.clientSecret?.trim() ?? "";
  const pastedToken = input.accessToken?.trim() ?? "";
  const usesClientCredentials = Boolean(clientId && clientSecret);

  if (!usesClientCredentials && !pastedToken) {
    throw new StoreIntegrationError(
      422,
      "invalid_credentials",
      "Enter the app's Client ID and Client secret from the Shopify Dev Dashboard.",
    );
  }
  // Admin API tokens are `shpat_…` (custom app) or `shpca_…` (collaborator).
  // Catching the obvious paste mistakes here beats a bare 401 from Shopify.
  if (!usesClientCredentials && pastedToken.startsWith("shpss_")) {
    throw new StoreIntegrationError(
      422,
      "invalid_credentials",
      "That looks like a Client secret. Paste it in the Client secret field along with the Client ID.",
    );
  }

  /**
   * Both paths converge on one access token. With client credentials we mint it
   * now — which doubles as the credential check, since Shopify rejects the grant
   * outright if the pair is wrong or the app isn't installed on this store.
   */
  const minted = usesClientCredentials
    ? await mintAccessToken({ shop, clientId, clientSecret })
    : null;
  const accessToken = minted?.accessToken ?? pastedToken;

  // Custom apps sign their webhooks with the client secret, so that is the
  // verification secret when we have it.
  const apiSecret = input.apiSecret?.trim() || clientSecret;
  const storeUrl = normalizeStoreUrl("shopify", shop);

  let row: StoreIntegrationRow;
  try {
    [row] = await db
      .insert(storeIntegrations)
      .values({
        userId: input.userId,
        platform: "shopify",
        name: input.name?.trim() || storeHost(storeUrl),
        storeUrl,
        status: "connecting",
        credentials: encryptJson({
          accessToken,
          shopDomain: shop,
          ...(apiSecret ? { apiSecret } : {}),
          ...(usesClientCredentials
            ? {
                clientId,
                clientSecret,
                tokenExpiresAt: String(minted!.expiresAt),
                authMode: "client_credentials",
              }
            : { authMode: "token" }),
        }),
        storeInfo: {
          apiVersion: shopifyConfig.apiVersion,
          authMode: usesClientCredentials ? "client_credentials" : "token",
        },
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
    const info = await adapter.validateConnection().catch((err: unknown) => {
      // "Reconnect the store to re-authorize" is the right words for a token
      // that went stale, and the wrong ones for a seller who just pasted the
      // wrong string — there is nothing to re-authorize yet.
      if (err instanceof StoreIntegrationError && err.code === "auth_expired") {
        throw new StoreIntegrationError(
          422,
          "invalid_credentials",
          "Shopify rejected these credentials. Check the app is installed on this store, " +
            "and that the Client ID and secret both belong to that same app.",
        );
      }
      throw err;
    });
    const webhooks = await adapter.registerWebhooks();

    const [updated] = await db
      .update(storeIntegrations)
      .set({
        status: "active",
        name: input.name?.trim() || info.name || row.name,
        storeInfo: {
          ...info,
          apiVersion: shopifyConfig.apiVersion,
          authMode: usesClientCredentials ? "client_credentials" : "token",
          connectedAt: new Date().toISOString(),
        },
        webhookIds: webhooks.map((w) => w.id),
        lastError: null,
        lastErrorAt: null,
        updatedAt: new Date(),
      })
      .where(eq(storeIntegrations.id, row.id))
      .returning();

    logger.info(
      `${TAG} Shopify connected by ${usesClientCredentials ? "client credentials" : "token"} — ` +
        `${shop} (integration ${row.id}, ` +
        `${webhooks.length} webhooks, delivery ${buildWebhookUrl("shopify", row.id)}` +
        `${apiSecret ? "" : ", NO api secret — webhooks will be rejected"})`,
    );
    return updated;
  } catch (err) {
    // Same cleanup as the WooCommerce path: undo whatever landed at the store,
    // then drop the half-made row so the seller can simply try again.
    try {
      await adapterFor(row).removeWebhooks();
    } catch {
      /* the store may be unreachable — nothing to undo */
    }
    await db.delete(storeIntegrations).where(eq(storeIntegrations.id, row.id));
    throw err;
  }
}
