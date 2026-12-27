import { Router, type Request, type Response } from "express";
import multer from "multer";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "../config/db.js";
import { users } from "../db/schema.js";
import { listVisibleTrackingEvents } from "../services/trackingEvents.js";
import { requireAuth, requireAnyAuth } from "../middleware/auth.js";
import { uploadDocument, downloadDocument } from "../services/storage.js";
import { requireKyc } from "../middleware/requireKyc.js";
import { validate } from "../middleware/validate.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { parseSortParams } from "../utils/parseQuery.js";
import { createOrderValidation, bulkCreateB2COrdersValidation, bulkCreateB2BOrdersValidation, bulkManifestValidation, draftOrderValidation, shipDraftValidation, bulkDraftValidation, draftRatesValidation, shipDraftsValidation } from "../validators/order.validator.js";
import {
  handleCreateOrder,
  handleGetOrders,
  handleGetOrderById,
  handleBulkCreateB2COrders,
  handleBulkCreateB2BOrders,
  handleBulkManifest,
  handleBulkTemplate,
  handleSaveDraft,
  handleUpdateDraft,
  handleShipDraft,
  handleDeleteDraft,
  handleBulkSaveDraft,
  handleDraftRates,
  handleDraftPrioritySelection,
  handleShipDrafts,
  handleBulkDeleteDrafts,
  handleMergeDrafts,
  handleCloneOrderToDraft,
} from "../controllers/order.controller.js";
import { handleGetLabel, handleGetInvoice, handleGenerateManifest, handleBulkLabels } from "../controllers/document.controller.js";
import { param, body } from "express-validator";
import { cancelOrder } from "../services/orderCancellation.js";
import { manifestOrders } from "../services/manifestService.js";
import { listNdrOrders, takeNdrAction } from "../services/ndrService.js";
import { listRtoOrders } from "../services/rtoService.js";
import logger from "../config/logger.js";
import { confirmSellerOrder, undoSellerConfirmation } from "../services/orderConfirmation.js";
import { serializeOrder } from "../utils/orderSerializer.js";
import { acknowledgeLabelDownload } from "../services/labelDownloads.js";

const router = Router();

const invoiceUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => callback(null, ["application/pdf", "image/png", "image/jpeg"].includes(file.mimetype)),
});

router.post("/invoice-upload", requireAnyAuth, invoiceUpload.single("document"), asyncHandler(async (req, res) => {
  if (!req.file) { res.status(400).json({ error: "Upload a PDF, PNG or JPEG invoice (up to 5 MB)" }); return; }
  const bytes = req.file.buffer;
  const validFile = req.file.mimetype === "application/pdf" ? bytes.subarray(0, 5).toString() === "%PDF-"
    : req.file.mimetype === "image/png" ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (!validFile) { res.status(400).json({ error: "The file content does not match PDF, PNG or JPEG" }); return; }
  const sellerId = req.userRole === "user" ? req.userId! : String(req.body.sellerId ?? "");
  if (!/^[a-f0-9-]{36}$/i.test(sellerId)) { res.status(400).json({ error: "Select a valid seller" }); return; }
  if (req.userRole !== "user") {
    const seller = await db.query.users.findFirst({ where: eq(users.id, sellerId), columns: { role: true, isActive: true } });
    if (!seller || seller.role !== "user" || !seller.isActive) { res.status(400).json({ error: "Select an active seller" }); return; }
  }
  const extension = req.file.mimetype === "application/pdf" ? "pdf" : req.file.mimetype === "image/png" ? "png" : "jpg";
  const fileUrl = `order-invoices/${sellerId}/${randomUUID()}.${extension}`;
  await uploadDocument(fileUrl, req.file.buffer, req.file.mimetype);
  res.status(201).json({ fileUrl });
}));

router.get("/invoice-file/:sellerId/:fileId", requireAnyAuth, asyncHandler(async (req, res) => {
  const { sellerId, fileId } = req.params;
  if (!/^[a-f0-9-]{36}$/i.test(sellerId) || !/^[a-f0-9-]{36}\.(pdf|png|jpg)$/i.test(fileId)) {
    res.status(400).json({ error: "Invalid invoice file" }); return;
  }
  if (req.userRole === "user" && req.userId !== sellerId) { res.status(403).json({ error: "Invoice file is not available" }); return; }
  const { buffer, contentType } = await downloadDocument(`order-invoices/${sellerId}/${fileId}`);
  res.setHeader("Content-Type", contentType);
  res.setHeader("Content-Disposition", `attachment; filename="invoice.${fileId.split(".").pop()}"`);
  res.send(buffer);
}));

router.post("/", requireAuth, requireKyc(), createOrderValidation, validate, asyncHandler(handleCreateOrder));
router.get("/", requireAuth, asyncHandler(handleGetOrders));
router.post("/label-downloads/:receiptId/ack", requireAuth,
  [param("receiptId").isUUID().withMessage("Invalid label download receipt")], validate,
  asyncHandler(async (req, res) => {
    res.json({ success: true, ...await acknowledgeLabelDownload(req.params.receiptId, req.userId!, req.actorId) });
  }));
router.post("/:id/confirm", requireAuth,
  [param("id").isUUID().withMessage("Invalid order ID")], validate,
  asyncHandler(async (req, res) => {
    const order = await confirmSellerOrder(req.params.id, req.userId!, req.actorId);
    res.json({ success: true, order: serializeOrder(order) });
  }));

router.post("/:id/unconfirm", requireAuth,
  [param("id").isUUID().withMessage("Invalid order ID")], validate,
  asyncHandler(async (req,res) => {
    const order = await undoSellerConfirmation(req.params.id,req.userId!,req.actorId);
    res.json({success:true,order:serializeOrder(order)});
  }));

// ── Draft orders (save-for-later, ship later) ──
router.post("/draft", requireAuth, requireKyc(), draftOrderValidation, validate, asyncHandler(handleSaveDraft));
router.post("/draft/bulk", requireAuth, requireKyc(), bulkDraftValidation, validate, asyncHandler(handleBulkSaveDraft));
router.patch(
  "/draft/:id",
  requireAuth,
  requireKyc(),
  [param("id").isUUID().withMessage("Invalid draft ID")],
  draftOrderValidation,
  validate,
  asyncHandler(handleUpdateDraft),
);
router.post(
  "/draft/:id/ship",
  requireAuth,
  requireKyc(),
  [param("id").isUUID().withMessage("Invalid draft ID")],
  shipDraftValidation,
  validate,
  asyncHandler(handleShipDraft),
);
/**
 * Bulk book & ship straight out of Drafts: price the selection, then book each
 * one with the courier the seller picked. Both MUST stay above `/draft/:id` and
 * `/:id` — otherwise "draft-rates" is parsed as an id.
 */
/** Delete a selection of drafts (soft). Above `/draft/:id` so it isn't read as an id. */
router.post(
  "/draft/bulk-delete",
  requireAuth,
  [
    body("orderIds").isArray({ min: 1 }).withMessage("orderIds must be a non-empty array"),
    body("orderIds.*").isUUID().withMessage("Invalid order ID"),
  ],
  validate,
  asyncHandler(handleBulkDeleteDrafts),
);

router.post("/draft-rates", requireAuth, draftRatesValidation, validate, asyncHandler(handleDraftRates));
router.post("/draft-priority-selection", requireAuth, draftRatesValidation, validate, asyncHandler(handleDraftPrioritySelection));
router.post("/ship-drafts", requireAuth, requireKyc(), shipDraftsValidation, validate, asyncHandler(handleShipDrafts));
router.post(
  "/merge-drafts",
  requireAuth,
  requireKyc(),
  [
    body("orderIds").isArray({ min: 2, max: 50 }).withMessage("orderIds must be an array of 2-50 draft IDs"),
    body("orderIds.*").isUUID().withMessage("Each orderId must be a valid order ID"),
  ],
  validate,
  asyncHandler(handleMergeDrafts),
);

router.post(
  "/:id/clone-draft",
  requireAuth,
  requireKyc(),
  [param("id").isUUID().withMessage("Invalid order ID")],
  validate,
  asyncHandler(handleCloneOrderToDraft),
);

router.delete(
  "/draft/:id",
  requireAuth,
  [param("id").isUUID().withMessage("Invalid draft ID")],
  validate,
  asyncHandler(handleDeleteDraft),
);

// ── Bulk B2C ──
router.get("/bulk-template", requireAuth, (req, res) => handleBulkTemplate(req, res));
router.post(
  "/bulk-create",
  requireAuth,
  requireKyc(),
  bulkCreateB2COrdersValidation,
  validate,
  asyncHandler(handleBulkCreateB2COrders),
);
router.post(
  "/bulk-create-b2b",
  requireAuth,
  requireKyc(),
  bulkCreateB2BOrdersValidation,
  validate,
  asyncHandler(handleBulkCreateB2BOrders),
);
router.post(
  "/bulk-manifest",
  requireAuth,
  bulkManifestValidation,
  validate,
  asyncHandler(handleBulkManifest),
);

// Document endpoints
/** POST /orders/manifest — download the brand-wise manifest PDF for a selection */
router.post(
  "/manifest",
  requireAuth,
  [
    body("orderIds").isArray({ min: 1 }).withMessage("orderIds must be a non-empty array"),
    body("orderIds.*").isUUID().withMessage("Invalid order ID"),
  ],
  validate,
  asyncHandler(handleGenerateManifest),
);
/** POST /orders/labels — download every selected order's label as one PDF */
router.post(
  "/labels",
  requireAuth,
  [
    body("orderIds").isArray({ min: 1 }).withMessage("orderIds must be a non-empty array"),
    body("orderIds.*").isUUID().withMessage("Invalid order ID"),
  ],
  validate,
  asyncHandler(handleBulkLabels),
);
router.get("/:id/label", requireAuth, [param("id").isUUID().withMessage("Invalid order ID")], validate, asyncHandler(handleGetLabel));
router.get("/:id/invoice", requireAuth, [param("id").isUUID().withMessage("Invalid order ID")], validate, asyncHandler(handleGetInvoice));

// ── Order Lifecycle ──

/** POST /orders/manifest-orders — Manifest selected orders (generate docs + request pickup) */
router.post(
  "/manifest-orders",
  requireAuth,
  [
    body("orderIds").isArray({ min: 1, max: 500 }).withMessage("orderIds must be a non-empty array"),
    body("orderIds.*").isUUID().withMessage("Invalid order ID"),
  ],
  validate,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.userId!;
    const { orderIds } = req.body;
    const result = await manifestOrders(orderIds, userId);
    res.json(result);
  }),
);

/**
 * POST /orders/bulk-cancel — Cancel a selection of orders.
 *
 * Each order goes through the same `cancelOrder` service a single cancel uses,
 * so the once-only refund guard and the "cancelled is terminal" rule hold
 * exactly as they do for one order. Runs sequentially and never aborts the
 * batch: one order that can't be cancelled (wrong status, courier refusal) is
 * reported in `results` while the rest still go through.
 *
 * MUST stay above `/:id/cancel` — otherwise "bulk-cancel" is parsed as an id.
 */
router.post(
  "/bulk-cancel",
  requireAuth,
  [
    body("orderIds").isArray({ min: 1, max: 500 }).withMessage("orderIds must be a non-empty array"),
    body("orderIds.*").isUUID().withMessage("Invalid order ID"),
  ],
  validate,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.userId!;
    const { orderIds, reason } = req.body as { orderIds: string[]; reason?: string };

    const results: Array<{ id: string; success: boolean; orderId?: string; error?: string }> = [];
    for (const id of orderIds) {
      try {
        const order = await cancelOrder(id, userId, reason);
        results.push({ id, success: true, orderId: order.orderId });
      } catch (err) {
        results.push({ id, success: false, error: (err as Error).message });
      }
    }

    const successCount = results.filter((r) => r.success).length;
    logger.info(
      `[Orders] Bulk cancel — userId=${userId}, ${successCount}/${orderIds.length} cancelled`,
    );
    res.json({
      total: orderIds.length,
      successCount,
      failedCount: orderIds.length - successCount,
      results,
    });
  }),
);

/** POST /orders/:id/cancel — Cancel an order */
router.post(
  "/:id/cancel",
  requireAuth,
  [param("id").isUUID().withMessage("Invalid order ID")],
  validate,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.userId!;
    const { reason } = req.body;
    const order = await cancelOrder(req.params.id, userId, reason);
    res.json({ message: "Order cancelled", order });
  }),
);

/** GET /orders/:id/tracking — Get tracking history for an order */
router.get(
  "/:id/tracking",
  requireAuth,
  [param("id").isUUID().withMessage("Invalid order ID")],
  validate,
  asyncHandler(async (req: Request, res: Response) => {
    const events = await listVisibleTrackingEvents(req.params.id, req.userId!);
    res.json(events);
  }),
);

// ── NDR (customer-facing) ──

/** GET /orders/ndr/list — List NDR orders for the logged-in user */
router.get(
  "/ndr/list",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.userId!;
    logger.info(`listNdrOrders — userId: ${userId}`);
    const { page, limit, search, dateFrom, dateTo } = req.query;
    const sort = parseSortParams(req, ["createdAt", "ndrAttemptedAt", "orderAmount"], "ndrAttemptedAt");
    const result = await listNdrOrders({
      userId,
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

/** POST /orders/:id/ndr-action — Take action on NDR (customer) */
router.post(
  "/:id/ndr-action",
  requireAuth,
  [
    param("id").isUUID().withMessage("Invalid order ID"),
    body("action").isIn(["reattempt", "rto", "reschedule"]).withMessage("Invalid action"),
  ],
  validate,
  asyncHandler(async (req: Request, res: Response) => {
    await takeNdrAction({
      orderId: req.params.id,
      userId: req.userId!,
      action: req.body.action,
      remarks: req.body.remarks,
      rescheduledDate: req.body.rescheduledDate,
      updatedPhone: req.body.updatedPhone,
      updatedAddress: req.body.updatedAddress,
    });
    res.json({ message: `NDR action "${req.body.action}" taken` });
  }),
);

// ── RTO (customer-facing) ──

/** GET /orders/rto/list — List RTO orders for the logged-in user */
router.get(
  "/rto/list",
  requireAuth,
  asyncHandler(async (req: Request, res: Response) => {
    const userId = req.userId!;
    const { page, limit, search, rtoPhase, dateFrom, dateTo } = req.query;
    const sort = parseSortParams(req, ["createdAt", "updatedAt", "orderAmount"], "updatedAt");
    const result = await listRtoOrders({
      userId,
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

router.get("/:id", requireAuth, [param("id").isUUID().withMessage("Invalid order ID")], validate, asyncHandler(handleGetOrderById));

export default router;
