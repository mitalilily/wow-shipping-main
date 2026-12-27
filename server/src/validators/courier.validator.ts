import { body, param, query } from "express-validator";

export const listCouriersValidation = [
  query("serviceProvider").optional().isString().trim().toLowerCase(),
  query("businessType").optional().isIn(["b2c", "b2b", "international"]).withMessage("Invalid business type"),
  query("configured").optional().isIn(["true", "false"]),
  query("isEnabled").optional().isIn(["true", "false"]).withMessage("isEnabled must be true or false"),
  // "unmapped" is the sentinel for couriers with no brand yet.
  query("brandId")
    .optional()
    .custom((v) => v === "unmapped" || /^[0-9a-f-]{36}$/i.test(v))
    .withMessage("brandId must be a UUID or \"unmapped\""),
  query("page").optional().isInt({ min: 1 }).toInt().withMessage("page must be a positive integer"),
  query("limit").optional().isInt({ min: 1, max: 1000 }).toInt().withMessage("limit must be 1-100"),
];

export const createCourierValidation = [
  body("name").isString().trim().notEmpty().withMessage("Courier name is required"),
  body("serviceProvider")
    .isString()
    .trim()
    .toLowerCase()
    .notEmpty()
    .withMessage("Service provider is required"),
  body("brandId").optional({ values: "null" }).isUUID().withMessage("Invalid brand ID"),
  body("businessType").optional().isArray().withMessage("businessType must be an array"),
  body("businessType.*").optional().isIn(["b2c", "b2b"]).withMessage("businessType values must be b2c or b2b"),
  body("isEnabled").optional().isBoolean().withMessage("isEnabled must be a boolean"),
  body("logo").optional({ values: "null" }).isString(),
];

export const updateCourierValidation = [
  param("id").isUUID().withMessage("Invalid courier ID"),
  body("displayName").optional({ values: "null" }).isString().trim().isLength({ max: 100 }).withMessage("Display name must be at most 100 characters"),
  body("requiresInvoicePdf").optional().isBoolean().withMessage("Invoice PDF setting must be true or false"),
  body("brandId").optional({ values: "null" }).isUUID().withMessage("Invalid brand ID"),
  body("logo").optional({ values: "null" }).isString(),
];

export const courierIdValidation = [
  param("id").isUUID().withMessage("Invalid courier ID"),
];
