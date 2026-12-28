import { observeBookingResponses } from "../services/internationalCourierResponses.js";
import {purchaseAccount,purchaseOffers} from "../services/purchaseRates.js";
import { randomUUID } from "node:crypto";
import {
  assertAcceptedPrice,
  reserveInternationalCharge,
  confirmInternationalCharge,
} from "../services/internationalPricing.js";
import {
  manualInternationalQuote,
  manualQuoteFingerprint,
} from "../services/internationalManualRates.js";
import { requireClearanceReview } from "../services/internationalReadiness.js";
import { requireLiveCourierBooking } from "../services/liveBookingGate.js";
import { cachedInternationalPdf } from "../services/internationalDocumentStorage.js";
import type { Request, Response, NextFunction } from "express";
import { Router } from "express";
import { eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { pickupAddresses, platformSettings, users } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { AppError } from "../utils/AppError.js";
import { m5cAccount } from "../services/m5cAccounts.js";
import { m5cPdf } from "../services/m5c.js";
import { m5cWhiteLabel } from "../services/m5cWhiteLabel.js";
import {
  rows,
  openInternational,
  sealInternational,
  assignedInternationalCarriers,
  internationalAudit,
} from "../services/international.js";
import {
  validateInternationalFile,
  validateInternationalOrder,
} from "../services/internationalValidation.js";
function providerKyc(kyc: any) {
  if (kyc.pan) return { KYCType: "PAN Number", KYCNo: kyc.pan };
  if (kyc.aadhaar) return { KYCType: "Aadhaar Number", KYCNo: kyc.aadhaar };
  const type = (
    {
      "PAN Card": "PAN Number",
      Aadhaar: "Aadhaar Number",
      Passport: "Passport Number",
      "Voter ID": "Voter Id",
      "GST Certificate": "GSTIN (Normal)",
    } as Record<string, string>
  )[kyc.documentType];
  if (!type || !kyc.documentNumber)
    throw new AppError(
      400,
      "Add a valid PAN, Aadhaar, passport, voter ID or GSTIN in international KYC",
    );
  return { KYCType: type, KYCNo: kyc.documentNumber };
}
export const m5cSellerRouter = Router();
m5cSellerRouter.use(
  requireAuth,
  (req: Request, res: Response, next: NextFunction) => {
    void (async () => {
      const actor = await db.query.users.findFirst({
        where: eq(users.id, req.actorId!),
      });
      if (res.locals.isDemo)
        throw new AppError(
          403,
          "courier live actions are unavailable in demo accounts",
        );
      if (!actor?.isActive) throw new AppError(403, "Account inactive");
      if (actor.parentUserId) {
        const owner = await db.query.users.findFirst({
          where: eq(users.id, req.userId!),
        });
        if (!owner?.isActive || actor.parentUserId !== req.userId)
          throw new AppError(403, "Account inactive");
      }
      if (
        actor.parentUserId &&
        !actor.permissions?.includes(
          req.method === "GET" ? "orders.view" : "orders.create",
        )
      )
        throw new AppError(403, "Insufficient order permissions");
      if (!(await assignedInternationalCarriers(req.userId!)).includes("m5c"))
        throw new AppError(403, "courier is not assigned to your account");
      res.setHeader("Cache-Control", "no-store");
    })()
      .then(() => next())
      .catch(next);
  },
);
async function orderFor(user: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError(400, "Invalid order");
  const [order] = await rows(
    sql`SELECT * FROM wowshipping_international_orders WHERE id=${id}::uuid AND user_id=${user}::uuid`,
  );
  if (!order || order.carrier !== "m5c")
    throw new AppError(404, "courier order not found");
  return order;
}
async function profile(user: string) {
  const [row] = await rows(
    sql`SELECT encrypted_data,status FROM wowshipping_international_profiles WHERE user_id=${user}::uuid AND section='kyc'`,
  );
  if (!row || row.status !== "approved")
    throw new AppError(409, "Approved international KYC is required");
  return JSON.parse(openInternational(row.encrypted_data, `${user}:kyc`));
}
export async function m5cBookingFor(user: string, id: string) {
  await orderFor(user, id);
  const key = `m5c.booking.${id}`;
  const row = await db.query.platformSettings.findFirst({
    where: eq(platformSettings.key, key),
  });
  if (!row || (row.value as any).state !== "booked")
    throw new AppError(409, "No confirmed courier booking");
  return JSON.parse(openInternational((row.value as any).encrypted, key));
}
export async function m5cOrderLabel(user: string, id: string) {
  const booking = await m5cBookingFor(user, id);
  return cachedInternationalPdf(
    user,
    id,
    "m5c-white-label-v1",
    JSON.stringify(booking.result),
    async () => m5cWhiteLabel(m5cPdf(booking.result.shipmentDetails[0].PDF)),
  );
}
m5cSellerRouter.get(
  "/services",
  asyncHandler(async (req, res) => {
    let packages: any;
    try {
      packages = JSON.parse(String(req.query.packages || "[]"));
    } catch {
      throw new AppError(400, "Enter valid packages");
    }
    const data = {
      country: String(req.query.country || ""),
      shipmentType: String(req.query.shipmentType || ""),
      packages: Array.isArray(packages)
        ? packages.map((p: any) => ({
            weight: Number(p?.weight),
            length: Number(p?.length),
            breadth: Number(p?.breadth),
            height: Number(p?.height),
          }))
        : [],
    };
    const {quotes}=await purchaseOffers(req.userId!,{...data,postalCode:req.query.postalCode,city:req.query.city,orderValue:Number(req.query.orderValue)});
    res.json({services:quotes.map(q=>({...q,code:q.serviceCode}))});

  }),
);
m5cSellerRouter.post(
  "/orders/:id/quote",
  asyncHandler(async (req, res) => {
    const order = await orderFor(req.userId!, req.params.id);
    if (!["draft", "ready"].includes(order.status))
      throw new AppError(409, "Shipment was already submitted");
    const data = validateInternationalOrder(
      JSON.parse(
        openInternational(
          order.encrypted_data,
          `${req.userId}:order:${order.id}`,
        ),
      ),
      true,
    );
    if (
      JSON.stringify(
        validateInternationalOrder(req.body.expectedData, true),
      ) !== JSON.stringify(data)
    )
      throw new AppError(409, "Save the current shipment before quoting");
    const pickup = await db.query.pickupAddresses.findFirst({
      where: eq(pickupAddresses.id, data.pickupAddressId),
    });
    if (!pickup?.isActive || pickup.userId !== req.userId)
      throw new AppError(400, "Select an active pickup address");
    const { account } = await m5cAccount(await purchaseAccount(data));
    const calculated = await manualInternationalQuote(
      req.userId!,
      data,
      account.accountCode,
    );
    const quote = {
      id: randomUUID(),
      expiresAt: Date.now() + 15 * 60 * 1000,
      fingerprint: manualQuoteFingerprint(data, pickup, account),
      ...calculated,
    };
    const key = `m5c.quote.${order.id}`;
    await db
      .insert(platformSettings)
      .values({
        key,
        value: { encrypted: sealInternational(JSON.stringify(quote), key) },
      })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: {
          value: { encrypted: sealInternational(JSON.stringify(quote), key) },
          updatedAt: new Date(),
        },
      });
    res.json({
      quoteId: quote.id,
      expiresAt: quote.expiresAt,
      total: quote.price.sellingTotalMinor / 100,
      currency: "INR",
      chargeableWeight: quote.chargeableWeight,
      message:
        "Price from your assigned plan’s configured rate sheet. Courier acceptance and final adjustments require confirmation; this is not a live courier rate quote.",
    });
  }),
);
m5cSellerRouter.post(
  "/orders/:id/otp",
  asyncHandler(async (req, res) => {
    if (req.body.confirmSend !== true)
      throw new AppError(400, "Confirm sending the DHL OTP");
    const order = await orderFor(req.userId!, req.params.id);
    if (!["draft", "ready"].includes(order.status))
      throw new AppError(409, "Shipment already submitted");
    const data = validateInternationalOrder(
      JSON.parse(
        openInternational(
          order.encrypted_data,
          `${req.userId}:order:${order.id}`,
        ),
      ),
      true,
    );
    const pickup = await db.query.pickupAddresses.findFirst({
      where: eq(pickupAddresses.id, data.pickupAddressId),
    });
    if (!pickup || pickup.userId !== req.userId || !pickup.isActive)
      throw new AppError(400, "Pickup address unavailable");
    const kyc = await profile(req.userId!);
    const { client } = await m5cAccount(await purchaseAccount(data));
    client.responseObserver = observeBookingResponses("m5c", order.id, req.actorId!, ["authenticate", "otp"]);
    await client.call("otp", {
      ConsignorName: pickup.contactName,
      ConsignorPhoneNo: pickup.phone,
      ConsigneeName: data.name,
      ConsigneeCountry: country(data.country),
      ...providerKyc(kyc),
    });
    res.json({ requested: true });
  }),
);
function country(code: string) {
  return code === "US"
    ? "USA"
    : code === "GB"
      ? "UK"
      : new Intl.DisplayNames(["en"], { type: "region" })
          .of(code)
          ?.toUpperCase();
}
m5cSellerRouter.post(
  "/orders/:id/book",
  asyncHandler(async (req, res) => {
    requireLiveCourierBooking();
    if (req.body.confirmLive !== true)
      throw new AppError(
        400,
        "Confirm live booking and provider account billing",
      );
    const order = await orderFor(req.userId!, req.params.id);
    if (!["draft", "ready"].includes(order.status))
      throw new AppError(409, "Order already submitted");
    const data = validateInternationalOrder(
      JSON.parse(
        openInternational(
          order.encrypted_data,
          `${req.userId}:order:${order.id}`,
        ),
      ),
      true,
    );
    if (
      JSON.stringify(
        validateInternationalOrder(req.body.expectedData, true),
      ) !== JSON.stringify(data)
    )
      throw new AppError(
        409,
        "Save current order changes with Add Order before booking",
      );
    const clearance = await requireClearanceReview(req.userId!, order, data);
    const { account, client } = await m5cAccount(await purchaseAccount(data));
    client.responseObserver = observeBookingResponses("m5c", order.id, req.actorId!, ["authenticate", "services", "shipment", "csbv"]);
    const catalog = await client.call("services");
    if (!catalog.some((s: any) => s.code === data.serviceCode))
      throw new AppError(
        400,
        "Select a service enabled on the courier account",
      );
    const pickup = await db.query.pickupAddresses.findFirst({
      where: eq(pickupAddresses.id, data.pickupAddressId),
    });
    if (!pickup || pickup.userId !== req.userId || !pickup.isActive)
      throw new AppError(400, "Select your active pickup address");
    const quoteKey = `m5c.quote.${order.id}`;
    const savedQuote = await db.query.platformSettings.findFirst({
      where: eq(platformSettings.key, quoteKey),
    });
    const quote = savedQuote
      ? JSON.parse(
          openInternational((savedQuote.value as any).encrypted, quoteKey),
        )
      : null;
    if (
      !quote ||
      quote.id !== req.body.quoteId ||
      !Number.isFinite(quote.expiresAt) ||
      quote.expiresAt <= Date.now() ||
      quote.fingerprint !== manualQuoteFingerprint(data, pickup, account)
    )
      throw new AppError(
        409,
        "Load a fresh price for the saved shipment before booking",
      );
    const current = await manualInternationalQuote(
      req.userId!,
      data,
      account.accountCode,
    );
    const price = assertAcceptedPrice(quote.price, req.body.acceptedTotal, {
      id: current.price.policyId,
      percent: current.price.markupPercent,
      plan: current.price.plan,
      courierId: current.price.courierId,
    });
    if (
      current.revision !== quote.revision ||
      current.price.sellingTotalMinor !== price.sellingTotalMinor
    )
      throw new AppError(409, "The rate sheet changed. Request a fresh price");
    const kyc = await profile(req.userId!);
    const shipment: any = {
      ReferenceNumber: order.reference,
      ThirdPartyLabel: false,
      ConsignorName: clearance.kyc.companyName,
      ConsignorContactPerson: pickup.contactName,
      ConsignorAddressLine1: pickup.addressLine1,
      ConsignorAddressLine2: pickup.addressLine2 || "",
      ConsignorCity: pickup.city,
      ConsignorPostCode: pickup.pincode,
      ConsignorState: pickup.state,
      ConsignorPhoneNo: pickup.phone,
      ...providerKyc(kyc),
      ConsigneeName: data.name,
      ConsigneeContactPerson: data.name,
      ConsigneeAddressLine1: data.address1,
      ConsigneeAddressLine2: data.address2 || "",
      ConsigneeCity: data.city,
      ConsigneeZipCode: data.postalCode,
      ConsigneeState: data.state,
      ConsigneeCountry: country(data.country),
      ConsigneePhoneNo: data.phone,
      ConsigneeEmaild: data.email,
      ServiceCode: data.serviceCode,
      GoodsDesc: data.shipmentType === "documents" ? "Dox" : "NDox",
      NumofItems: data.packages.length,
      ActWeight: data.weight,
      VolWeights: data.packages.map((p: any) => ({
        Length: p.length,
        Width: p.breadth,
        Height: p.height,
        Pcs: 1,
        PcsWeight: p.weight,
      })),
      CustomsValue: data.products.reduce(
        (s: number, p: any) => s + p.price * p.quantity,
        0,
      ),
      CustomsCurrencyCode: data.preferences.currency,
      ExportInvno: data.invoiceNumber || "",
      Handling: "N",
      CSB: data.csbv ? "Y" : "N",
      Descriptions: data.products.map((p: any) => ({
        Box: p.box || 1,
        Content: p.name,
        HSNCode: p.hsn,
        Qty: p.quantity,
        Rate: p.price,
        Amt: p.price * p.quantity,
      })),
      ShipmentContent:
        data.shipmentType === "documents"
          ? data.documentDescription
          : data.products.map((p: any) => p.name).join(", "),
      OTP: typeof req.body.otp === "string" ? req.body.otp : "",
    };
    for (const field of [
      "ConsignorName",
      "ConsignorAddressLine1",
      "ConsignorCity",
      "ConsignorPostCode",
      "ConsignorState",
      "ConsignorPhoneNo",
      "KYCType",
      "KYCNo",
    ])
      if (!shipment[field])
        throw new AppError(
          400,
          `Complete sender ${field} in pickup/KYC settings`,
        );
    if (
      shipment.ShipmentContent.length > 60 ||
      data.address1.length > 35 ||
      data.name.length > 35
    )
      throw new AppError(
        400,
        "courier limits recipient name/address line to 35 and shipment content to 60 characters",
      );
    if (data.csbv) {
      if (!kyc.iec || !kyc.adCode || !data.invoiceNumber || !data.exportType)
        throw new AppError(
          400,
          "CSB-V needs IEC, AD code, invoice number and export type",
        );
      Object.assign(shipment, {
        KCYNo: shipment.KYCNo,
        IECNumber: kyc.iec,
        AdCode: kyc.adCode,
        TermsOfInvoice: data.preferences.incoterm,
        InvoiceNo: data.invoiceNumber,
        InvoiceDate: data.invoiceDate.split("-").reverse().join("/"),
        Ecomm: data.ecommerce ? "Y" : "NA",
        MEIS: "NA",
        ExportType: data.exportType,
        CSBVContent: shipment.Descriptions.map((p: any, index: number) => ({
          ...p,
          Currency: data.preferences.currency,
          IGSTPaid: data.products[index].igstPaid,
          Cess: data.products[index].cess,
          UOM: data.products[index].unit,
        })),
      });
    }
    if (req.body.shipperKyc) {
      const file = req.body.shipperKyc;
      if (
        typeof file.data !== "string" ||
        file.data.length > 4200000 ||
        typeof file.name !== "string"
      )
        throw new AppError(400, "Invalid shipper KYC attachment");
      const buffer = Buffer.from(file.data, "base64");
      validateInternationalFile(buffer, file.mime);
      shipment.ShipperKYC = buffer.toString("base64");
      shipment.FileName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      shipment.FileExt =
        file.mime === "application/pdf"
          ? ".PDF"
          : file.mime === "image/png"
            ? ".PNG"
            : ".JPG";
    }
    const key = `m5c.booking.${order.id}`;
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`,
      );
      const prior = await tx.query.platformSettings.findFirst({
        where: eq(platformSettings.key, key),
      });
      if (prior)
        throw new AppError(
          409,
          "This reference was already submitted. Reconcile with courier before retrying.",
        );
      const locked = await tx.execute(
        sql`SELECT status,encrypted_data FROM wowshipping_international_orders WHERE id=${order.id}::uuid AND user_id=${req.userId!}::uuid FOR UPDATE`,
      );
      if (locked.rows[0]?.encrypted_data !== order.encrypted_data)
        throw new AppError(
          409,
          "Order changed during booking. Review it and try again.",
        );
      if (!["draft", "ready"].includes(String(locked.rows[0]?.status)))
        throw new AppError(409, "Order is no longer available for booking");
      const lockedPrice = await manualInternationalQuote(
        req.userId!,
        data,
        account.accountCode,
        tx,
        true,
      );
      if (
        lockedPrice.revision !== quote.revision ||
        lockedPrice.price.policyId !== price.policyId ||
        lockedPrice.price.sellingTotalMinor !== price.sellingTotalMinor
      )
        throw new AppError(
          409,
          "Pricing changed during booking. Request a fresh price",
        );
      await reserveInternationalCharge(tx, {
        orderId: order.id,
        userId: req.userId!,
        carrier: "m5c",
        quoteId: quote.id,
        price,
      });
      await tx.insert(platformSettings).values({
        key,
        value: {
          state: "submitted",
          accountCode: account.accountCode,
          submittedAt: new Date().toISOString(),
        },
      });
      await tx.execute(
        sql`UPDATE wowshipping_international_orders SET status='booking_pending',updated_at=now() WHERE id=${order.id}::uuid`,
      );
    });
    const result = await client.call(data.csbv ? "csbv" : "shipment", {
      Shipment: [shipment],
    });
    const detail = result.shipmentDetails[0];
    await db.transaction(async (tx) => {
      await confirmInternationalCharge(tx, order.id);
      await tx
        .update(platformSettings)
        .set({
          value: {
            state: "booked",
            encrypted: sealInternational(
              JSON.stringify({
                pricing: price,
                manualRate: { id: quote.rateId, revision: quote.revision, breakdown:quote.breakdown },
                accountCode: account.accountCode,
                result,
                exporterSnapshot: clearance.kyc,
                pickupSnapshot: clearance.pickup,
                documentsSnapshot: clearance.documents,
                shipmentSnapshot: data,
              }),
              key,
            ),
          },
          updatedAt: new Date(),
        })
        .where(eq(platformSettings.key, key));
      await tx.execute(
        sql`UPDATE wowshipping_international_orders SET awb=${String(detail.AwbNo)},status='booked',updated_at=now() WHERE id=${order.id}::uuid AND user_id=${req.userId!}::uuid`,
      );
    });
    await internationalAudit(
      req.actorId!,
      req.userId!,
      "m5c-live-booking",
      order.id,
    );
    res.json({
      awb: detail.AwbNo,
      sellingTotal: price.sellingTotalMinor / 100,
      currency: "INR",
      message:
        "Shipment booked at the accepted shipping price. Final carrier adjustments may apply.",
    });
  }),
);
m5cSellerRouter.get(
  "/orders/:id/label",
  asyncHandler(async (req, res) => {
    const pdf = await m5cOrderLabel(req.userId!, req.params.id);
    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": 'attachment; filename="courier-label.pdf"',
      "Cache-Control": "private, no-store",
    });
    res.send(pdf);
  }),
);
m5cSellerRouter.get(
  "/orders/:id/tracking",
  asyncHandler(async (req, res) => {
    const order = await orderFor(req.userId!, req.params.id);
    const booking = await m5cBookingFor(req.userId!, req.params.id);
    const { client } = await m5cAccount(booking.accountCode);
    res.json(await client.call("tracking", { Awbno: order.awb }));
  }),
);
