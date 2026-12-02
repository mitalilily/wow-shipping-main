import axios from "axios";
import { eq } from "drizzle-orm";

import { db } from "../../config/db.js";
import { storeIntegrations } from "../../db/schema.js";
import logger from "../../config/logger.js";
import { encryptJson, decryptJson } from "../../utils/secretBox.js";
import { HTTP_TIMEOUT_SHORT } from "../../config/constants.js";
import type { StoreIntegrationRow } from "./integration.js";
import { StoreIntegrationError } from "./types.js";

/**
 * Shopify's client credentials grant.
 *
 * Shopify stopped issuing pasteable `shpat_` tokens: apps are now created in the
 * Dev Dashboard, which shows a client id and secret instead, and the token is
 * minted by exchanging those against the store. It is the merchant's own app in
 * their own organization, so this replaces the old "create a custom app in the
 * admin and copy the token" flow one-for-one — with two differences that matter
 * to us:
 *
 *   1. Tokens live 24 hours. We cache one and re-mint it when it is close to
 *      expiry, rather than storing a credential that never changes.
 *   2. The app and the store must belong to the same Shopify organization.
 *      That holds for a seller connecting their own store, and is precisely why
 *      *our* platform app cannot mint tokens for someone else's store — that
 *      case still needs OAuth.
 *
 * Docs: https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/client-credentials-grant
 */

const TAG = "[ShopifyClientCreds]";

/** Re-mint this long before the 24h expiry so no in-flight sync trips over it. */
const REFRESH_SKEW_MS = 10 * 60 * 1000;

export interface MintedToken {
  accessToken: string;
  scope: string;
  expiresAt: number;
}

/** Turn Shopify's OAuth error code into the one action that resolves it. */
function grantErrorMessage(
  body: { error?: string; error_description?: string } | undefined,
  shop: string,
): string {
  switch (body?.error) {
    case "app_not_installed":
      return `This app isn't installed on ${shop} yet. Open the app in Shopify's Dev Dashboard, release a version, then click Install and pick this store.`;
    case "invalid_client":
    case "unauthorized_client":
      return "Shopify didn't recognise this Client ID and secret together. Copy both from the same app's Settings → Credentials page.";
    case "invalid_grant":
      return `Shopify won't issue a token for ${shop} with these credentials. The app and the store must belong to the same Shopify organization.`;
    case "unsupported_grant_type":
      return "This app can't use client credentials. Create the app in the Dev Dashboard under the same organization as your store.";
    default:
      return (
        body?.error_description ||
        "Shopify rejected these credentials. Check the Client ID and secret are from the same app, and that the app is installed on this store."
      );
  }
}

export async function mintAccessToken(input: {
  shop: string;
  clientId: string;
  clientSecret: string;
}): Promise<MintedToken> {
  const url = `https://${input.shop}/admin/oauth/access_token`;
  const body = new URLSearchParams({
    client_id: input.clientId,
    client_secret: input.clientSecret,
    grant_type: "client_credentials",
  });

  logger.info(`${TAG} → POST ${url} (grant_type=client_credentials)`);

  let response;
  try {
    response = await axios.request<{ access_token?: string; scope?: string; expires_in?: number }>({
      method: "POST",
      url,
      data: body.toString(),
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      timeout: HTTP_TIMEOUT_SHORT,
      validateStatus: () => true,
    });
  } catch (err) {
    logger.error(`${TAG} ✗ POST ${url} — ${(err as Error).message}`);
    throw new StoreIntegrationError(
      502,
      "store_unreachable",
      `Could not reach ${input.shop}. Check the store domain is correct and the store is online.`,
    );
  }

  if (response.status === 401 || response.status === 400) {
    /**
     * Shopify names the actual problem in the response — pass that through
     * rather than listing every possible cause and leaving the seller to guess
     * which one is theirs.
     */
    const body = response.data as { error?: string; error_description?: string } | undefined;
    logger.warn(
      `${TAG} ← ${response.status} token request rejected for ${input.shop} — ${body?.error ?? "unknown"}`,
    );
    throw new StoreIntegrationError(422, "invalid_credentials", grantErrorMessage(body, input.shop));
  }

  const token = response.data?.access_token;
  if (response.status >= 300 || !token) {
    logger.warn(`${TAG} ← ${response.status} unexpected token response for ${input.shop}`);
    throw new StoreIntegrationError(
      502,
      "sync_failed",
      `Shopify did not return an access token (HTTP ${response.status}).`,
    );
  }

  // 86399s per the docs; trust the response and fall back to 24h.
  const ttlMs = (response.data?.expires_in ?? 86_399) * 1000;
  logger.info(`${TAG} ← token minted for ${input.shop}, expires in ${Math.round(ttlMs / 60000)}m`);

  return {
    accessToken: token,
    scope: response.data?.scope ?? "",
    expiresAt: Date.now() + ttlMs,
  };
}

/**
 * Return a usable token for this integration, minting a fresh one when the
 * cached one is missing or about to expire. The new token is written back to the
 * row so a sync running an hour later doesn't mint another.
 */
export async function ensureAccessToken(row: StoreIntegrationRow): Promise<string> {
  const creds = decryptJson<Record<string, string>>(row.credentials) ?? {};

  if (creds.authMode !== "client_credentials") {
    // OAuth and legacy admin-app tokens are long-lived — nothing to refresh.
    return creds.accessToken ?? "";
  }

  const expiresAt = Number(creds.tokenExpiresAt ?? 0);
  if (creds.accessToken && expiresAt - REFRESH_SKEW_MS > Date.now()) {
    return creds.accessToken;
  }

  const minted = await mintAccessToken({
    shop: creds.shopDomain || row.storeUrl.replace(/^https?:\/\//, ""),
    clientId: creds.clientId ?? "",
    clientSecret: creds.clientSecret ?? "",
  });

  await db
    .update(storeIntegrations)
    .set({
      credentials: encryptJson({
        ...creds,
        accessToken: minted.accessToken,
        tokenExpiresAt: String(minted.expiresAt),
      }),
      updatedAt: new Date(),
    })
    .where(eq(storeIntegrations.id, row.id));

  return minted.accessToken;
}
