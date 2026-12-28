import { Router } from "express";
import { validate } from "../middleware/validate.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { handleGetUser, handleListUsers, handleToggleUserActive, handleUpdateUserPlan, handleUpdateUserCompanyProfile, handleUpdateUserCodRemittanceCycle, handleUpdateAllSellerCodRemittanceCycles, handleGetUserPickupAddresses, handleGetUserSummary } from "../controllers/user.controller.js";
import {
  handleAdminListTeamMembers,
  handleAdminCreateTeamMember,
  handleAdminDeleteTeamMember,
  handleAdminUpdateTeamMemberPermissions,
  handleAdminResetUserPassword,
} from "../controllers/teamMember.controller.js";
import { handleAdminListUserIntegrations } from "../controllers/storeIntegration.controller.js";
import { requireAdminAuth, requireSuperadminAuth } from "../middleware/auth.js";
import { createSellerViewTicket } from "../services/sellerView.js";
import { recordAudit } from "../utils/auditLog.js";
import { requireAdminPermission } from "../middleware/requireAdminPermission.js";
import { attachAdminScope } from "../middleware/adminScope.js";
import { listUsersValidation, updateCodRemittanceCycleValidation, updateGlobalCodRemittanceCycleValidation, userIdValidation } from "../validators/user.validator.js";
import {
  createTeamMemberValidation,
  memberIdValidation,
  updateTeamMemberPermissionsValidation,
} from "../validators/teamMember.validator.js";

const router = Router();

router.use(requireAdminAuth);
// Seller scoping for staff admins (superadmin is unrestricted).
router.use(attachAdminScope);

router.post("/:id/seller-view", requireSuperadminAuth, userIdValidation, validate, asyncHandler(async (req, res) => {
  const ticket = await createSellerViewTicket(req.actorId!, req.params.id);
  const url = new URL("/admin-view", process.env.CLIENT_URL || "https://app.wowshippings.com");
  url.hash = ticket;
  recordAudit(req, { action: "seller.enter_view", targetType: "User", targetId: req.params.id, sellerId: req.params.id });
  res.setHeader("Cache-Control", "no-store");
  res.json({ url: url.toString() });
}));

router.get("/", listUsersValidation, validate, asyncHandler(handleListUsers));
router.patch(
  "/cod-remittance-cycle",
  requireAdminPermission("codremittance.credit_manually"),
  updateGlobalCodRemittanceCycleValidation,
  validate,
  asyncHandler(handleUpdateAllSellerCodRemittanceCycles),
);
router.get("/:id/summary", userIdValidation, validate, asyncHandler(handleGetUserSummary));
router.get("/:id/pickup-addresses", userIdValidation, validate, asyncHandler(handleGetUserPickupAddresses));
router.get(
  "/:id/store-integrations",
  userIdValidation,
  validate,
  asyncHandler(handleAdminListUserIntegrations),
);
router.get("/:id", userIdValidation, validate, asyncHandler(handleGetUser));
router.patch(
  "/:id/toggle-active",
  requireAdminPermission("seller.toggle_active"),
  userIdValidation,
  validate,
  asyncHandler(handleToggleUserActive),
);
router.patch(
  "/:id/plan",
  requireAdminPermission("seller.update_plan"),
  userIdValidation,
  validate,
  asyncHandler(handleUpdateUserPlan),
);
router.patch(
  "/:id/company-profile",
  requireAdminPermission("seller.update_profile"),
  userIdValidation,
  validate,
  asyncHandler(handleUpdateUserCompanyProfile),
);
router.patch(
  "/:id/cod-remittance-cycle",
  requireAdminPermission("codremittance.credit_manually"),
  updateCodRemittanceCycleValidation,
  validate,
  asyncHandler(handleUpdateUserCodRemittanceCycle),
);

// Team members (sub-accounts under a seller)
router.get(
  "/:id/team-members",
  userIdValidation,
  validate,
  asyncHandler(handleAdminListTeamMembers),
);
router.post(
  "/:id/team-members",
  requireAdminPermission("seller.manage_team_members"),
  userIdValidation,
  createTeamMemberValidation,
  validate,
  asyncHandler(handleAdminCreateTeamMember),
);
router.delete(
  "/:id/team-members/:memberId",
  requireAdminPermission("seller.manage_team_members"),
  userIdValidation,
  memberIdValidation,
  validate,
  asyncHandler(handleAdminDeleteTeamMember),
);
router.patch(
  "/:id/team-members/:memberId/permissions",
  requireAdminPermission("seller.manage_team_members"),
  userIdValidation,
  updateTeamMemberPermissionsValidation,
  validate,
  asyncHandler(handleAdminUpdateTeamMemberPermissions),
);

// Admin password reset for any user (owner or member)
router.post(
  "/:id/reset-password",
  requireAdminPermission("seller.reset_password"),
  userIdValidation,
  validate,
  asyncHandler(handleAdminResetUserPassword),
);

export default router;
