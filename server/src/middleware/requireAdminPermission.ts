import type { Request, Response, NextFunction } from "express";
import type { AdminPermissionKey } from "../config/adminPermissions.js";
import { attachAdminScope } from "./adminScope.js";
import logger from "../config/logger.js";

/**
 * Route guard enforcing a STAFF ADMIN permission (see ../config/adminPermissions.ts).
 *
 * Mount after an admin auth guard. Superadmins bypass every check; staff admins
 * (role === "admin") must hold the permission in their `permissions` array,
 * which the superadmin manages from Team Members in the admin panel.
 *
 * The guard attaches `req.adminScope` itself when a router hasn't already run
 * `attachAdminScope`, so individual endpoints can opt in with a single line.
 */
export function requireAdminPermission(permission: AdminPermissionKey) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!req.adminScope) {
      // `attachAdminScope` writes its own error response on failure — detect
      // that by checking whether the scope actually landed.
      await new Promise<void>((resolve) => attachAdminScope(req, res, () => resolve()));
      if (!req.adminScope) return;
    }

    const scope = req.adminScope;
    if (scope.has(permission)) {
      next();
      return;
    }

    logger.warn(
      `[AdminRBAC] ${scope.role} ${scope.adminId} denied ${req.method} ${req.originalUrl} — missing "${permission}"`,
    );
    res.status(403).json({
      error: "You don't have permission to do this. Ask your administrator.",
      missing: [permission],
    });
  };
}
