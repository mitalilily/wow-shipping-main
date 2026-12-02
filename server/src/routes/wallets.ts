import { Router } from "express";
import { validate } from "../middleware/validate.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { requireAdminAuth, requireAuth } from "../middleware/auth.js";
import { requireAdminPermission } from "../middleware/requireAdminPermission.js";
import {
  handleListWallets,
  handleGetUserWallet,
  handleGetUserTransactions,
  handleExportUserTransactions,
  handleAdjustWallet,
  handleGetWalletRechargeSettings,
  handleUpdateWalletRechargeSettings,
  handleGetMyBalance,
  handleGetMyTransactions,
} from "../controllers/wallet.controller.js";
import { handleGetMyCreditSummary } from "../controllers/creditBilling.controller.js";
import {
  handleGetRechargeSettings,
  handleCreateRechargeOrder,
  handleVerifyRecharge,
} from "../controllers/recharge.controller.js";
import {
  listWalletsValidation,
  walletUserIdValidation,
  listTransactionsValidation,
  adjustWalletValidation,
  updateWalletRechargeSettingsValidation,
} from "../validators/wallet.validator.js";
import {
  createRechargeOrderValidation,
  verifyRechargeValidation,
} from "../validators/recharge.validator.js";

// ── Admin wallet routes ──

export const adminWalletRouter = Router();
adminWalletRouter.use(requireAdminAuth);

adminWalletRouter.get("/", requireAdminPermission("wallet.view"), listWalletsValidation, validate, asyncHandler(handleListWallets));
adminWalletRouter.get("/recharge-settings", requireAdminPermission("wallet.view"), asyncHandler(handleGetWalletRechargeSettings));
adminWalletRouter.put("/recharge-settings", requireAdminPermission("wallet.adjust"), updateWalletRechargeSettingsValidation, validate, asyncHandler(handleUpdateWalletRechargeSettings));
adminWalletRouter.get("/:userId", requireAdminPermission("wallet.view"), walletUserIdValidation, validate, asyncHandler(handleGetUserWallet));
adminWalletRouter.get("/:userId/transactions/export", requireAdminPermission("wallet.view_transactions"), listTransactionsValidation, validate, asyncHandler(handleExportUserTransactions));
adminWalletRouter.get("/:userId/transactions", requireAdminPermission("wallet.view_transactions"), listTransactionsValidation, validate, asyncHandler(handleGetUserTransactions));
adminWalletRouter.post("/:userId/adjust", requireAdminPermission("wallet.adjust"), adjustWalletValidation, validate, asyncHandler(handleAdjustWallet));

// ── Customer wallet routes ──

export const customerWalletRouter = Router();
customerWalletRouter.use(requireAuth);

customerWalletRouter.get("/balance", asyncHandler(handleGetMyBalance));
customerWalletRouter.get("/transactions", asyncHandler(handleGetMyTransactions));
customerWalletRouter.get("/credit-summary", asyncHandler(handleGetMyCreditSummary));
customerWalletRouter.get("/recharge/settings", asyncHandler(handleGetRechargeSettings));
customerWalletRouter.post("/recharge/create-order", createRechargeOrderValidation, validate, asyncHandler(handleCreateRechargeOrder));
customerWalletRouter.post("/recharge/verify", verifyRechargeValidation, validate, asyncHandler(handleVerifyRecharge));
