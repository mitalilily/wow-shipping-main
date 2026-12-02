import rateLimit from "express-rate-limit";
import {
  RATE_LIMIT_OTP_WINDOW_MS,
  RATE_LIMIT_OTP_MAX,
  RATE_LIMIT_LOGIN_WINDOW_MS,
  RATE_LIMIT_LOGIN_MAX,
  RATE_LIMIT_PUBLIC_TOOLS_WINDOW_MS,
  RATE_LIMIT_PUBLIC_TOOLS_MAX,
  RATE_LIMIT_STORE_CONNECT_WINDOW_MS,
  RATE_LIMIT_STORE_CONNECT_MAX,
  RATE_LIMIT_STORE_WEBHOOK_WINDOW_MS,
  RATE_LIMIT_STORE_WEBHOOK_MAX,
} from "../config/constants.js";

/** OTP sends per window per IP */
export const otpSendLimiter = rateLimit({
  windowMs: RATE_LIMIT_OTP_WINDOW_MS,
  max: RATE_LIMIT_OTP_MAX,
  message: { error: "Too many OTP requests. Please wait before trying again." },
  standardHeaders: true,
  legacyHeaders: false,
});

/** Login attempts per window per IP */
export const loginLimiter = rateLimit({
  windowMs: RATE_LIMIT_LOGIN_WINDOW_MS,
  max: RATE_LIMIT_LOGIN_MAX,
  message: { error: "Too many login attempts. Please wait before trying again." },
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Store-integration writes (connect / sync / validate) per window per IP.
 * These each fan out to a third-party API, so they're capped well below the
 * general API budget.
 */
export const storeConnectLimiter = rateLimit({
  windowMs: RATE_LIMIT_STORE_CONNECT_WINDOW_MS,
  max: RATE_LIMIT_STORE_CONNECT_MAX,
  message: { error: "Too many store connection attempts. Please wait a few minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

/** Inbound WooCommerce/Shopify webhook deliveries per window per IP. */
export const storeWebhookLimiter = rateLimit({
  windowMs: RATE_LIMIT_STORE_WEBHOOK_WINDOW_MS,
  max: RATE_LIMIT_STORE_WEBHOOK_MAX,
  message: { error: "Too many webhook deliveries" },
  standardHeaders: true,
  legacyHeaders: false,
});

/** Public marketing-site tools (rate calculator, AWB tracking) per window per IP */
export const publicToolsLimiter = rateLimit({
  windowMs: RATE_LIMIT_PUBLIC_TOOLS_WINDOW_MS,
  max: RATE_LIMIT_PUBLIC_TOOLS_MAX,
  message: { error: "Too many requests. Please wait a minute and try again." },
  standardHeaders: true,
  legacyHeaders: false,
});

/** Seller-triggered outbound test/replay calls, keyed by authenticated account. */
export const outboundWebhookActionLimiter = rateLimit({
  windowMs: 60_000,
  max: 30,
  keyGenerator: (req) => req.userId ?? "unauthenticated",
  message: { error: "Too many webhook test or replay requests. Please wait a minute." },
  standardHeaders: true,
  legacyHeaders: false,
});
