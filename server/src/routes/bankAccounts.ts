import { Router } from "express";
import multer from "multer";
import { requireAuth, requireAdminAuth } from "../middleware/auth.js";
import { requireAdminPermission } from "../middleware/requireAdminPermission.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { MAX_UPLOAD_SIZE, KYC_ALLOWED_MIMES } from "../config/constants.js";
import {
  handleListBankAccounts,
  handleAddBankAccount,
  handleDeleteBankAccount,
  handleSetPrimary,
  handleAdminListBankAccounts,
  handleAdminServeCheque,
  handleAdminApproveBankAccount,
  handleAdminRejectBankAccount,
} from "../controllers/bankAccount.controller.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_SIZE },
  fileFilter: (_req, file, cb) => {
    if ((KYC_ALLOWED_MIMES as readonly string[]).includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Only image (JPEG, PNG, WebP) and PDF files are allowed"));
    }
  },
});

// ── Customer routes ──

export const customerBankAccountRouter = Router();
customerBankAccountRouter.use(requireAuth);

customerBankAccountRouter.get("/", asyncHandler(handleListBankAccounts));
customerBankAccountRouter.post(
  "/",
  upload.single("cancelledCheque"),
  asyncHandler(handleAddBankAccount),
);
customerBankAccountRouter.delete("/:id", asyncHandler(handleDeleteBankAccount));
customerBankAccountRouter.patch("/:id/set-primary", asyncHandler(handleSetPrimary));

// ── Admin routes ──

export const adminBankAccountRouter = Router();
adminBankAccountRouter.use(requireAdminAuth);

adminBankAccountRouter.get("/user/:userId", requireAdminPermission("bankaccount.view"), asyncHandler(handleAdminListBankAccounts));
adminBankAccountRouter.get("/:id/cheque", requireAdminPermission("bankaccount.view"), asyncHandler(handleAdminServeCheque));
adminBankAccountRouter.post("/:id/approve", requireAdminPermission("bankaccount.approve"), asyncHandler(handleAdminApproveBankAccount));
adminBankAccountRouter.post("/:id/reject", requireAdminPermission("bankaccount.reject"), asyncHandler(handleAdminRejectBankAccount));
