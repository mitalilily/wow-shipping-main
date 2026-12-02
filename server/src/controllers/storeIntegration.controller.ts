import type { Request, Response } from "express";

import logger from "../config/logger.js";
import { brand } from "../config/brand.js";
import {
  beginShopifyConnect,
  buildWebhookUrl,
  completeShopifyConnect,
  connectShopifyWithToken,
  connectWooCommerce,
  countImportedOrders,
  disconnectIntegration,
  getOwnedIntegration,
  listIntegrations,
  listSyncRuns,
  runSync,
  runSyncInBackground,
  serializeIntegration,
  validateIntegration,
  StoreIntegrationError,
  type StorePlatform,
} from "../services/stores/index.js";

const TAG = "[StoreIntegrationController]";

/**
 * Seller-facing integration API (Phase 13). Every handler resolves the
 * integration through `getOwnedIntegration(req.userId, id)`, so an id belonging
 * to another seller is a 404 — ownership is never assumed from the URL.
 */

/** GET /api/integrations */
export async function handleListIntegrations(req: Request, res: Response) {
  const rows = await listIntegrations(req.userId!);
  const integrations = await Promise.all(
    rows.map(async (row) => ({
      ...serializeIntegration(row),
      importedOrders: await countImportedOrders(row.id),
    })),
  );
  res.json({ success: true, integrations });
}

/** GET /api/integrations/:id */
export async function handleGetIntegration(req: Request, res: Response) {
  const row = await getOwnedIntegration(req.userId!, req.params.id);
  const [runs, importedOrders] = await Promise.all([
    listSyncRuns(row.id),
    countImportedOrders(row.id),
  ]);
  res.json({
    success: true,
    integration: {
      ...serializeIntegration(row),
      importedOrders,
      webhookUrl: buildWebhookUrl(row.platform as StorePlatform, row.id),
    },
    syncRuns: runs,
  });
}

/** POST /api/integrations/woocommerce/connect */
export async function handleConnectWooCommerce(req: Request, res: Response) {
  const { storeUrl, consumerKey, consumerSecret, name } = req.body as Record<string, string>;

  const integration = await connectWooCommerce({
    userId: req.userId!,
    storeUrl,
    consumerKey,
    consumerSecret,
    name,
  });

  // First import runs in the background — connecting must not block on a store
  // with 4,000 historical orders.
  runSyncInBackground(integration, { trigger: "initial", full: true });

  res.status(201).json({ success: true, integration: serializeIntegration(integration) });
}

/**
 * POST /api/integrations/shopify/connect-token
 *
 * The no-OAuth path: the merchant made a custom app in their own Shopify admin
 * and pastes its Admin API token. Same shape of response as the WooCommerce
 * connect — the store is live by the time we reply, with the backfill running
 * behind it.
 */
export async function handleConnectShopifyToken(req: Request, res: Response) {
  const { shop, clientId, clientSecret, accessToken, apiSecret, name } = req.body as Record<
    string,
    string
  >;

  const integration = await connectShopifyWithToken({
    userId: req.userId!,
    shop,
    clientId,
    clientSecret,
    accessToken,
    apiSecret,
    name,
  });

  runSyncInBackground(integration, { trigger: "initial", full: true });

  res.status(201).json({ success: true, integration: serializeIntegration(integration) });
}

/** POST /api/integrations/shopify/connect — returns the authorize URL. */
export async function handleConnectShopify(req: Request, res: Response) {
  const { shop, returnTo } = req.body as Record<string, string>;
  const { authorizeUrl, shop: normalized } = beginShopifyConnect({
    userId: req.userId!,
    shop,
    returnTo,
  });
  res.json({ success: true, authorizeUrl, shop: normalized });
}

/**
 * GET /api/integrations/shopify/callback — hit by the merchant's browser, so it
 * cannot carry a bearer token. The signed OAuth `state` is what identifies the
 * seller; the response is a redirect back into the panel, never JSON.
 */
export async function handleShopifyCallback(req: Request, res: Response) {
  const panelUrl = `${brand.appUrl.replace(/\/+$/, "")}/settings/integrations`;
  try {
    const { integration, returnTo } = await completeShopifyConnect(
      req.query as Record<string, unknown>,
    );
    runSyncInBackground(integration, { trigger: "initial", full: true });

    const target = returnTo?.startsWith(brand.appUrl) ? returnTo : panelUrl;
    res.redirect(`${target}?connected=shopify&store=${encodeURIComponent(integration.storeUrl)}`);
  } catch (err) {
    const message =
      err instanceof StoreIntegrationError || err instanceof Error
        ? err.message
        : "Could not connect the store";
    logger.warn(`${TAG} Shopify callback failed — ${message}`);
    res.redirect(`${panelUrl}?error=${encodeURIComponent(message)}`);
  }
}

/**
 * GET /api/admin/users/:id/store-integrations
 *
 * Support answering "where do this seller's orders come from" without asking
 * them to read it off their own screen. Credentials are never part of the
 * serialized shape, so there is nothing here an admin shouldn't see.
 */
export async function handleAdminListUserIntegrations(req: Request, res: Response) {
  const rows = await listIntegrations(req.params.id);
  const integrations = await Promise.all(
    rows.map(async (row) => ({
      ...serializeIntegration(row),
      importedOrders: await countImportedOrders(row.id),
    })),
  );
  res.json({ success: true, integrations });
}

/** POST /api/integrations/:id/sync */
export async function handleSyncIntegration(req: Request, res: Response) {
  const row = await getOwnedIntegration(req.userId!, req.params.id);
  const summary = await runSync(row, {
    trigger: "manual",
    full: req.body?.full === true,
  });
  res.json({ success: true, summary });
}

/** POST /api/integrations/:id/validate */
export async function handleValidateIntegration(req: Request, res: Response) {
  const { integration, ok, message } = await validateIntegration(req.userId!, req.params.id);
  res.json({ success: true, ok, message, integration: serializeIntegration(integration) });
}

/** DELETE /api/integrations/:id */
export async function handleDisconnectIntegration(req: Request, res: Response) {
  const integration = await disconnectIntegration(req.userId!, req.params.id);
  res.json({ success: true, integration: serializeIntegration(integration) });
}
