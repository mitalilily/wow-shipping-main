import type { Request, Response, NextFunction } from "express";
import { verifyAccessToken, AuthError } from "../services/auth.js";
import { UserRole } from "../models/User.js";
import logger from "../config/logger.js";
import { auditSellerViewRequest, validateSellerViewSession } from "../services/sellerView.js";

function extractBearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) return header.slice(7);
  return undefined;
}

/**
 * Creates Express middleware that verifies the Bearer access token
 * and enforces one or more allowed roles. Attaches req.userId on success.
 */
function requireRoles(...allowed: UserRole[]) {
  const allowedSet = new Set<UserRole>(allowed);
  const label = allowed.join("|");
  return (req: Request, res: Response, next: NextFunction): void => {
    const token = extractBearerToken(req);

    if (!token) {
      logger.warn(
        `[AuthMiddleware] No bearer token for ${req.method} ${req.path} (required role=${label}) ip=${req.ip}`,
      );
      res.status(401).json({ error: "Authentication required" });
      return;
    }

    try {
      const decoded = verifyAccessToken(token);

      if (!allowedSet.has(decoded.role)) {
        logger.warn(
          `[AuthMiddleware] Role mismatch: required=${label} got=${decoded.role} userId=${decoded.userId} path=${req.path}`,
        );
        res.status(403).json({ error: "Insufficient permissions" });
        return;
      }

      if (decoded.demo) {
        if (process.env.NODE_ENV === "production" || process.env.DEMO_MODE_ENABLED !== "true") {
          res.status(403).json({ error: "Demo access is disabled" });
          return;
        }
        // Demo tokens never gain a platform role or access live purchasing,
        // payments, account changes, integrations, webhooks or staff controls.
        const path = req.originalUrl.split("?")[0];
        const permitted =
          /^\/api\/(international(?:\/|$)|demo(?:\/|$))/.test(path) ||
          (req.method === "GET" &&
            /^\/api\/(auth\/me|pickup-addresses(?:\/|$)|wallet\/balance|notifications(?:\/|$)|dashboard(?:\/|$)|kyc(?:\/|$))/.test(
              path,
            ));
        if (!permitted && !res.locals.demoSandbox) {
          res
            .status(403)
            .json({
              error:
                "This action is unavailable in the demo. No live account or payment was changed.",
            });
          return;
        }
        res.locals.isDemo = true;
      }

      const proceed = () => {
        req.userId = decoded.userId;
        req.actorId = decoded.actorId ?? decoded.userId;
        req.userRole = decoded.role;
        next();
      };
      if (decoded.sellerViewSessionId) {
        if (decoded.role !== UserRole.USER || !decoded.actorId) {
          res.status(401).json({ error: "Invalid seller view" });
          return;
        }
        if (/^\/api\/auth\/(change-password|onboarding)(?:\/|$)/.test(req.originalUrl.split("?")[0])) {
          res.status(403).json({ error: "Account security settings are unavailable in seller view" });
          return;
        }
        void validateSellerViewSession(decoded).then(({ admin }) => {
          res.locals.adminSellerView = true;
          res.locals.sellerViewSessionId = decoded.sellerViewSessionId;
          auditSellerViewRequest(req, res, admin, decoded.userId);
          proceed();
        }).catch(err => {
          res.status(err?.status || 401).json({ error: err?.message || "Seller view has expired" });
        });
        return;
      }
      proceed();
    } catch (err) {
      if (err instanceof AuthError) {
        logger.warn(
          `[AuthMiddleware] Token auth failed for ${req.method} ${req.path}: ${err.message}`,
        );
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error(
        `[AuthMiddleware] Unexpected error verifying token for ${req.path}`,
        err,
      );
      res.status(401).json({ error: "Invalid or expired token" });
    }
  };
}

/** Protects customer routes — requires role: "user" */
const requireSellerToken = requireRoles(UserRole.USER);
export const requireAuth = (req: Request, res: Response, next: NextFunction): void => {
  // Only the authenticated, audited admin workspace router can set this
  // server-side context. Never read delegation from headers or request bodies.
  if (res.locals.internationalAdminSeller && req.userRole === UserRole.SUPERADMIN) {
    req.userId = res.locals.internationalAdminSeller;
    next();
    return;
  }
  requireSellerToken(req, res, next);
};

/** Protects admin routes — accepts both admin and superadmin */
export const requireAdminAuth = requireRoles(
  UserRole.ADMIN,
  UserRole.SUPERADMIN,
);

/** Protects superadmin-only routes (staff management, role presets, global audit log) */
export const requireSuperadminAuth = requireRoles(UserRole.SUPERADMIN);

/**
 * Allows user, admin, or superadmin (e.g. rate calculator used by all panels).
 */
export const requireAnyAuth = requireRoles(
  UserRole.USER,
  UserRole.ADMIN,
  UserRole.SUPERADMIN,
);
