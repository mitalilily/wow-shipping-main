import { Router } from "express";
import { param } from "express-validator";
import { requireSuperadminAuth } from "../middleware/auth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { validate } from "../middleware/validate.js";
import { strictBooleanBodyValidation, webhookDeliveryQueryValidation } from "../validators/webhook.validator.js";
import { outboundWebhookActionLimiter } from "../middleware/rateLimiter.js";
import {
  handleAdminReplayWebhook,
  handleAdminToggleWebhook,
  handleAdminWebhookDeliveries,
  handleAdminWebhookEndpoints,
  handleAdminWebhookEvents,
  handleAdminWebhookHealth,
} from "../controllers/adminWebhook.controller.js";

const router = Router();
router.use(requireSuperadminAuth);
router.get("/health", asyncHandler(handleAdminWebhookHealth));
router.get("/events", asyncHandler(handleAdminWebhookEvents));
router.get("/deliveries", webhookDeliveryQueryValidation, validate, asyncHandler(handleAdminWebhookDeliveries));
router.get("/endpoints", asyncHandler(handleAdminWebhookEndpoints));
router.patch("/endpoints/:id", [param("id").isUUID(), ...strictBooleanBodyValidation], validate, asyncHandler(handleAdminToggleWebhook));
router.post("/deliveries/:deliveryId/redeliver", [param("deliveryId").isUUID()], validate, outboundWebhookActionLimiter, asyncHandler(handleAdminReplayWebhook));
export default router;
