import { Router } from "express";

import { asyncHandler } from "../middleware/asyncHandler.js";
import { validate } from "../middleware/validate.js";
import { storeWebhookLimiter } from "../middleware/rateLimiter.js";
import { storeWebhookParams } from "../validators/storeIntegration.validator.js";
import { handleStoreWebhook } from "../controllers/storeWebhook.controller.js";

/**
 * Inbound storefront webhooks. Unauthenticated by necessity — WooCommerce and
 * Shopify POST directly — so authenticity comes from the HMAC signature, which
 * is checked before anything is read from the body.
 *
 * Mounted at /api/store-webhooks, alongside the existing /api/courier-webhooks
 * receivers, so both inbound-from-third-party surfaces sit together and neither
 * collides with /api/webhooks (the seller's own outbound subscriptions).
 */
const router = Router();

router.post(
  "/:platform/:integrationId",
  storeWebhookLimiter,
  storeWebhookParams,
  validate,
  asyncHandler(handleStoreWebhook),
);

export default router;
