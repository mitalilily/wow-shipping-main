import { Router } from "express";
import {
  handleCreateCourier,
  handleDeleteCourier,
  handleListCouriers,
  handleToggleCourier,
  handleUpdateCourier,
} from "../controllers/courier.controller.js";
import {
  handleCreateCourierBrand,
  handleDeleteCourierBrand,
  handleListCourierBrands,
  handleUpdateCourierBrand,
} from "../controllers/courierBrand.controller.js";
import { requireSuperadminAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import {
  courierIdValidation,
  createCourierValidation,
  listCouriersValidation,
  updateCourierValidation,
} from "../validators/courier.validator.js";
import {
  courierBrandIdValidation,
  createCourierBrandValidation,
  updateCourierBrandValidation,
} from "../validators/courierBrand.validator.js";

const router = Router();

router.use(requireSuperadminAuth);

// Courier brands. Registered before "/:id" so "brands" isn't read as a courier id.
router.get("/brands", asyncHandler(handleListCourierBrands));
router.post("/brands", createCourierBrandValidation, validate, asyncHandler(handleCreateCourierBrand));
router.patch("/brands/:id", updateCourierBrandValidation, validate, asyncHandler(handleUpdateCourierBrand));
router.delete("/brands/:id", courierBrandIdValidation, validate, asyncHandler(handleDeleteCourierBrand));

router.get("/", listCouriersValidation, validate, asyncHandler(handleListCouriers));
router.post("/", createCourierValidation, validate, asyncHandler(handleCreateCourier));
router.patch("/:id", updateCourierValidation, validate, asyncHandler(handleUpdateCourier));
router.delete("/:id", courierIdValidation, validate, asyncHandler(handleDeleteCourier));
router.patch("/:id/toggle", courierIdValidation, validate, asyncHandler(handleToggleCourier));

export default router;
