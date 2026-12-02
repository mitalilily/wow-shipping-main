import { body, param } from "express-validator";

export const publicRateEstimateValidation = [
  body("origin")
    .isString()
    .matches(/^\d{6}$/)
    .withMessage("Valid 6-digit origin pincode required"),
  body("destination")
    .isString()
    .matches(/^\d{6}$/)
    .withMessage("Valid 6-digit destination pincode required"),
  body("weight")
    .isFloat({ min: 1, max: 70000 })
    .withMessage("Weight in grams must be between 1 and 70000"),
  body("length").optional().isFloat({ min: 0, max: 500 }).withMessage("Length must be 0-500 cm"),
  body("breadth").optional().isFloat({ min: 0, max: 500 }).withMessage("Breadth must be 0-500 cm"),
  body("height").optional().isFloat({ min: 0, max: 500 }).withMessage("Height must be 0-500 cm"),
  body("paymentType")
    .isIn(["prepaid", "cod"])
    .withMessage("paymentType must be 'prepaid' or 'cod'"),
  body("orderAmount")
    .optional()
    .isFloat({ min: 0 })
    .withMessage("orderAmount must be a non-negative number"),
];

export const publicTrackValidation = [
  param("awb")
    .isString()
    .trim()
    .isLength({ min: 6, max: 64 })
    .withMessage("Enter a valid AWB / tracking number")
    .matches(/^[A-Za-z0-9\-_/]+$/)
    .withMessage("AWB number contains invalid characters"),
];
