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
import { calculatePublicInternationalRates } from "../services/internationalRateCalculator.js";
import { resolvePublicPlan } from "../services/publicTools.js";
import { postalCountries } from "../data/postalCountries.js";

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
router.get("/international-countries", (_req, res) => {
  res.setHeader("Cache-Control", "public, max-age=86400");
  res.json({ countries: postalCountries.filter(c => c.code !== "IN").map(({ code, name }) => ({ code, name })) });
});
router.post("/international-rate-estimate", publicToolsLimiter, asyncHandler(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(await calculatePublicInternationalRates(await resolvePublicPlan(), req.body));
}));

router.get(
  "/track/:awb",
  publicToolsLimiter,
  publicTrackValidation,
  validate,
  asyncHandler(handlePublicTrack),
);

export default router;
