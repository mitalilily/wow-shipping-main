import logger from "./logger.js";

/**
 * Shopify OAuth (shop-scoped "Login with Shopify") configuration.
 *
 * Unlike Google — a generic identity provider — Shopify auth is scoped to a
 * single *.myshopify.com store: we redirect the merchant to their store's
 * consent screen, exchange the returned code for an admin access token, then
 * read the shop's owner email to find/create the matching user account.
 *
 * The "Continue with Shopify" button stays hidden on the client until
 * VITE_SHOPIFY_LOGIN_ENABLED=true, and the install route 503s until the
 * API key/secret below are filled in — so an unconfigured deploy can never
 * present a broken flow.
 */

export const shopifyConfig = {
  /** Shopify app API key (a.k.a. Client ID) from the Partner dashboard. */
  apiKey: process.env.SHOPIFY_API_KEY?.trim() || "",

  /** Shopify app API secret (Client secret) — used for HMAC + token exchange. */
  apiSecret: process.env.SHOPIFY_API_SECRET?.trim() || "",

  /**
   * Comma-separated OAuth scopes requested at install time. Minimal default is
   * enough to read the shop profile (owner email) for login; widen this when
   * the order/product integration is built out.
   */
  scopes: process.env.SHOPIFY_SCOPES ?? "read_products",

  /** Admin API version used for the shop.json profile lookup. */
  apiVersion: process.env.SHOPIFY_API_VERSION ?? "2024-10",

  /**
   * Optional explicit OAuth redirect URI. Must exactly match an "Allowed
   * redirection URL" in the Shopify app settings. When unset we derive it from
   * the incoming request host (works for local dev without extra config).
   */
  redirectUri: process.env.SHOPIFY_REDIRECT_URI || undefined,

  /**
   * Redirect URI for the *store integration* install (Settings → Integrations),
   * which is a different callback from the login one above. Defaults to
   * <API_PUBLIC_URL>/api/integrations/shopify/callback.
   */
  storeRedirectUri: process.env.SHOPIFY_STORE_REDIRECT_URI || undefined,
} as const;

/**
 * Scopes requested when a seller connects their store for order sync. Wider
 * than the login scopes above: we read orders, and we write fulfilments to push
 * AWB/tracking back. `write_merchant_managed_fulfillment_orders` is what lets
 * us create the fulfillment against the merchant's own location.
 */
export const shopifyStoreScopes =
  process.env.SHOPIFY_STORE_SCOPES ??
  "read_orders,write_orders,read_fulfillments,write_fulfillments,write_merchant_managed_fulfillment_orders,read_products";

/** True once the app credentials needed for OAuth are present. */
/**
 * Boot-time breadcrumb. A missing key makes every Shopify route 503 with a
 * message that reads like a policy decision rather than a config mistake, so
 * say plainly at startup which it is. Only the last four characters of the
 * client id are printed — never the secret.
 */
export function logShopifyConfigStatus(): void {
  if (!shopifyConfig.apiKey || !shopifyConfig.apiSecret) {
    logger.warn(
      `[Shopify] Not configured — set SHOPIFY_API_KEY and SHOPIFY_API_SECRET ` +
        `Store connect + login will be unavailable until configured.`,
    );
    return;
  }
  logger.info(
    `[Shopify] Configured — client id …${shopifyConfig.apiKey.slice(-4)}, ` +
      `callback ${shopifyConfig.storeRedirectUri ?? "(derived from API_PUBLIC_URL)"}`,
  );
}

export function isShopifyConfigured(): boolean {
  return Boolean(shopifyConfig.apiKey && shopifyConfig.apiSecret);
}
