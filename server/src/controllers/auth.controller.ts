import crypto from "crypto";
import { loginDemoSeller } from "../services/internationalDemo.js";
import type { Request, Response } from "express";
import {
  sendOtp,
  verifyOtp,
  loginWithPassword,
  loginWithGoogle,
  loginWithShopify,
  rotateRefreshToken,
  revokeRefreshToken,
  getUserById,
  userHasPassword,
  completeOnboarding,
  changeOwnPassword,
} from "../services/auth.js";
import {
  normalizeShopDomain,
  buildAuthorizeUrl,
  verifyOAuthHmac,
  exchangeCodeForToken,
  fetchShopProfile,
} from "../services/shopify.js";
import { isShopifyConfigured } from "../config/shopify.js";
import { ensureSellerCode } from "../services/identifiers.js";
import logger from "../config/logger.js";
import { REFRESH_TOKEN_MAX_AGE_MS } from "../config/constants.js";
import { brand } from "../config/brand.js";
import { UserRole } from "../models/User.js";
import { AppError } from "../utils/AppError.js";
import { notifyAsync, notifyAdmins } from "../services/notificationService.js";

function buildDeviceLabel(req: Request): string {
  const ua = req.get("user-agent") ?? "";
  if (!ua) return "a new device";
  const m = ua.match(/(Chrome|Firefox|Safari|Edg|OPR)\/[\d.]+/);
  const browser = m?.[1] === "Edg" ? "Edge" : (m?.[1] ?? "browser");
  const platformMatch = ua.match(
    /Mac OS X|Windows NT|Linux|Android|iPhone|iPad/,
  );
  const os = platformMatch?.[0] ?? "unknown OS";
  return `${browser} on ${os}`;
}

// ── Cookie configuration ──

const REFRESH_COOKIE = "rt"; // httpOnly refresh token cookie name

/**
 * Whether the panel and this API are on different sites.
 *
 * A cross-site cookie is only ever sent when it carries `SameSite=None; Secure`
 * — so deriving that from NODE_ENV is a trap: a staging API whose NODE_ENV is
 * anything but "production" hands the browser a `Lax` cookie, the browser
 * refuses to send it back from the panel's origin, and every refresh fails with
 * "no rt cookie present". The seller is then logged out by the first 401 they
 * meet, whatever caused it.
 *
 * Derive it from the actual deployment instead: the panel's origin (CLIENT_URL)
 * versus this API's (API_PUBLIC_URL). Same host, or plain-HTTP localhost, keeps
 * `Lax`, which is both safer and what local development needs.
 */
const CROSS_SITE_COOKIES = (() => {
  try {
    const app = new URL(brand.appUrl);
    const api = new URL(brand.apiUrl);
    if (app.protocol !== "https:" || api.protocol !== "https:") return false;
    return app.host !== api.host;
  } catch {
    return process.env.NODE_ENV === "production";
  }
})();

const IS_PROD = process.env.NODE_ENV === "production";
const COOKIE_SECURE = IS_PROD || CROSS_SITE_COOKIES;
const COOKIE_SAME_SITE =
  CROSS_SITE_COOKIES || IS_PROD ? ("none" as const) : ("lax" as const);

const ACCESS_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: COOKIE_SECURE,
  sameSite: COOKIE_SAME_SITE,
};

const REFRESH_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: COOKIE_SECURE,
  sameSite: COOKIE_SAME_SITE,
  maxAge: REFRESH_TOKEN_MAX_AGE_MS,
  path: "/",
};

/** Same shape minus maxAge — used for clearCookie calls */
const CLEAR_REFRESH_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: COOKIE_SECURE,
  sameSite: COOKIE_SAME_SITE,
  path: "/",
};

// ── Shopify OAuth state cookie ──
// CSRF nonce for the Shopify OAuth round-trip. The whole install→consent→
// callback dance lands back on *this* (API) origin via top-level navigations,
// so `lax` is sufficient and correct in every environment.

const SHOPIFY_STATE_COOKIE = "shopify_oauth";
const SHOPIFY_STATE_MAX_AGE_MS = 10 * 60 * 1000; // 10 minutes

const SHOPIFY_STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: IS_PROD,
  sameSite: "lax" as const,
  maxAge: SHOPIFY_STATE_MAX_AGE_MS,
  path: "/",
};
const CLEAR_SHOPIFY_STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: IS_PROD,
  sameSite: "lax" as const,
  path: "/",
};

// ── Helpers ──

function formatUser(user: {
  id: string;
  email?: string | null;
  phone?: string | null;
  name?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  role: string;
  teamRole?: string | null;
  parentUserId?: string | null;
  permissions?: string[] | null;
  sellerCode?: string | null;
  isVerified: boolean;
  onboardingComplete: boolean;
}) {
  return {
    id: user.id,
    // Keep _id alongside id while the frontend still expects the Mongo shape.
    _id: user.id,
    email: user.email ?? null,
    phone: user.phone ?? null,
    name: user.name ?? null,
    firstName: user.firstName ?? null,
    lastName: user.lastName ?? null,
    role: user.role,
    teamRole: user.teamRole ?? "owner",
    parentUserId: user.parentUserId ?? null,
    permissions: user.permissions ?? [],
    // Company code shown across the seller panel. Null only for admins and for
    // team members, who show their owner's code instead.
    sellerCode: user.sellerCode ?? null,
    isVerified: user.isVerified,
    onboardingComplete: user.onboardingComplete,
  };
}

// ── OTP handlers ──

export async function handleSendOtp(req: Request, res: Response) {
  logger.info(`[Auth] POST /send-otp from ip=${req.ip}`);
  const result = await sendOtp(req.body.email);
  res.json(result);
}

export async function handleVerifyOtp(req: Request, res: Response) {
  logger.info(`[Auth] POST /verify-otp from ip=${req.ip}`);
  const { user, accessToken, refreshToken, isNewUser } = await verifyOtp(
    req.body.email,
    req.body.code,
  );
  res.cookie(REFRESH_COOKIE, refreshToken, REFRESH_COOKIE_OPTIONS);
  logger.info(
    `[Auth] verify-otp success → setting cookie="${REFRESH_COOKIE}" secure=${REFRESH_COOKIE_OPTIONS.secure} sameSite=${REFRESH_COOKIE_OPTIONS.sameSite}`,
  );
  const hasPassword = await userHasPassword(user.id);
  const device = buildDeviceLabel(req);
  if (isNewUser) {
    notifyAdmins("admin.new_user_registered", {
      userId: user.id,
      userName: user.name ?? user.firstName ?? "New user",
      userEmail: user.email ?? "",
    });
  } else {
    notifyAsync({ userId: user.id, event: "auth.login", data: { device } });
  }
  res.json({
    user: { ...formatUser(user), hasPassword },
    accessToken,
    isNewUser,
  });
}

// ── Password login handler ──

export async function handleLoginPassword(req: Request, res: Response) {
  logger.info(`[Auth] POST /login from ip=${req.ip}`);
  const demo = await loginDemoSeller(
    req.body.identifier,
    req.body.password,
    res,
  );
  if (demo) {
    res.json(demo);
    return;
  }
  const { user, accessToken, refreshToken } = await loginWithPassword(
    req.body.identifier,
    req.body.password,
  );
  res.cookie(REFRESH_COOKIE, refreshToken, REFRESH_COOKIE_OPTIONS);
  logger.info(
    `[Auth] login-password success → setting cookie="${REFRESH_COOKIE}" secure=${REFRESH_COOKIE_OPTIONS.secure} sameSite=${REFRESH_COOKIE_OPTIONS.sameSite}`,
  );
  notifyAsync({
    userId: user.id,
    event: "auth.login",
    data: { device: buildDeviceLabel(req) },
  });
  res.json({ user: { ...formatUser(user), hasPassword: true }, accessToken });
}

// ── Google OAuth handler ──

export async function handleGoogleLogin(req: Request, res: Response) {
  logger.info(`[Auth] POST /google from ip=${req.ip}`);
  const { user, accessToken, refreshToken, isNewUser } = await loginWithGoogle(
    req.body.accessToken,
  );
  res.cookie(REFRESH_COOKIE, refreshToken, REFRESH_COOKIE_OPTIONS);
  logger.info(
    `[Auth] google-login success → setting cookie="${REFRESH_COOKIE}" secure=${REFRESH_COOKIE_OPTIONS.secure} sameSite=${REFRESH_COOKIE_OPTIONS.sameSite}`,
  );
  const hasPassword = await userHasPassword(user.id);
  const device = buildDeviceLabel(req);
  if (isNewUser) {
    notifyAdmins("admin.new_user_registered", {
      userId: user.id,
      userName: user.name ?? user.firstName ?? "New user",
      userEmail: user.email ?? "",
    });
  } else {
    notifyAsync({ userId: user.id, event: "auth.login", data: { device } });
  }
  res.json({
    user: { ...formatUser(user), hasPassword },
    accessToken,
    isNewUser,
  });
}

// ── Shopify OAuth handlers ──
//
// Shopify is a redirect-based, shop-scoped OAuth flow (not a token POST like
// Google), so it needs two GET endpoints the browser navigates through:
//   /shopify/install  → bounce the merchant to Shopify's consent screen
//   /shopify/callback → verify, exchange code, mint our session, redirect home
// On the callback we set the same `rt` refresh cookie the other flows use; the
// client then bootstraps its session via /auth/refresh on the next page load.

function clientUrl(): string {
  const url = process.env.CLIENT_URL?.trim();
  if (!url) throw new Error("CLIENT_URL is not configured");
  return url.replace(/\/+$/, "");
}

/** Where Shopify redirects after consent. Must match an Allowed redirection URL. */
function shopifyRedirectUri(req: Request): string {
  if (process.env.SHOPIFY_REDIRECT_URI) return process.env.SHOPIFY_REDIRECT_URI;
  return `${req.protocol}://${req.get("host")}/api/auth/shopify/callback`;
}

/** Send the browser back to the signup page with an error code to surface. */
function redirectToSignupError(res: Response, code: string) {
  const url = new URL("/signup", clientUrl());
  url.searchParams.set("error", code);
  res.redirect(url.toString());
}

export async function handleShopifyInstall(req: Request, res: Response) {
  logger.info(
    `[Auth] GET /shopify/install from ip=${req.ip} shop=${req.query.shop ?? ""}`,
  );

  if (!isShopifyConfigured()) {
    logger.warn(
      "[Auth] Shopify install hit but SHOPIFY_API_KEY/SECRET are not configured",
    );
    redirectToSignupError(res, "shopify_unavailable");
    return;
  }

  const shop = normalizeShopDomain(
    typeof req.query.shop === "string" ? req.query.shop : undefined,
  );
  if (!shop) {
    redirectToSignupError(res, "shopify_invalid_shop");
    return;
  }

  // CSRF nonce — echoed back as `state` and re-checked on the callback.
  const state = crypto.randomBytes(16).toString("hex");
  res.cookie(
    SHOPIFY_STATE_COOKIE,
    JSON.stringify({ state, shop }),
    SHOPIFY_STATE_COOKIE_OPTIONS,
  );

  const authorizeUrl = buildAuthorizeUrl(shop, shopifyRedirectUri(req), state);
  logger.info(`[Auth] Redirecting to Shopify consent for shop=${shop}`);
  res.redirect(authorizeUrl);
}

export async function handleShopifyCallback(req: Request, res: Response) {
  logger.info(
    `[Auth] GET /shopify/callback from ip=${req.ip} shop=${req.query.shop ?? ""}`,
  );

  if (!isShopifyConfigured()) {
    redirectToSignupError(res, "shopify_unavailable");
    return;
  }

  // Always clear the one-shot state cookie up front.
  res.clearCookie(SHOPIFY_STATE_COOKIE, CLEAR_SHOPIFY_STATE_COOKIE_OPTIONS);

  try {
    const {
      code,
      state,
      shop: shopParam,
    } = req.query as Record<string, string | undefined>;

    // 1. Validate the CSRF state against the cookie we set at install time.
    let cookieState: { state?: string; shop?: string } = {};
    try {
      cookieState = JSON.parse(req.cookies?.[SHOPIFY_STATE_COOKIE] ?? "{}");
    } catch {
      cookieState = {};
    }
    if (!state || !cookieState.state || state !== cookieState.state) {
      logger.warn(
        "[Auth] Shopify callback state mismatch (possible CSRF or expired flow)",
      );
      redirectToSignupError(res, "shopify_state");
      return;
    }

    // 2. Validate the shop domain and that it matches the install request.
    const shop = normalizeShopDomain(shopParam);
    if (!shop || (cookieState.shop && cookieState.shop !== shop)) {
      logger.warn(
        `[Auth] Shopify callback shop mismatch: param=${shopParam} cookie=${cookieState.shop}`,
      );
      redirectToSignupError(res, "shopify_invalid_shop");
      return;
    }

    // 3. Verify Shopify's HMAC signature over the query params.
    if (!verifyOAuthHmac(req.query as Record<string, unknown>)) {
      logger.warn(
        `[Auth] Shopify callback HMAC verification failed for shop=${shop}`,
      );
      redirectToSignupError(res, "shopify_hmac");
      return;
    }

    if (!code) {
      redirectToSignupError(res, "shopify_no_code");
      return;
    }

    // 4. Exchange the code for an admin token and read the shop owner profile.
    const shopifyToken = await exchangeCodeForToken(shop, code);
    const profile = await fetchShopProfile(shop, shopifyToken);

    if (!profile.email) {
      logger.warn(`[Auth] Shopify shop has no owner email: shop=${shop}`);
      redirectToSignupError(res, "shopify_no_email");
      return;
    }

    // 5. Find-or-create the user and mint our own session.
    const { user, refreshToken, isNewUser } = await loginWithShopify({
      shop,
      email: profile.email,
      storeName: profile.name,
      ownerName: profile.ownerName,
    });

    res.cookie(REFRESH_COOKIE, refreshToken, REFRESH_COOKIE_OPTIONS);
    logger.info(
      `[Auth] shopify-login success → setting cookie="${REFRESH_COOKIE}" userId=${user.id} isNew=${isNewUser}`,
    );

    const device = buildDeviceLabel(req);
    if (isNewUser) {
      notifyAdmins("admin.new_user_registered", {
        userId: user.id,
        userName: user.name ?? user.firstName ?? "New user",
        userEmail: user.email ?? "",
      });
    } else {
      notifyAsync({ userId: user.id, event: "auth.login", data: { device } });
    }

    // 6. Hand back to the client, which bootstraps the session from the cookie.
    res.redirect(`${clientUrl()}/signup`);
  } catch (err) {
    const status = err instanceof AppError ? err.status : 500;
    logger.error(`[Auth] Shopify callback failed (status=${status})`, err);
    redirectToSignupError(res, "shopify_failed");
  }
}

// ── Refresh token handler ──

export async function handleRefresh(req: Request, res: Response) {
  const token = req.cookies?.[REFRESH_COOKIE];
  logger.info(
    `[Auth] POST /refresh from ip=${req.ip} hasCookie=${!!token} cookies=${Object.keys(req.cookies ?? {}).join(",")}`,
  );

  if (!token) {
    logger.warn(
      `[Auth] Refresh failed: no "${REFRESH_COOKIE}" cookie present. Origin=${req.headers.origin} Referer=${req.headers.referer}`,
    );
    res.status(401).json({ error: "No refresh token provided" });
    return;
  }

  try {
    const { accessToken, refreshToken, userId } = await rotateRefreshToken(
      token,
      UserRole.USER,
    );
    res.cookie(REFRESH_COOKIE, refreshToken, REFRESH_COOKIE_OPTIONS);
    logger.info(`[Auth] Refresh success for userId=${userId}`);
    res.json({ accessToken, userId });
  } catch (err) {
    // Clear the invalid cookie before re-throwing
    res.clearCookie(REFRESH_COOKIE, CLEAR_REFRESH_COOKIE_OPTIONS);
    throw err;
  }
}

// ── Session handler ──

export async function handleGetMe(req: Request, res: Response) {
  // For team members, `req.actorId` is the member's own id; for owners it
  // equals `req.userId`. /me always returns the *actual* logged-in user.
  const actorId = res.locals.adminSellerView ? req.userId : req.actorId ?? req.userId;
  logger.info(`[Auth] GET /me from ip=${req.ip} actorId=${actorId ?? "none"}`);
  if (!actorId) {
    logger.warn("[Auth] get-me failed: no actor on request");
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  const [user, hasPassword, sellerCode] = await Promise.all([
    getUserById(actorId),
    userHasPassword(actorId),
    // Resolved rather than read off the row: a team member has no code of its
    // own and must show the owner's, and this doubles as the safety net for any
    // seller account that predates the code column.
    ensureSellerCode(req.userId ?? actorId),
  ]);
  if (!user) {
    logger.warn(`[Auth] get-me failed: user not found for actorId=${actorId}`);
    throw new AppError(404, "User not found");
  }
  logger.info(`[Auth] get-me success for actorId=${actorId}`);
  res.json({ user: { ...formatUser(user), sellerCode, hasPassword, adminView: !!res.locals.adminSellerView } });
}

// ── Change own password handler ──

export async function handleChangePassword(req: Request, res: Response) {
  const actorId = req.actorId ?? req.userId;
  if (!actorId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  await changeOwnPassword(
    actorId,
    req.body.currentPassword,
    req.body.newPassword,
  );
  notifyAsync({ userId: actorId, event: "auth.password_reset" });
  res.json({ message: "Password updated successfully", hasPassword: true });
}

// ── Onboarding handler ──

export async function handleOnboarding(req: Request, res: Response) {
  if (!req.userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  const user = await completeOnboarding(req.userId, req.body);
  const hasPassword = await userHasPassword(user.id);
  res.json({ user: { ...formatUser(user), hasPassword } });
}

// ── Logout handler ──

export async function handleLogout(req: Request, res: Response) {
  logger.info(`[Auth] POST /logout from ip=${req.ip}`);
  const token = req.cookies?.[REFRESH_COOKIE];
  if (token) {
    try {
      await revokeRefreshToken(token);
      logger.info("[Auth] Refresh token revoked on logout");
    } catch (err) {
      logger.warn("[Auth] Failed to revoke refresh token on logout", err);
    }
  }
  res.clearCookie(REFRESH_COOKIE, CLEAR_REFRESH_COOKIE_OPTIONS);
  res.json({ message: "Logged out" });
}
