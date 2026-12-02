import { Router } from "express";

import { requireAuth } from "../middleware/auth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { validate } from "../middleware/validate.js";
import { storeConnectLimiter } from "../middleware/rateLimiter.js";
import {
  connectShopifyValidator,
  connectShopifyTokenValidator,
  connectWooCommerceValidator,
  integrationIdParam,
} from "../validators/storeIntegration.validator.js";
import {
  handleConnectShopify,
  handleConnectWooCommerce,
  handleDisconnectIntegration,
  handleGetIntegration,
  handleListIntegrations,
  handleShopifyCallback,
  handleSyncIntegration,
  handleValidateIntegration,
  handleConnectShopifyToken,
} from "../controllers/storeIntegration.controller.js";

/**
 * Shopify's OAuth callback arrives in the merchant's browser with no bearer
 * token, so it lives on its own unauthenticated router — the signed `state`
 * carries the seller identity. Mounted BEFORE the authenticated router so
 * `/integrations/shopify/callback` is never shadowed by `/integrations/:id`.
 */
export const publicStoreIntegrationRouter = Router();

publicStoreIntegrationRouter.get(
  "/shopify/callback",
  storeConnectLimiter,
  asyncHandler(handleShopifyCallback),
);

// ── Seller routes (authenticated) ──

const router = Router();
router.use(requireAuth);

router.get("/", asyncHandler(handleListIntegrations));

router.post(
  "/woocommerce/connect",
  storeConnectLimiter,
  connectWooCommerceValidator,
  validate,
  asyncHandler(handleConnectWooCommerce),
);

router.post(
  "/shopify/connect",
  storeConnectLimiter,
  connectShopifyValidator,
  validate,
  asyncHandler(handleConnectShopify),
);

router.post(
  "/shopify/connect-token",
  storeConnectLimiter,
  connectShopifyTokenValidator,
  validate,
  asyncHandler(handleConnectShopifyToken),
);

router.get("/:id", integrationIdParam, validate, asyncHandler(handleGetIntegration));

router.post(
  "/:id/sync",
  storeConnectLimiter,
  integrationIdParam,
  validate,
  asyncHandler(handleSyncIntegration),
);

router.post(
  "/:id/validate",
  storeConnectLimiter,
  integrationIdParam,
  validate,
  asyncHandler(handleValidateIntegration),
);

router.delete("/:id", integrationIdParam, validate, asyncHandler(handleDisconnectIntegration));

export default router;
