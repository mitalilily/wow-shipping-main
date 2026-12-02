import { Router } from "express";
import { validate } from "../middleware/validate.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { publicToolsLimiter } from "../middleware/rateLimiter.js";
import {
  publicRateEstimateValidation,
  publicTrackValidation,
} from "../validators/publicTools.validator.js";
import {
  handlePublicRateEstimate,
  handlePublicTrack,
} from "../controllers/publicTools.controller.js";

/**
 * Unauthenticated endpoints powering the marketing site's rate calculator and
 * AWB tracking. Both are IP rate-limited; tracking exposes only the booked
 * courier's public display name/logo, never seller or consignee contact data.
 */
const router = Router();

router.post(
  "/rate-estimate",
  publicToolsLimiter,
  publicRateEstimateValidation,
  validate,
  asyncHandler(handlePublicRateEstimate),
);

router.get(
  "/track/:awb",
  publicToolsLimiter,
  publicTrackValidation,
  validate,
  asyncHandler(handlePublicTrack),
);

export default router;
