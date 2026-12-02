/**
 * Store integrations (WooCommerce, Shopify, …).
 *
 * Everything platform-specific lives behind this barrel: controllers, cron and
 * the order/shipment services import from here and never from an adapter file.
 */

export * from "./types.js";
export { createStoreAdapter, isSupportedPlatform } from "./registry.js";
export {
  adapterFor,
  buildWebhookUrl,
  clearIntegrationError,
  connectWooCommerce,
  countImportedOrders,
  disconnectIntegration,
  getIntegrationById,
  getOwnedIntegration,
  listIntegrations,
  listSyncRuns,
  markIntegrationFailure,
  normalizeStoreUrl,
  readCredentials,
  isUniqueViolation,
  serializeIntegration,
  setIntegrationStatus,
  storeHost,
  toStoreContext,
  validateIntegration,
  type PublicStoreIntegration,
  type StoreIntegrationRow,
} from "./integration.js";
export {
  beginShopifyConnect,
  completeShopifyConnect,
  shopifyCallbackUrl,
  signOAuthState,
  verifyOAuthState,
} from "./shopifyOAuth.js";
export { ensureAccessToken, mintAccessToken } from "./shopifyClientCredentials.js";
export {
  connectShopifyWithToken,
  type ConnectShopifyTokenInput,
} from "./shopifyToken.js";
export { importNormalizedOrder, type ImportResult } from "./orderImport.js";
export { runSync, runSyncInBackground, syncSingleOrder, type SyncSummary } from "./sync.js";
export {
  processStoreWebhookEvent,
  receiveStoreWebhook,
  retryFailedWebhookEvents,
  verifyShopifySignature,
  verifyWooSignature,
} from "./webhooks.js";
export {
  buyerTrackingUrl,
  notifyStoreOfShipment,
  notifyStoreOfShipmentAsync,
  retryFailedTrackingPushes,
} from "./tracking.js";
export { WooCommerceAdapter, WOO_WEBHOOK_TOPICS } from "./WooCommerceAdapter.js";
export {
  ShopifyAdapter,
  SHOPIFY_REQUIRED_TOPICS,
  SHOPIFY_OPTIONAL_TOPICS,
  parseNextLink,
} from "./ShopifyAdapter.js";
