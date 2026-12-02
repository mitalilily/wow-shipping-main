import { body, param } from "express-validator";

/** Shared: :id must be one of ours (uuid) before it ever reaches the DB. */
export const integrationIdParam = [
  param("id").isUUID().withMessage("Invalid integration ID"),
];

export const connectWooCommerceValidator = [
  body("storeUrl")
    .trim()
    .notEmpty()
    .withMessage("Store URL is required")
    .isLength({ max: 255 })
    .withMessage("Store URL is too long"),
  body("consumerKey")
    .trim()
    .notEmpty()
    .withMessage("Consumer key is required")
    // WooCommerce keys are "ck_<40 hex>", but plugins vary — keep the check loose
    // and let the store itself be the authority on validity.
    .isLength({ min: 8, max: 255 })
    .withMessage("Consumer key looks invalid"),
  body("consumerSecret")
    .trim()
    .notEmpty()
    .withMessage("Consumer secret is required")
    .isLength({ min: 8, max: 255 })
    .withMessage("Consumer secret looks invalid"),
  body("name").optional().trim().isLength({ max: 120 }).withMessage("Name is too long"),
];

export const connectShopifyValidator = [
  body("shop")
    .trim()
    .notEmpty()
    .withMessage("Shopify store domain is required")
    .isLength({ max: 255 })
    .withMessage("Store domain is too long"),
  body("returnTo").optional().trim().isURL().withMessage("Invalid return URL"),
];

/**
 * Token connect: the merchant pastes credentials from their own admin-created
 * app. Length bounds only — Shopify itself is the authority on validity, and a
 * too-strict prefix check would break the day Shopify changes token formats.
 */
export const connectShopifyTokenValidator = [
  body("shop")
    .trim()
    .notEmpty()
    .withMessage("Shopify store domain is required")
    .isLength({ max: 255 })
    .withMessage("Store domain is too long"),
  // Shopify's Dev Dashboard issues a client id + secret; stores whose custom app
  // predates that still hold a permanent access token. Either pair connects, so
  // the requirement is "one of them", checked here rather than in the service.
  body("clientId")
    .optional({ values: "falsy" })
    .trim()
    .isLength({ min: 8, max: 255 })
    .withMessage("Client ID looks invalid"),
  body("clientSecret")
    .optional({ values: "falsy" })
    .trim()
    .isLength({ min: 8, max: 255 })
    .withMessage("Client secret looks invalid"),
  body("accessToken")
    .optional({ values: "falsy" })
    .trim()
    .isLength({ min: 8, max: 255 })
    .withMessage("Access token looks invalid"),
  body("apiSecret")
    .optional({ values: "falsy" })
    .trim()
    .isLength({ min: 8, max: 255 })
    .withMessage("API secret key looks invalid"),
  body().custom((value: Record<string, unknown>) => {
    const hasPair = Boolean(value.clientId && value.clientSecret);
    if (!hasPair && !value.accessToken) {
      throw new Error("Enter the app's Client ID and Client secret");
    }
    if (value.clientId && !value.clientSecret) throw new Error("Client secret is required");
    if (value.clientSecret && !value.clientId) throw new Error("Client ID is required");
    return true;
  }),
  body("name").optional().trim().isLength({ max: 120 }).withMessage("Name is too long"),
];

export const storeWebhookParams = [
  param("platform")
    .isIn(["woocommerce", "shopify"])
    .withMessage("Unsupported platform"),
  param("integrationId").isUUID().withMessage("Invalid integration ID"),
];
