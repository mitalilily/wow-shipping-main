import crypto from "crypto";

import { shopifyConfig } from "../config/shopify.js";
import { HTTP_TIMEOUT_SHORT } from "../config/constants.js";
import logger from "../config/logger.js";
import { AppError } from "../utils/AppError.js";

/**
 * Shopify OAuth helpers — the stateless HTTP/crypto half of "Login with
 * Shopify". User upsert + session minting live in services/auth.ts
 * (loginWithShopify), mirroring how loginWithGoogle is split from the Google
 * userinfo fetch.
 */

export class ShopifyAuthError extends AppError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = "ShopifyAuthError";
  }
}

/**
 * Normalize merchant input to a canonical `<store>.myshopify.com` host, or
 * null if it isn't a valid myshopify domain. Mirrors the client-side check in
 * ShopifyButton — never trust the query param even though the client validated
 * it, since the install route is hit directly via the browser.
 */
export function normalizeShopDomain(input: string | undefined): string | null {
  if (!input) return null;
  let v = input.trim().toLowerCase();
  if (!v) return null;
  v = v.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!v.includes(".")) v = `${v}.myshopify.com`;
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(v)) return null;
  return v;
}

/** Build the Shopify OAuth authorize URL the merchant is redirected to. */
export function buildAuthorizeUrl(
  shop: string,
  redirectUri: string,
  state: string,
): string {
  const params = new URLSearchParams({
    client_id: shopifyConfig.apiKey,
    scope: shopifyConfig.scopes,
    redirect_uri: redirectUri,
    state,
  });
  return `https://${shop}/admin/oauth/authorize?${params.toString()}`;
}

/**
 * Verify the HMAC signature Shopify appends to the callback query string.
 * Removes `hmac`/`signature`, sorts the rest, then HMAC-SHA256s the
 * `key=value&...` string with the app secret and timing-safe compares.
 */
export function verifyOAuthHmac(query: Record<string, unknown>): boolean {
  const { hmac, signature: _signature, ...rest } = query;
  if (typeof hmac !== "string" || !hmac) return false;

  const message = Object.keys(rest)
    .sort()
    .map((key) => `${key}=${String(rest[key])}`)
    .join("&");

  const digest = crypto
    .createHmac("sha256", shopifyConfig.apiSecret)
    .update(message)
    .digest("hex");

  try {
    const a = Buffer.from(digest, "hex");
    const b = Buffer.from(hmac, "hex");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/** Exchange the temporary OAuth `code` for a permanent admin access token. */
export async function exchangeCodeForToken(
  shop: string,
  code: string,
): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`https://${shop}/admin/oauth/access_token`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        client_id: shopifyConfig.apiKey,
        client_secret: shopifyConfig.apiSecret,
        code,
      }),
      signal: AbortSignal.timeout(HTTP_TIMEOUT_SHORT),
    });
  } catch (err) {
    logger.error(`[ShopifyAuth] Token exchange request failed for shop=${shop}`, err);
    throw new ShopifyAuthError(502, "Could not reach Shopify to complete sign-in");
  }

  if (!res.ok) {
    logger.warn(`[ShopifyAuth] Token exchange rejected for shop=${shop} status=${res.status}`);
    throw new ShopifyAuthError(401, "Shopify rejected the authorization code");
  }

  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) {
    logger.warn(`[ShopifyAuth] Token exchange returned no access_token for shop=${shop}`);
    throw new ShopifyAuthError(502, "Shopify did not return an access token");
  }
  return data.access_token;
}

export interface ShopProfile {
  email: string | null;
  name: string | null;
  ownerName: string | null;
}

/** Read the shop's owner email + store name via the Admin API. */
export async function fetchShopProfile(
  shop: string,
  accessToken: string,
): Promise<ShopProfile> {
  let res: Response;
  try {
    res = await fetch(
      `https://${shop}/admin/api/${shopifyConfig.apiVersion}/shop.json`,
      {
        headers: { "X-Shopify-Access-Token": accessToken, Accept: "application/json" },
        signal: AbortSignal.timeout(HTTP_TIMEOUT_SHORT),
      },
    );
  } catch (err) {
    logger.error(`[ShopifyAuth] shop.json request failed for shop=${shop}`, err);
    throw new ShopifyAuthError(502, "Could not load your Shopify store profile");
  }

  if (!res.ok) {
    logger.warn(`[ShopifyAuth] shop.json fetch failed for shop=${shop} status=${res.status}`);
    throw new ShopifyAuthError(502, "Could not load your Shopify store profile");
  }

  const data = (await res.json()) as {
    shop?: { email?: string; name?: string; shop_owner?: string };
  };
  const profile = data.shop ?? {};
  return {
    email: profile.email?.toLowerCase() ?? null,
    name: profile.name ?? null,
    ownerName: profile.shop_owner ?? null,
  };
}
