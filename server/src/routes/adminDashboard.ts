import { Router } from "express";
import { requireAdminAuth } from "../middleware/auth.js";
import { attachAdminScope } from "../middleware/adminScope.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { handleAdminDashboard } from "../controllers/adminDashboard.controller.js";

const router = Router();

router.use(requireAdminAuth);
// The dashboard is readable by every admin, but the controller redacts money
// figures for staff without `dashboard.view_financials`.
router.use(attachAdminScope);

router.get("/", asyncHandler(handleAdminDashboard));

export default router;
