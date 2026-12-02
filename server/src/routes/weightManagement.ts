import { Router } from "express";
import multer from "multer";
import { requireAuth, requireAdminAuth } from "../middleware/auth.js";
import { requireAdminPermission } from "../middleware/requireAdminPermission.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import {
  handleAdminCreateDiscrepancy,
  handleAdminCreateFreeze,
  handleAdminDiscrepancyAction,
  handleAdminDiscrepancyDetail,
  handleAdminDiscrepancyEvidence,
  handleAdminDiscrepancyCsv,
  handleAdminDiscrepancies,
  handleAdminFreezeAction,
  handleAdminFreezeEvidence,
  handleAdminFreezeList,
  handleExportDiscrepancies,
  handleListSellerDiscrepancies,
  handleListSellerFreezes,
  handleSellerDiscrepancyAction,
  handleSellerDiscrepancyDetail,
  handleSellerDiscrepancyEvidence,
  handleSellerFreezeAction,
  handleSellerFreezeEvidence,
  handleWeightEvidence,
  handleEvidencePackage,
} from "../controllers/weightManagement.controller.js";
import { evidenceCategories } from "../services/weightEvidenceValidation.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => cb(null, file.mimetype.startsWith("image/")),
});
const csvUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });
const packageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 7, fields: 2, fieldSize: 16384 } }).fields(evidenceCategories.map((name) => ({ name, maxCount: 1 })));
const uploadPackage: import("express").RequestHandler = (req, res, next) => packageUpload(req, res, (error: unknown) => {
  if (error instanceof multer.MulterError) { res.status(400).json({ error: error.code === "LIMIT_FILE_SIZE" ? "Each evidence image must be 8 MB or smaller" : "Upload at most one image in each of the seven evidence categories" }); return; }
  next(error);
});

export const sellerWeightManagementRouter = Router();
sellerWeightManagementRouter.use(requireAuth);
sellerWeightManagementRouter.get("/evidence", asyncHandler(handleWeightEvidence));
sellerWeightManagementRouter.get("/discrepancies", asyncHandler(handleListSellerDiscrepancies));
sellerWeightManagementRouter.get("/discrepancies/:id", asyncHandler(handleSellerDiscrepancyDetail));
sellerWeightManagementRouter.post("/discrepancies/:id/action", asyncHandler(handleSellerDiscrepancyAction));
sellerWeightManagementRouter.post("/discrepancies/:id/evidence", upload.single("image"), asyncHandler(handleSellerDiscrepancyEvidence));
sellerWeightManagementRouter.get("/freezes", asyncHandler(handleListSellerFreezes));
sellerWeightManagementRouter.post("/freezes/:id/action", asyncHandler(handleSellerFreezeAction));
sellerWeightManagementRouter.post("/freezes/:id/evidence", upload.single("image"), asyncHandler(handleSellerFreezeEvidence));
sellerWeightManagementRouter.post("/discrepancies/:id/evidence-package", uploadPackage, asyncHandler(handleEvidencePackage("discrepancy")));
sellerWeightManagementRouter.post("/freezes/:id/evidence-package", uploadPackage, asyncHandler(handleEvidencePackage("freeze")));

export const adminWeightManagementRouter = Router();
adminWeightManagementRouter.use(requireAdminAuth);
adminWeightManagementRouter.get("/evidence", requireAdminPermission("weight.view"), asyncHandler(handleWeightEvidence));
adminWeightManagementRouter.get("/discrepancies", asyncHandler(handleAdminDiscrepancies));
adminWeightManagementRouter.get("/discrepancies/export", requireAdminPermission("weight.view"), asyncHandler(handleExportDiscrepancies));
adminWeightManagementRouter.post("/discrepancies", requireAdminPermission("weight.manage"), asyncHandler(handleAdminCreateDiscrepancy));
adminWeightManagementRouter.post("/discrepancies/import", requireAdminPermission("weight.manage"), csvUpload.single("file"), asyncHandler(handleAdminDiscrepancyCsv));
adminWeightManagementRouter.get("/discrepancies/:id", requireAdminPermission("weight.view"), asyncHandler(handleAdminDiscrepancyDetail));
adminWeightManagementRouter.post("/discrepancies/:id/action", requireAdminPermission("weight.manage"), asyncHandler(handleAdminDiscrepancyAction));
adminWeightManagementRouter.post("/discrepancies/:id/evidence", requireAdminPermission("weight.manage"), upload.single("image"), asyncHandler(handleAdminDiscrepancyEvidence));
adminWeightManagementRouter.get("/freezes", asyncHandler(handleAdminFreezeList));
adminWeightManagementRouter.post("/freezes", requireAdminPermission("weight.manage"), asyncHandler(handleAdminCreateFreeze));
adminWeightManagementRouter.post("/freezes/:id/action", requireAdminPermission("weight.manage"), asyncHandler(handleAdminFreezeAction));
adminWeightManagementRouter.post("/freezes/:id/evidence", requireAdminPermission("weight.manage"), upload.single("image"), asyncHandler(handleAdminFreezeEvidence));
adminWeightManagementRouter.post("/discrepancies/:id/evidence-package", requireAdminPermission("weight.manage"), uploadPackage, asyncHandler(handleEvidencePackage("discrepancy", true)));
adminWeightManagementRouter.post("/freezes/:id/evidence-package", requireAdminPermission("weight.manage"), uploadPackage, asyncHandler(handleEvidencePackage("freeze", true)));
