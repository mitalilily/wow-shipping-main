import { Router, type Request, type Response } from "express";
import { param, body } from "express-validator";
import { desc, eq } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, ndrEvents, rtoEvents } from "../db/schema.js";
import { listVisibleTrackingEvents } from "../services/trackingEvents.js";
import { handleAdminListOrders, handleAdminGetOrderById } from "../controllers/adminOrder.controller.js";
import { requireAdminAuth } from "../middleware/auth.js";
import { requireAdminPermission } from "../middleware/requireAdminPermission.js";
import { attachAdminScope } from "../middleware/adminScope.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { validate } from "../middleware/validate.js";
import { parseSortParams } from "../utils/parseQuery.js";
import { listNdrOrders, recordNdr, takeNdrAction } from "../services/ndrService.js";
import { listRtoOrders } from "../services/rtoService.js";
import { cancelOrder } from "../services/orderCancellation.js";

const router = Router();

router.use(requireAdminAuth);
// Seller scoping for staff admins (superadmin is unrestricted).
router.use(attachAdminScope);

// ── Orders CRUD ──
router.get("/", asyncHandler(handleAdminListOrders));
router.get(
  "/:id",
  [param("id").isUUID().withMessage("Invalid order ID")],
  validate,
  asyncHandler(handleAdminGetOrderById),
);

/** POST /admin/orders/:id/cancel — Cancel order (admin) */
router.post(
  "/:id/cancel",
  requireAdminPermission("order.cancel"),
  [param("id").isUUID().withMessage("Invalid order ID")],
  validate,
  asyncHandler(async (req: Request, res: Response) => {
    const order = await db.query.orders.findFirst({
      where: eq(orders.id, req.params.id),
      columns: { userId: true },
    });
    if (!order) { res.status(404).json({ message: "Order not found" }); return; }
    req.adminScope?.assertCanAccessSeller(order.userId);
    const cancelled = await cancelOrder(req.params.id, order.userId, req.body.reason);
    res.json({ message: "Order cancelled", order: cancelled });
  }),
);

// ── Tracking ──

/** GET /admin/orders/:id/tracking — Get tracking history */
router.get(
  "/:id/tracking",
  [param("id").isUUID().withMessage("Invalid order ID")],
  validate,
  asyncHandler(async (req: Request, res: Response) => {
    const order = await db.query.orders.findFirst({
      where: eq(orders.id, req.params.id),
      columns: { userId: true },
    });
    if (!order) { res.status(404).json({ message: "Order not found" }); return; }
    req.adminScope?.assertCanAccessSeller(order.userId);
    const events = await listVisibleTrackingEvents(req.params.id);
    res.json(events);
  }),
);

// ── NDR Management ──

/** GET /admin/orders/ndr/list — List all NDR orders */
router.get(
  "/ndr/list",
  asyncHandler(async (req: Request, res: Response) => {
    const { page, limit, search, dateFrom, dateTo } = req.query;
    const sort = parseSortParams(req, ["createdAt", "ndrAttemptedAt", "orderAmount"], "ndrAttemptedAt");
    const result = await listNdrOrders({
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
      search: search as string,
      dateFrom: dateFrom as string | undefined,
      dateTo: dateTo as string | undefined,
      sort,
    });
    res.json(result);
  }),
);

/** GET /admin/orders/:id/ndr-events — Get NDR events for an order */
router.get(
  "/:id/ndr-events",
  [param("id").isUUID().withMessage("Invalid order ID")],
  validate,
  asyncHandler(async (req: Request, res: Response) => {
    const order = await db.query.orders.findFirst({
      where: eq(orders.id, req.params.id),
      columns: { userId: true },
    });
    if (!order) { res.status(404).json({ message: "Order not found" }); return; }
    req.adminScope?.assertCanAccessSeller(order.userId);
    const events = await db
      .select()
      .from(ndrEvents)
      .where(eq(ndrEvents.orderId, req.params.id))
      .orderBy(desc(ndrEvents.createdAt));
    res.json(events);
  }),
);

/** POST /admin/orders/:id/ndr — Record NDR event */
router.post(
  "/:id/ndr",
  requireAdminPermission("order.manage_ndr"),
  [
    param("id").isUUID().withMessage("Invalid order ID"),
    body("reason").isString().notEmpty().withMessage("Reason is required"),
  ],
  validate,
  asyncHandler(async (req: Request, res: Response) => {
    const order = await db.query.orders.findFirst({
      where: eq(orders.id, req.params.id),
      columns: { userId: true },
    });
    if (!order) { res.status(404).json({ message: "Order not found" }); return; }
    req.adminScope?.assertCanAccessSeller(order.userId);
    await recordNdr({
      orderId: req.params.id,
      userId: order.userId,
      reason: req.body.reason,
      remarks: req.body.remarks,
      location: req.body.location,
      attemptDate: req.body.attemptDate,
      nextAction: req.body.nextAction,
      source: "admin",
    });
    res.json({ message: "NDR recorded" });
  }),
);

/** POST /admin/orders/:id/ndr-action — Take action on NDR */
router.post(
  "/:id/ndr-action",
  requireAdminPermission("order.manage_ndr"),
  [
    param("id").isUUID().withMessage("Invalid order ID"),
    body("action").isIn(["reattempt", "rto", "reschedule"]).withMessage("Invalid action"),
  ],
  validate,
  asyncHandler(async (req: Request, res: Response) => {
    const order = await db.query.orders.findFirst({
      where: eq(orders.id, req.params.id),
      columns: { userId: true },
    });
    if (!order) { res.status(404).json({ message: "Order not found" }); return; }
    req.adminScope?.assertCanAccessSeller(order.userId);
    await takeNdrAction({
      orderId: req.params.id,
      action: req.body.action,
      remarks: req.body.remarks,
      rescheduledDate: req.body.rescheduledDate,
      updatedPhone: req.body.updatedPhone,
      updatedAddress: req.body.updatedAddress,
    });
    res.json({ message: `NDR action "${req.body.action}" taken` });
  }),
);

// ── RTO Management ──

/** GET /admin/orders/rto/list — List all RTO orders */
router.get(
  "/rto/list",
  asyncHandler(async (req: Request, res: Response) => {
    const { page, limit, search, rtoPhase, dateFrom, dateTo } = req.query;
    const sort = parseSortParams(req, ["createdAt", "updatedAt", "orderAmount"], "updatedAt");
    const result = await listRtoOrders({
      page: page ? Number(page) : undefined,
      limit: limit ? Number(limit) : undefined,
      search: search as string,
      rtoPhase: rtoPhase as any,
      dateFrom: dateFrom as string | undefined,
      dateTo: dateTo as string | undefined,
      sort,
    });
    res.json(result);
  }),
);

/** GET /admin/orders/:id/rto-events — Get RTO events for an order */
router.get(
  "/:id/rto-events",
  [param("id").isUUID().withMessage("Invalid order ID")],
  validate,
  asyncHandler(async (req: Request, res: Response) => {
    const order = await db.query.orders.findFirst({
      where: eq(orders.id, req.params.id),
      columns: { userId: true },
    });
    if (!order) { res.status(404).json({ message: "Order not found" }); return; }
    req.adminScope?.assertCanAccessSeller(order.userId);
    const events = await db
      .select()
      .from(rtoEvents)
      .where(eq(rtoEvents.orderId, req.params.id))
      .orderBy(desc(rtoEvents.createdAt));
    res.json(events);
  }),
);

export default router;
