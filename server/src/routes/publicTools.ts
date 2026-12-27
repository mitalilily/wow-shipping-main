import { Router } from "express";
import { eq } from "drizzle-orm";
import { db } from "../config/db.js";
import { couriers } from "../db/schema.js";
import { downloadDocument } from "../services/storage.js";
import { AppError } from "../utils/AppError.js";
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
router.get("/courier-icon/:id/:filename", asyncHandler(async (req, res) => {
  const { id, filename } = req.params;
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f-]{36}\.(png|jpg|webp)$/i.test(filename))
    throw new AppError(404, "Icon not found");
  const row = await db.query.couriers.findFirst({ where: eq(couriers.id, id), columns: { logo: true } });
  if (row?.logo !== `/api/public/courier-icon/${id}/${filename}`) throw new AppError(404, "Icon not found");
  const { buffer, contentType } = await downloadDocument(`courier-icons/${id}/${filename}`);
  res.set({ "Content-Type": contentType, "Cache-Control": "public, max-age=86400, immutable" });
  res.send(buffer);
}));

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
