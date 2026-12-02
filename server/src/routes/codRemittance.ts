import { Router } from "express";
import { validate } from "../middleware/validate.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { requireAdminAuth, requireAuth } from "../middleware/auth.js";
import { requireAdminPermission } from "../middleware/requireAdminPermission.js";
import {
  handleGetMyStats,
  handleGetMyRemittances,
  handleExportMyRemittances,
  handleExportSingleRemittance,
  handleGetMyRemittanceBatches,
  handleDownloadMyRemittanceBatch,
} from "../controllers/codRemittance.controller.js";
import {
  handleGetStats,
  handleListRemittances,
  handleGetUserRemittances,
  handleCreditRemittance,
  handleAutoCredit,
  handleUpdateNotes,
  handlePreviewSettlementCsv,
  handleConfirmSettlement,
  handleExportRemittances,
  handleGetCsvTemplate,
  handleListRemittanceBatches,
  handleDownloadRemittanceBatch,
} from "../controllers/adminCodRemittance.controller.js";
import {
  listRemittancesValidation,
  remittanceIdValidation,
  userIdParamValidation,
  creditRemittanceValidation,
  autoCreditValidation,
  updateNotesValidation,
  previewCsvValidation,
  confirmSettlementValidation,
} from "../validators/codRemittance.validator.js";

// ── Seller routes ──

export const customerCodRemittanceRouter = Router();
customerCodRemittanceRouter.use(requireAuth);

customerCodRemittanceRouter.get("/stats", asyncHandler(handleGetMyStats));
customerCodRemittanceRouter.get("/batches", asyncHandler(handleGetMyRemittanceBatches));
customerCodRemittanceRouter.get("/batches/:id/report", asyncHandler(handleDownloadMyRemittanceBatch));
customerCodRemittanceRouter.get("/remittances", listRemittancesValidation, validate, asyncHandler(handleGetMyRemittances));
customerCodRemittanceRouter.get("/remittances/export", asyncHandler(handleExportMyRemittances));
customerCodRemittanceRouter.get("/remittances/:id/export", remittanceIdValidation, validate, asyncHandler(handleExportSingleRemittance));

// ── Admin routes ──

export const adminCodRemittanceRouter = Router();
adminCodRemittanceRouter.use(requireAdminAuth);

adminCodRemittanceRouter.get("/stats", requireAdminPermission("codremittance.view"), asyncHandler(handleGetStats));
adminCodRemittanceRouter.get("/batches", requireAdminPermission("codremittance.view"), asyncHandler(handleListRemittanceBatches));
adminCodRemittanceRouter.get("/batches/:id/report", requireAdminPermission("codremittance.export"), asyncHandler(handleDownloadRemittanceBatch));
adminCodRemittanceRouter.get("/remittances", requireAdminPermission("codremittance.view"), listRemittancesValidation, validate, asyncHandler(handleListRemittances));
adminCodRemittanceRouter.get("/remittances/export", requireAdminPermission("codremittance.export"), asyncHandler(handleExportRemittances));
adminCodRemittanceRouter.get("/users/:userId/remittances", requireAdminPermission("codremittance.view"), [...userIdParamValidation, ...listRemittancesValidation], validate, asyncHandler(handleGetUserRemittances));
adminCodRemittanceRouter.post("/remittances/auto-credit", requireAdminPermission("codremittance.credit_manually"), autoCreditValidation, validate, asyncHandler(handleAutoCredit));
adminCodRemittanceRouter.post("/remittances/:id/credit", requireAdminPermission("codremittance.credit_manually"), creditRemittanceValidation, validate, asyncHandler(handleCreditRemittance));
adminCodRemittanceRouter.patch("/remittances/:id/notes", requireAdminPermission("codremittance.update_notes"), updateNotesValidation, validate, asyncHandler(handleUpdateNotes));
adminCodRemittanceRouter.post("/preview-settlement-csv", requireAdminPermission("codremittance.confirm_settlement"), previewCsvValidation, validate, asyncHandler(handlePreviewSettlementCsv));
adminCodRemittanceRouter.post("/confirm-settlement", requireAdminPermission("codremittance.confirm_settlement"), confirmSettlementValidation, validate, asyncHandler(handleConfirmSettlement));
adminCodRemittanceRouter.get("/csv-template", asyncHandler(handleGetCsvTemplate));
