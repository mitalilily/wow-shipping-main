export type StorePlatform = "woocommerce" | "shopify";

export type StoreIntegrationStatus =
  | "connecting"
  | "active"
  | "disconnected"
  | "error"
  | "reauth_required";

/**
 * Exactly what the API returns. Note what is *not* here: consumer secrets and
 * Shopify access tokens never leave the server, so there is nothing to mask,
 * reveal or accidentally log in the panel.
 */
export interface StoreIntegration {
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
  /** "oauth" = installed via Shopify authorization; "token" = pasted credentials. */
  authMode?: "oauth" | "token";
  storeInfo: Record<string, unknown>;
  importedOrders?: number;
  webhookUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SyncRun {
  id: string;
  trigger: string;
  status: string;
  ordersFetched: number;
  ordersCreated: number;
  ordersUpdated: number;
  ordersSkipped: number;
  ordersFailed: number;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface SyncSummary {
  runId: string;
  fetched: number;
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  truncated: boolean;
}

export interface ConnectWooCommercePayload {
  storeUrl: string;
  consumerKey: string;
  consumerSecret: string;
  name?: string;
}

export interface ConnectShopifyTokenPayload {
  shop: string;
  /** Dev Dashboard apps: we mint tokens from these. */
  clientId?: string;
  clientSecret?: string;
  /** Older admin-created custom apps that still hold a permanent shpat_ token. */
  accessToken?: string;
  apiSecret?: string;
  name?: string;
}
