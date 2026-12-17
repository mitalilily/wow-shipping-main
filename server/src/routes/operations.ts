import { Router, type Request, type Response, type RequestHandler } from "express";
import multer from "multer";
import rateLimit from "express-rate-limit";
import { and, eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, pickupAddresses } from "../db/schema.js";
import { requireAdminAuth, requireAuth } from "../middleware/auth.js";
import { attachAdminScope } from "../middleware/adminScope.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { AppError } from "../utils/AppError.js";
import { createAddress, updateAddress } from "../services/pickupAddress.js";
import { manifestOrders } from "../services/manifestService.js";
import { requireLiveCourierBooking } from "../services/liveBookingGate.js";
import * as ops from "../services/operations.js";
import * as v from "../services/operationsValidation.js";
import { recordAudit } from '../utils/auditLog.js';
import {formatIstDate}from '../utils/istDate.js';
import { RECHARGE_RECEIPT_LIMIT } from "../services/rechargeReceipt.js";

export const adminOperationsRouter = Router();
export const sellerOperationsRouter = Router();
export const publicEnquiryRouter = Router();
const admin = adminOperationsRouter;
admin.use(requireAdminAuth, attachAdminScope);
const scope = (req: Request): ops.OperationsScope => ({
  actorId: req.actorId ?? req.userId!,
  sellerIds: req.adminScope!.scopeIds(),
});
const receiptUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: RECHARGE_RECEIPT_LIMIT, files: 1, fields: 5, fieldSize: 4096 },
}).single("receipt");
const uploadReceipt: RequestHandler = (req, res, next) => {
  receiptUpload(req, res, (error) => next(error
    ? new AppError(400, "Upload one JPG, PNG or PDF receipt up to 5 MB")
    : undefined));
};
const limitReceiptUpload = rateLimit({
  windowMs: 60000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false,
  keyGenerator: (req) => req.actorId ?? req.userId!,
});
async function sendReceipt(res: Response, actor: ops.OperationsScope, id: string) {
  const proof = await ops.rechargeReceipt(actor, id);
  const extension = proof.mime === "application/pdf" ? "pdf" : proof.mime === "image/png" ? "png" : "jpg";
  res.set({
    "Content-Type": proof.mime,
    "Content-Disposition": `attachment; filename="payment-receipt.${extension}"`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  }).send(proof.bytes);
}
function permission(
  req: Request,
  resource: ops.OperationsResource,
  write = false,
) {
  const s = req.adminScope!;
  if (resource === "enquiries" && !s.isSuperadmin)
    throw new AppError(403, "Contact enquiries require superadmin access");
  if (resource === "recharges")
    s.requirePermission(write ? "wallet.adjust" : "wallet.view");
  if (write && ["recipients", "warehouses"].includes(resource))
    s.requirePermission("seller.update_profile");
  if (write && resource === "pickups")
    s.requirePermission("order.update_status");
}
admin.get(
  "/pickups/options",
  asyncHandler(async (req, res) => {
    const s = scope(req),
      userId = v.uuid(req.query.userId);
    await ops.assertSeller(s, userId);
    const warehouses = await db
      .select()
      .from(pickupAddresses)
      .where(
        and(
          eq(pickupAddresses.userId, userId),
          eq(pickupAddresses.isActive, true),
        ),
      );
    const search = `%${String(req.query.search ?? "").slice(0, 100)}%`;
    const candidates = await db.execute(
      sql`SELECT o.id,o.order_id,o.awb,o.pickup_address_id,o.courier_id,c.name AS courier_name FROM orders o JOIN couriers c ON c.id=o.courier_id WHERE o.user_id=${userId} AND o.deleted_at IS NULL AND o.awb IS NOT NULL AND o.status IN ('created','processing','booked','pickup_initiated') AND (o.order_id ILIKE ${search} OR o.awb ILIKE ${search}) ORDER BY o.created_at DESC LIMIT 200`,
    );
    res.json({ warehouses, orders: candidates.rows });
  }),
);
admin.get(
  "/:resource",
  asyncHandler(async (req, res) => {
    const resource = ops.resourceName(req.params.resource);
    permission(req, resource);
    res.json(await ops.listOperations(resource, scope(req), req.query));
  }),
);
admin.get('/:resource/:id', asyncHandler(async (req, res) => {
  const resource = ops.resourceName(req.params.resource);
  permission(req, resource);
  const data = await ops.listOperations(resource, scope(req), { id: v.uuid(req.params.id) });
  if (!data.rows[0]) throw new AppError(404, 'Record not found');
  res.json({ row: data.rows[0] });
}));
admin.delete('/recipients/:id', asyncHandler(async (req, res) => {
  permission(req, 'recipients', true);
  const id = v.uuid(req.params.id);
  const row = (await db.execute(sql`UPDATE wowshipping_recipients r SET deleted_at=now(),is_active=false,updated_at=now() WHERE r.id=${id} AND r.deleted_at IS NULL AND ${ops.sellerScope(scope(req).sellerIds)} RETURNING r.id,r.user_id`)).rows[0];
  if (!row) throw new AppError(404, 'Recipient not found');
  recordAudit(req,{action:'operations.recipients.delete',targetType:'User',targetId:String(row.user_id),sellerId:String(row.user_id),metadata:{recordId:id}});
  res.json({ success: true });
}));
admin.get("/recharges/:id/receipt", asyncHandler(async (req, res) => {
  permission(req, "recharges");
  await sendReceipt(res, scope(req), req.params.id);
}));
admin.post("/recharges", (req, _res, next) => {
  permission(req, "recharges", true);
  next();
}, limitReceiptUpload, uploadReceipt, asyncHandler(async (req, res) => {
  const userId = v.uuid(req.body?.userId);
  const row = await ops.submitRecharge(scope(req), userId, req.body, req.file);
  recordAudit(req, { action: "operations.recharges.create", targetType: "User", targetId: userId, sellerId: userId, metadata: { recordId: row.id } });
  res.status(201).json({ row });
}));
admin.post(
  "/:resource",
  asyncHandler(async (req, res) => {
    const resource = ops.resourceName(req.params.resource);
    permission(req, resource, true);
    const userId = v.uuid(req.body.userId);
    const s = scope(req);
    let row: unknown;
    if (resource === "recipients")
      row = await ops.saveRecipient(s, userId, req.body);
    else if (resource === "pickups")
      row = await ops.createPickup(s, userId, req.body);
    else if (resource === "warehouses") {
      await ops.assertSeller(s, userId);
      const { isActive, companyName, ...data } = v.warehouseInput(req.body);
      const created = await createAddress(userId, data);
      await db.execute(sql`INSERT INTO wowshipping_warehouse_profiles(warehouse_id,company_name) VALUES(${created.id},${companyName}) ON CONFLICT(warehouse_id) DO UPDATE SET company_name=excluded.company_name,updated_at=now()`);
      if (!isActive)
        await db
          .update(pickupAddresses)
          .set({ isActive: false })
          .where(eq(pickupAddresses.id, created.id));
      row = { ...created, isActive, companyName };
    } else
      throw new AppError(
        405,
        "Enquiries are submitted through the contact form",
      );
    const saved=row as Record<string,any>;
    recordAudit(req,{action:`operations.${resource}.create`,targetType:'User',targetId:userId,sellerId:userId,metadata:{resource,recordId:saved?.id}});
    res.status(201).json({ row });
  }),
);
admin.put(
  "/:resource/:id",
  asyncHandler(async (req, res) => {
    const resource = ops.resourceName(req.params.resource);
    permission(req, resource, true);
    const id = v.uuid(req.params.id),
      s = scope(req);
    let row: unknown;
    if (resource === "recipients")
      row = await ops.saveRecipient(s, v.uuid(req.body.userId), req.body, id);
    else if (resource === "enquiries")
      row = await ops.reviewEnquiry(s, id, req.body);
    else if (resource === "recharges")
      row = await ops.reviewRecharge(s, id, req.body);
    else if (resource === "pickups")
      row = await ops.updatePickup(s, id, req.body);
    else {
      const existing = await db.query.pickupAddresses.findFirst({
        where: eq(pickupAddresses.id, id),
      });
      if (!existing) throw new AppError(404, "Warehouse not found");
      await ops.assertSeller(s, existing.userId);
      if (req.body.userId !== existing.userId)
        throw new AppError(400, "A warehouse cannot change seller");
      const { isActive, companyName, ...data } = v.warehouseInput(req.body);
      // Restore before calling the established address updater, which only edits active rows.
      if (!existing.isActive && !isActive) {
        const [saved] = await db
          .update(pickupAddresses)
          .set({ ...data, isSameAsRto: existing.isSameAsRto, updatedAt: new Date() })
          .where(
            and(
              eq(pickupAddresses.id, id),
              eq(pickupAddresses.userId, existing.userId),
            ),
          )
          .returning();
        row = saved;
      } else {
        if (!existing.isActive)
          await db
            .update(pickupAddresses)
            .set({ isActive: true })
            .where(eq(pickupAddresses.id, id));
        row = await updateAddress(existing.userId, id, {
          ...data,
          isSameAsRto: existing.isSameAsRto,
        });
        if (!isActive)
          await db
            .update(pickupAddresses)
            .set({ isActive: false })
            .where(eq(pickupAddresses.id, id));
      }
      await db.execute(sql`INSERT INTO wowshipping_warehouse_profiles(warehouse_id,company_name) VALUES(${id},${companyName}) ON CONFLICT(warehouse_id) DO UPDATE SET company_name=excluded.company_name,updated_at=now()`);
    }
    const saved=row as Record<string,any>;
    recordAudit(req,{action:`operations.${resource}.update`,targetType:'User',targetId:String(saved?.user_id??saved?.userId??id),sellerId:saved?.user_id??saved?.userId??null,metadata:{resource,recordId:id,status:req.body.status}});
    res.json({ row });
  }),
);
admin.get(
  "/pickups/:id/orders",
  asyncHandler(async (req, res) => {
    const s = scope(req);
    permission(req, "pickups");
    v.uuid(req.params.id);
    const row = (
      await db.execute(
        sql`SELECT * FROM wowshipping_pickup_requests r WHERE r.id=${req.params.id} AND ${ops.sellerScope(s.sellerIds)}`,
      )
    ).rows[0];
    if (!row) throw new AppError(404, "Pickup not found");
    res.json({ row });
  }),
);
admin.post(
  "/pickups/:id/dispatch",
  asyncHandler(async (req, res) => {
    permission(req, "pickups", true);
    v.uuid(req.params.id);
    requireLiveCourierBooking();
    const s = scope(req);
    const row = await db.transaction(async (tx) => {
      const found = (
        await tx.execute(
          sql`SELECT * FROM wowshipping_pickup_requests r WHERE r.id=${req.params.id} AND ${ops.sellerScope(s.sellerIds)} FOR UPDATE`,
        )
      ).rows[0];
      if (!found) throw new AppError(404, "Pickup not found");
      const date=found.pickup_date instanceof Date?formatIstDate(found.pickup_date):String(found.pickup_date).slice(0,10);
      if(date<formatIstDate(new Date()))throw new AppError(409,'This pickup date has passed. Close the request and create a new one.');
      if (found.status !== "open")
        throw new AppError(
          409,
          "This pickup has already been submitted. Review its result before scheduling again.",
        );
      await tx.execute(
        sql`UPDATE wowshipping_pickup_requests SET status='processing',updated_at=now() WHERE id=${req.params.id}`,
      );
      return found;
    });
    try {
      const result = await manifestOrders(
        row.order_ids as string[],
        String(row.user_id),
        {
          pickupDate: row.pickup_date instanceof Date?formatIstDate(row.pickup_date):String(row.pickup_date).slice(0,10),
          pickupTime: String(row.pickup_time),
        },
      );
      const status = result.errors.length ? "partial" : "requested";
      await db.execute(
        sql`UPDATE wowshipping_pickup_requests SET status=${status},result=${JSON.stringify(result)}::jsonb,updated_at=now() WHERE id=${req.params.id}`,
      );
      res.json({ status, result });
    } catch (error) {
      // A timeout may have reached the carrier. Leave the request in review state;
      // never retry it automatically and risk a second carrier request.
      await db.execute(
        sql`UPDATE wowshipping_pickup_requests SET status='partial',result=${JSON.stringify({ error: (error as Error).message, requiresReview: true })}::jsonb,updated_at=now() WHERE id=${req.params.id}`,
      );
      throw error;
    }
  }),
);

sellerOperationsRouter.use(requireAuth);
const sellerScope = (req: Request): ops.OperationsScope => ({
  actorId: req.actorId ?? req.userId!,
  sellerIds: [req.userId!],
});
sellerOperationsRouter.get("/recharges/:id/receipt", asyncHandler(async (req, res) => {
  await sendReceipt(res, sellerScope(req), req.params.id);
}));
sellerOperationsRouter.post("/recharges", limitReceiptUpload, uploadReceipt, asyncHandler(async (req, res) => {
  const row = await ops.submitRecharge(sellerScope(req), req.userId!, req.body, req.file);
  res.status(201).json({ row });
}));
sellerOperationsRouter.post("/recharges/:id/cancel", asyncHandler(async (req, res) => {
  res.json({ row: await ops.cancelRecharge(sellerScope(req), req.params.id) });
}));
sellerOperationsRouter.get(
  "/:resource",
  asyncHandler(async (req, res) => {
    const resource = ops.resourceName(req.params.resource);
    if (!["recipients", "pickups", "recharges"].includes(resource))
      throw new AppError(404, "Page not found");
    res.json(
      await ops.listOperations(resource, sellerScope(req), {
        ...req.query,
        userId: req.userId,
      }),
    );
  }),
);
sellerOperationsRouter.post(
  "/:resource",
  asyncHandler(async (req, res) => {
    const s = sellerScope(req),
      resource = ops.resourceName(req.params.resource);
    const row =
      resource === "recipients"
        ? await ops.saveRecipient(s, req.userId!, req.body)
        : resource === "pickups"
            ? await ops.createPickup(s, req.userId!, req.body)
            : null;
    if (!row) throw new AppError(404, "Page not found");
    res.status(201).json({ row });
  }),
);
sellerOperationsRouter.put(
  "/recipients/:id",
  asyncHandler(async (req, res) => {
    res.json({
      row: await ops.saveRecipient(
        sellerScope(req),
        req.userId!,
        req.body,
        req.params.id,
      ),
    });
  }),
);

publicEnquiryRouter.post(
  "/",
  rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-7",
    legacyHeaders: false,
  }),
  asyncHandler(async (req, res) => {
    if (req.body?.website) throw new AppError(400, "Unable to submit this form");
    const row = await ops.submitEnquiry(req.body);
    res.status(201).json({ success: true, ...row });
  }),
);
