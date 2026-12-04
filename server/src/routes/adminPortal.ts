import { Router } from "express";
import { requireAdminAuth } from "../middleware/auth.js";
import { attachAdminScope } from "../middleware/adminScope.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import {
  portalDashboard,
  portalSellerIds,
} from "../services/portalDashboard.js";
import { requireAdminPermission } from "../middleware/requireAdminPermission.js";
import { handleAdminGenerateReport } from "../controllers/adminReports.controller.js";
import { AppError } from "../utils/AppError.js";
import { parseDateFilterBoundary } from "../utils/dateFilters.js";
import { assertSeller } from "../services/operations.js";
import { packageDefaults } from "../services/operationalSettings.js";
import { db } from "../config/db.js";
import { sql } from "drizzle-orm";
import { uuid } from "../services/operationsValidation.js";
const router = Router();
router.use(requireAdminAuth, attachAdminScope);
router.get(
  "/booking-options",
  asyncHandler(async (req, res) => {
    const userId = uuid(req.query.userId);
    await assertSeller(
      { actorId: req.userId!, sellerIds: req.adminScope!.scopeIds() },
      userId,
    );
    const staff = (
      await db.execute(
        sql`SELECT id,name,email FROM users WHERE is_active=true AND ((role='admin' AND assigned_seller_ids ? ${userId}) OR (role='user' AND parent_user_id=${userId}::uuid)) ORDER BY name`,
      )
    ).rows;
    res.json({ staff, dimensions: await packageDefaults(userId) });
  }),
);
router.get(
  "/shipments/export",
  requireAdminPermission("report.generate"),
  asyncHandler(async (req, res) => {
    const ids = await portalSellerIds(
      { actorId: req.userId!, sellerIds: req.adminScope!.scopeIds() },
      req.query,
    );
    const stages: Record<string, string[]> = {
      all: [],
      pickup: ["created", "processing", "booked", "pickup_initiated"],
      transit: ["shipped", "in_transit"],
      out: ["out_for_delivery"],
      delivered: ["delivered"],
      ndr: ["ndr"],
      rto: ["rto_initiated", "rto_in_transit", "rto_delivered"],
    };
    const stage = String(req.query.stage ?? "all");
    if (!Object.hasOwn(stages, stage))
      throw new AppError(400, "Unknown shipment stage");
    const from = String(req.query.from ?? ""),
      to = String(req.query.to ?? "");
    const start = parseDateFilterBoundary(from, "start"),
      end = parseDateFilterBoundary(to, "end");
    if (!start || !end || end < start)
      throw new AppError(400, "Choose a valid date range");
    req.adminScope = { ...req.adminScope!, scopeIds: () => ids };
    req.body = {
      reportType: "orders",
      fields: [
        "orderId",
        "awb",
        "sellerCompany",
        "status",
        "orderDate",
        "totalCharge",
      ],
      from,
      to,
      format: "xlsx",
      filters: stages[stage].length ? { status: stages[stage] } : {},
    };
    await handleAdminGenerateReport(req, res);
  }),
);
router.get(
  "/dashboard",
  asyncHandler(async (req, res) => {
    const data = await portalDashboard(
      { actorId: req.userId!, sellerIds: req.adminScope!.scopeIds() },
      req.query,
    );
    const financialsVisible = req.adminScope!.has("dashboard.view_financials");
    res.json(
      financialsVisible
        ? { ...data, financialsVisible }
        : {
            ...data,
            financialsVisible,
            wallet: null,
            recharge: null,
            cod: null,
            lastPayout: null,
            upcoming: null,
            recent: [],
          },
    );
  }),
);
export default router;
