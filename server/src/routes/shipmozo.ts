import { Router } from "express";
import { eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, pickupAddresses, users } from "../db/schema.js";
import { requireAuth, requireSuperadminAuth } from "../middleware/auth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { AppError } from "../utils/AppError.js";
import {
  shipmozoAccount,
  shipmozoConfig,
  saveShipmozoConfig,
  importShipmozoCouriers,
  shipmozoWarehouse,
} from "../services/shipmozoAccount.js";
import {
  shipmozoArray,
  ShipmozoClient,
  shipmozoPdf,
} from "../services/shipmozo.js";
import { requireLiveCourierBooking } from "../services/liveBookingGate.js";
import { uploadDocument, downloadDocument } from "../services/storage.js";
import { randomUUID } from "node:crypto";
import {
  quoteShipmozoReturn,
  bookShipmozoReturn,
} from "../services/shipmozoReturns.js";

export const shipmozoAdminRouter = Router();
shipmozoAdminRouter.use(requireSuperadminAuth, (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
shipmozoAdminRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    const c = await shipmozoConfig();
    res.json({
      enabled: c?.enabled || false,
      configured: !!c?.publicKey && !!c?.privateKey,
      accountId: c?.accountId,
    });
  }),
);
shipmozoAdminRouter.put(
  "/",
  asyncHandler(async (req, res) => {
    await saveShipmozoConfig(req.body);
    res.json({ saved: true });
  }),
);
shipmozoAdminRouter.post(
  "/check",
  asyncHandler(async (_req, res) => {
    const { client } = await shipmozoAccount();
    await client.call("info");
    const rows = await client.call("warehouses");
    res.json({ authenticated: true, warehouses: shipmozoArray(rows).length });
  }),
);
shipmozoAdminRouter.post(
  "/load-couriers",
  asyncHandler(async (req, res) => {
    const { client, account } = await shipmozoAccount();
    const input = req.body;
    const type = input.packageType === "B2B" ? "B2B" : "SPS";
    if (
      !/^\d{6}$/.test(String(input.origin)) ||
      !/^\d{6}$/.test(String(input.destination))
    )
      throw new AppError(400, "Enter valid pickup and delivery PIN codes");
    const weight = Number(input.weight);
    if (
      !Number.isFinite(weight) ||
      weight <= 0 ||
      weight > (type === "B2B" ? 3000000 : 70000)
    )
      throw new AppError(
        400,
        "Enter valid grams for the selected package type",
      );
    const rates = shipmozoArray(
      await client.call("rates", {
        pickup_pincode: input.origin,
        delivery_pincode: input.destination,
        payment_type: "PREPAID",
        shipment_type: "FORWARD",
        order_amount: 1000,
        type_of_package: type,
        rov_type: "ROV_OWNER",
        weight,
        dimensions: [{ no_of_box: 1, length: 22, width: 10, height: 10 }],
      }),
    );
    const loaded = await importShipmozoCouriers(
      rates,
      type === "B2B" ? "b2b" : "b2c",
      account.accountId,
    );
    res.json({
      loaded,
      services: rates.map((r) => ({ id: r.id, name: r.name })),
      pricingRequired: true,
    });
  }),
);
shipmozoAdminRouter.get(
  "/warehouses",
  asyncHandler(async (_req, res) => {
    res.json({
      warehouses: await (await shipmozoAccount()).client.call("warehouses"),
    });
  }),
);
shipmozoAdminRouter.get(
  "/ndr",
  asyncHandler(async (req, res) => {
    const page = Number(req.query.page || 1);
    if (!Number.isInteger(page) || page < 1 || page > 10000)
      throw new AppError(400, "Invalid page");
    res.json({
      ndr: await (
        await shipmozoAccount()
      ).client.call("ndr", { page, per_page: 100 }),
    });
  }),
);

export const shipmozoSellerRouter = Router();
shipmozoSellerRouter.use(requireAuth, (req, res, next) => {
  if (res.locals.isDemo)
    return next(
      new AppError(403, "Live courier APIs are unavailable in demo mode"),
    );
  void (async () => {
    const actor = await db.query.users.findFirst({
      where: eq(users.id, req.actorId!),
    });
    if (!actor?.isActive) throw new AppError(403, "Account is inactive");
    if (
      actor.parentUserId &&
      !actor.permissions?.includes(
        req.method === "GET" ? "orders.view" : "orders.create",
      )
    )
      throw new AppError(403, "Insufficient order permissions");
    res.setHeader("Cache-Control", "no-store");
  })()
    .then(() => next())
    .catch(next);
});
shipmozoSellerRouter.get(
  "/return-reasons",
  asyncHandler(async (_req, res) => {
    res.json({
      reasons: shipmozoArray(
        await (await shipmozoAccount()).client.call("reasons"),
      ),
    });
  }),
);
shipmozoSellerRouter.post(
  "/orders/:id/return-quote",
  asyncHandler(async (req, res) => {
    res.json(await quoteShipmozoReturn(req.userId!, req.params.id, req.body));
  }),
);
shipmozoSellerRouter.post(
  "/orders/:id/return",
  asyncHandler(async (req, res) => {
    requireLiveCourierBooking();
    const result = await bookShipmozoReturn(
      req.userId!,
      req.params.id,
      req.body,
    );
    res.status(201).json({ orderId: result.id, awb: result.awb });
  }),
);
shipmozoSellerRouter.get(
  "/countries",
  asyncHandler(async (_req, res) => {
    res.json({
      countries: shipmozoArray(
        await (await shipmozoAccount()).client.call("countries"),
      ),
    });
  }),
);
shipmozoSellerRouter.get(
  "/states/:country",
  asyncHandler(async (req, res) => {
    if (!/^\d{1,8}$/.test(req.params.country))
      throw new AppError(400, "Invalid country");
    res.json({
      states: shipmozoArray(
        await (
          await shipmozoAccount()
        ).client.call("states", { country_id: req.params.country }),
      ),
    });
  }),
);
shipmozoSellerRouter.post(
  "/serviceability",
  asyncHandler(async (req, res) => {
    if (
      !/^\d{6}$/.test(String(req.body.origin)) ||
      !/^\d{6}$/.test(String(req.body.destination))
    )
      throw new AppError(400, "Enter valid PIN codes");
    res.json({
      serviceability: await (
        await shipmozoAccount()
      ).client.call("serviceability", {
        pickup_pincode: req.body.origin,
        delivery_pincode: req.body.destination,
      }),
    });
  }),
);
async function owned(user: string, id: string) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw new AppError(400, "Invalid order");
  const row = await db.query.orders.findFirst({ where: eq(orders.id, id) });
  if (!row || row.userId !== user || row.serviceProvider !== "shipmozo")
    throw new AppError(404, "Shipment not found");
  const meta = row.metadata as any;
  const { client, account } = await shipmozoAccount();
  if (meta?.serviceProviderId !== account.accountId || !meta?.providerOrderId)
    throw new AppError(409, "Shipment account/reference needs reconciliation");
  return { row, meta, client };
}
shipmozoSellerRouter.get(
  "/orders/:id/detail",
  asyncHandler(async (req, res) => {
    const { meta, client } = await owned(req.userId!, req.params.id);
    res.json({
      detail: await client.call("detail", {}, String(meta.providerOrderId)),
    });
  }),
);
shipmozoSellerRouter.post(
  "/orders/:id/warehouse",
  asyncHandler(async (req, res) => {
    requireLiveCourierBooking();
    const { row, meta, client } = await owned(req.userId!, req.params.id);
    if (row.awb)
      throw new AppError(409, "Assigned shipments cannot change warehouse");
    if (!/^[a-f0-9-]{36}$/i.test(req.body.pickupAddressId || ""))
      throw new AppError(400, "Select a valid pickup address");
    const pickup = await db.query.pickupAddresses.findFirst({
      where: eq(
        pickupAddresses.id,
        req.body.pickupAddressId || "00000000-0000-0000-0000-000000000000",
      ),
    });
    if (!pickup?.isActive || pickup.userId !== req.userId)
      throw new AppError(404, "Pickup address not found");
    const id = await shipmozoWarehouse(
      client,
      String(meta.serviceProviderId),
      pickup,
    );
    await client.call("updateWarehouse", {
      order_id: meta.providerOrderId,
      warehouse_id: id,
    });
    await db
      .update(orders)
      .set({ pickupAddressId: pickup.id, updatedAt: new Date() })
      .where(eq(orders.id, row.id));
    res.json({ updated: true });
  }),
);
shipmozoSellerRouter.get(
  "/orders/:id/manifest",
  asyncHandler(async (req, res) => {
    const { row, client } = await owned(req.userId!, req.params.id);
    if (!row.awb) throw new AppError(409, "Book the shipment first");
    const files = shipmozoArray(
      await client.call("manifests", { awb_numbers: row.awb }),
    );
    res.json({
      available: files.length > 0,
      files: files.map((_: any, index: number) => ({ index })),
    });
  }),
);
shipmozoSellerRouter.post(
  "/orders/:id/manifest",
  asyncHandler(async (req, res) => {
    const { row, client } = await owned(req.userId!, req.params.id);
    if (!row.awb) throw new AppError(409, "Book the shipment first");
    const existing = (row.metadata as any)?.shipmozoManifestKey;
    if (
      typeof existing === "string" &&
      existing.startsWith(`documents/${req.userId}/manifest/`)
    ) {
      const result = await downloadDocument(existing);
      res.type("pdf").send(result.buffer);
      return;
    }
    const groups = shipmozoArray(
      await client.call("generateManifest", { awb_numbers: row.awb }),
    );
    const group = groups.find(
      (g) =>
        Array.isArray(g.awb_numbers) &&
        g.awb_numbers.map(String).includes(row.awb!),
    );
    if (!group?.file)
      throw new AppError(
        502,
        "Carrier manifest did not confirm this AWB; no manifest was saved",
      );
    const buffer = await shipmozoPdf(group.file),
      key = `documents/${req.userId}/manifest/shipmozo-${row.id}-${randomUUID()}.pdf`;
    await uploadDocument(key, buffer, "application/pdf");
    await db
      .update(orders)
      .set({
        metadata: sql`coalesce(${orders.metadata},'{}'::jsonb)||${JSON.stringify({ shipmozoManifestKey: key })}::jsonb`,
        updatedAt: new Date(),
      })
      .where(eq(orders.id, row.id));
    res.type("pdf").send(buffer);
  }),
);
