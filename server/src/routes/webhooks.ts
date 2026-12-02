import { Router } from "express";
import { param } from "express-validator";
import { requireAuth } from "../middleware/auth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { validate } from "../middleware/validate.js";
import { outboundWebhookActionLimiter } from "../middleware/rateLimiter.js";
import {
  createWebhookValidation,
  testWebhookValidation,
  updateWebhookValidation,
  webhookDeliveryQueryValidation,
} from "../validators/webhook.validator.js";
import {
  handleCreateWebhook,
  handleDeleteWebhook,
  handleGetWebhook,
  handleListAllDeliveries,
  handleListDeliveries,
  handleListWebhookEvents,
  handleListWebhooks,
  handleReplayDelivery,
  handleRotateWebhookSecret,
  handleTestWebhook,
  handleUpdateWebhook,
} from "../controllers/webhook.controller.js";

const router = Router();
router.use(requireAuth);

const idValidation = [param("id").isUUID().withMessage("Invalid webhook ID")];

router.get("/events", asyncHandler(handleListWebhookEvents));
router.get("/deliveries", webhookDeliveryQueryValidation, validate, asyncHandler(handleListAllDeliveries));
router.post(
  "/deliveries/:deliveryId/redeliver",
  [param("deliveryId").isUUID().withMessage("Invalid delivery ID")],
  validate,
  outboundWebhookActionLimiter,
  asyncHandler(handleReplayDelivery),
);
router.get("/", asyncHandler(handleListWebhooks));
router.post("/", createWebhookValidation, validate, asyncHandler(handleCreateWebhook));
router.get("/:id", idValidation, validate, asyncHandler(handleGetWebhook));
router.patch("/:id", idValidation, updateWebhookValidation, validate, asyncHandler(handleUpdateWebhook));
router.delete("/:id", idValidation, validate, asyncHandler(handleDeleteWebhook));
router.post("/:id/rotate-secret", idValidation, validate, asyncHandler(handleRotateWebhookSecret));
router.post("/:id/test", idValidation, testWebhookValidation, validate, outboundWebhookActionLimiter, asyncHandler(handleTestWebhook));
router.get("/:id/deliveries", idValidation, webhookDeliveryQueryValidation, validate, asyncHandler(handleListDeliveries));

export default router;
