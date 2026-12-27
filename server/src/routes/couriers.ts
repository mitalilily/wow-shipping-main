import { Router } from "express";
import multer from "multer";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../config/db.js";
import { couriers } from "../db/schema.js";
import { uploadDocument } from "../services/storage.js";
import { AppError } from "../utils/AppError.js";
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
const iconUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });
router.post("/:id/icon", courierIdValidation, validate, iconUpload.single("icon"), asyncHandler(async (req, res) => {
  const file = req.file;
  if (!file) throw new AppError(400, "Choose a PNG, JPEG or WebP icon");
  const b = file.buffer;
  const png = b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const jpeg = b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  const webp = b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP";
  const kind = png ? { ext: "png", mime: "image/png" } : jpeg ? { ext: "jpg", mime: "image/jpeg" } : webp ? { ext: "webp", mime: "image/webp" } : null;
  if (!kind) throw new AppError(400, "Choose a PNG, JPEG or WebP icon");
  const courier = await db.query.couriers.findFirst({ where: eq(couriers.id, req.params.id) });
  if (!courier) throw new AppError(404, "Courier not found");
  const filename = `${randomUUID()}.${kind.ext}`;
  await uploadDocument(`courier-icons/${courier.id}/${filename}`, b, kind.mime);
  const logo = `/api/public/courier-icon/${courier.id}/${filename}`;
  await db.update(couriers).set({ logo, updatedAt: new Date() }).where(eq(couriers.id, courier.id));
  res.json({ logo });
}));

export default router;
