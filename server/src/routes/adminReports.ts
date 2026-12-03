import { Router } from "express";
import { requireAdminAuth } from "../middleware/auth.js";
import { attachAdminScope } from "../middleware/adminScope.js";
import { requireAdminPermission } from "../middleware/requireAdminPermission.js";
import { validate } from "../middleware/validate.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import {
  handleAdminGetReportFields,
  handleAdminGenerateReport,
  handleAdminGetReportPreview,
} from "../controllers/adminReports.controller.js";
import {
  adminGenerateReportValidation,
  adminPreviewReportValidation,
} from "../validators/reports.validator.js";

const router = Router();

router.use(requireAdminAuth);
router.use(attachAdminScope);

router.get("/fields", asyncHandler(handleAdminGetReportFields));

router.post(
  "/generate",
  requireAdminPermission("report.generate"),
  adminGenerateReportValidation,
  validate,
  asyncHandler(handleAdminGenerateReport),
);

router.get(
  "/preview",
  requireAdminPermission("report.preview"),
  adminPreviewReportValidation,
  validate,
  asyncHandler(handleAdminGetReportPreview),
);

export default router;
