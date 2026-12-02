import { body, query } from "express-validator";
import { WEBHOOK_EVENTS } from "../services/webhook.js";

const strictBoolean = (value: unknown) => typeof value === "boolean";

export const createWebhookValidation = [
  body("url").isString().isLength({ min: 1, max: 2_048 }).withMessage("url must be a valid HTTPS URL"),
  body("description").optional({ nullable: true }).isString().isLength({ max: 500 }).withMessage("description must be at most 500 characters"),
];

export const updateWebhookValidation = [
  body().custom((value) => {
    if (!value || typeof value !== "object") throw new Error("A JSON request body is required");
    if (!("url" in value) && !("description" in value) && !("isActive" in value)) throw new Error("Provide url, description, or isActive");
    return true;
  }),
  body("url").optional().isString().isLength({ min: 1, max: 2_048 }).withMessage("url must be a valid HTTPS URL"),
  body("description").optional({ nullable: true }).isString().isLength({ max: 500 }).withMessage("description must be at most 500 characters"),
  body("isActive").optional().custom(strictBoolean).withMessage("isActive must be a JSON boolean"),
];

export const testWebhookValidation = [
  body("event").optional().isIn(["webhook.ping", ...WEBHOOK_EVENTS]).withMessage("Invalid webhook event"),
];

export const webhookDeliveryQueryValidation = [
  query("page").optional().isInt({ min: 1, max: 1_000_000 }),
  query("limit").optional().isInt({ min: 1, max: 100 }),
  query("status").optional().isIn(["pending", "delivering", "retrying", "success", "failed", "delivered"]),
  query("event").optional().isIn(["webhook.ping", ...WEBHOOK_EVENTS]),
];

export const strictBooleanBodyValidation = [
  body("isActive").custom(strictBoolean).withMessage("isActive must be a JSON boolean"),
];
