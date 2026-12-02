import { body, param } from "express-validator";

export const createCourierBrandValidation = [
  body("name").isString().trim().notEmpty().withMessage("Brand name is required"),
  body("slug").optional({ values: "falsy" }).isString().trim(),
  body("logoUrl").optional({ values: "null" }).isString().trim(),
  body("isActive").optional().isBoolean().withMessage("isActive must be a boolean"),
];

export const updateCourierBrandValidation = [
  param("id").isUUID().withMessage("Invalid brand ID"),
  body("name").optional().isString().trim().notEmpty().withMessage("Brand name cannot be empty"),
  body("logoUrl").optional({ values: "null" }).isString().trim(),
  body("isActive").optional().isBoolean().withMessage("isActive must be a boolean"),
];

export const courierBrandIdValidation = [
  param("id").isUUID().withMessage("Invalid brand ID"),
];
