import { api } from "@/lib/api";
import type {
  ConnectShopifyTokenPayload,
  ConnectWooCommercePayload,
  StoreIntegration,
  SyncRun,
  SyncSummary,
} from "./types";

export const integrationsApi = {
  list: async (): Promise<StoreIntegration[]> => {
    const { data } = await api.get("/integrations");
    return data.integrations ?? [];
  },

  get: async (id: string): Promise<{ integration: StoreIntegration; syncRuns: SyncRun[] }> => {
    const { data } = await api.get(`/integrations/${id}`);
    return { integration: data.integration, syncRuns: data.syncRuns ?? [] };
  },

  connectWooCommerce: async (payload: ConnectWooCommercePayload): Promise<StoreIntegration> => {
    const { data } = await api.post("/integrations/woocommerce/connect", payload);
    return data.integration;
  },

  /** Returns the Shopify consent URL — the browser is sent there, not to the API. */
  connectShopify: async (shop: string): Promise<{ authorizeUrl: string; shop: string }> => {
    const { data } = await api.post("/integrations/shopify/connect", {
      shop,
      // Wherever the seller started — this page answers to both /channels and
      // the legacy /settings/* paths, and landing back on the other one after
      // a consent round-trip is disorienting.
      returnTo: `${window.location.origin}${window.location.pathname}`,
    });
    return data;
  },

  /**
   * The no-OAuth path: the seller made a custom app inside their own Shopify
   * admin and pasted its credentials. Unlike connectShopify this returns a live
   * integration — there is no redirect.
   */
  connectShopifyToken: async (
    payload: ConnectShopifyTokenPayload,
  ): Promise<StoreIntegration> => {
    const { data } = await api.post("/integrations/shopify/connect-token", payload);
    return data.integration;
  },

  sync: async (id: string): Promise<SyncSummary> => {
    const { data } = await api.post(`/integrations/${id}/sync`);
    return data.summary;
  },

  validate: async (
    id: string,
  ): Promise<{ ok: boolean; message: string; integration: StoreIntegration }> => {
    const { data } = await api.post(`/integrations/${id}/validate`);
    return data;
  },

  disconnect: async (id: string): Promise<StoreIntegration> => {
    const { data } = await api.delete(`/integrations/${id}`);
    return data.integration;
  },
};
