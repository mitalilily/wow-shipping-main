import { Router } from "express";
import { endSellerViewSession, redeemSellerViewTicket } from "../services/sellerView.js";
import { AppError } from "../utils/AppError.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { otpSendLimiter, loginLimiter } from "../middleware/rateLimiter.js";
import {
  sendOtpValidation,
  verifyOtpValidation,
  loginPasswordValidation,
  googleLoginValidation,
  onboardingValidation,
  changePasswordValidation,
} from "../validators/auth.validator.js";
import {
  handleSendOtp,
  handleVerifyOtp,
  handleLoginPassword,
  handleGoogleLogin,
  handleShopifyInstall,
  handleShopifyCallback,
  handleRefresh,
  handleGetMe,
  handleOnboarding,
  handleLogout,
  handleChangePassword,
} from "../controllers/auth.controller.js";

const router = Router();

router.post("/admin-view/redeem", loginLimiter, asyncHandler(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(await redeemSellerViewTicket(req.body?.ticket));
}));
router.post("/admin-view/exit", requireAuth, asyncHandler(async (_req, res) => {
  if (!res.locals.sellerViewSessionId) throw new AppError(403, "No admin seller view is active");
  await endSellerViewSession(res.locals.sellerViewSessionId);
  res.setHeader("Cache-Control", "no-store");
  res.json({ exited: true });
}));

// OTP flow
router.post("/send-otp", otpSendLimiter, sendOtpValidation, validate, asyncHandler(handleSendOtp));
router.post("/verify-otp", loginLimiter, verifyOtpValidation, validate, asyncHandler(handleVerifyOtp));

// Password login
router.post("/login", loginLimiter, loginPasswordValidation, validate, asyncHandler(handleLoginPassword));

// Google OAuth
router.post("/google", loginLimiter, googleLoginValidation, validate, asyncHandler(handleGoogleLogin));

// Shopify OAuth (shop-scoped, redirect-based — browser GET navigations).
// install bounces to Shopify's consent screen; callback completes the flow.
router.get("/shopify/install", loginLimiter, asyncHandler(handleShopifyInstall));
router.get("/shopify/callback", asyncHandler(handleShopifyCallback));

// Refresh access token (reads httpOnly cookie)
router.post("/refresh", asyncHandler(handleRefresh));

// Protected
router.get("/me", requireAuth, asyncHandler(handleGetMe));
router.post("/onboarding", requireAuth, onboardingValidation, validate, asyncHandler(handleOnboarding));
router.post(
  "/change-password",
  requireAuth,
  changePasswordValidation,
  validate,
  asyncHandler(handleChangePassword),
);

// Logout
router.post("/logout", asyncHandler(handleLogout));

export default router;
