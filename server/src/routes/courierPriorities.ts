import { Router } from "express";
import { body } from "express-validator";
import { requireAuth } from "../middleware/auth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { validate } from "../middleware/validate.js";
import {
  availablePriorityCouriers,
  getSellerCourierPriorities,
  setSellerCourierPriorities,
} from "../services/courierPriority.js";

const router = Router();

router.get(
  "/",
  requireAuth,
  asyncHandler(async (req, res) => {
    const [priority, available] = await Promise.all([
      getSellerCourierPriorities(req.userId!),
      availablePriorityCouriers(req.userId!),
    ]);
    const rankedIds = new Set(priority.map((courier) => courier.courierId));
    res.json({ priority, available: available.filter((courier) => !rankedIds.has(courier.courierId)) });
  }),
);

router.put(
  "/",
  requireAuth,
  [
    body("courierIds").isArray({ max: 100 }).withMessage("courierIds must be an array of up to 100 couriers"),
    body("courierIds.*").isUUID().withMessage("Each courier ID must be valid"),
  ],
  validate,
  asyncHandler(async (req, res) => {
    const priority = await setSellerCourierPriorities(req.userId!, req.body.courierIds ?? []);
    res.json({ priority });
  }),
);

export default router;
