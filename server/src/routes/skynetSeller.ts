import { observeBookingResponses } from "../services/internationalCourierResponses.js";
import {inrOffers} from "../services/inr.js";
import {
  skynetBookingData,
} from "../services/internationalBookingDefaults.js";
import {
  internationalMarkup,
  internationalOfferRules,
  internationalPrice,
  sellerSkynetRate,
  assertAcceptedPrice,
  reserveInternationalCharge,
  confirmInternationalCharge,
} from "../services/internationalPricing.js";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db } from "../config/db.js";
import { platformSettings, users, pickupAddresses } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { AppError } from "../utils/AppError.js";
import {
  rows,
  openInternational,
  sealInternational,
  assignedInternationalCarriers,
  internationalAudit,
} from "../services/international.js";
import { skynetAccount, skynetConfig } from "../services/skynetAccount.js";
import {
  SkynetClient,
  buildSkynetDocket,
  skynetIdentity,
  skynetLabel,
  skynetQuoteFingerprint,
  skynetRateInput,
  skynetTrackingView,
} from "../services/skynet.js";
import {
  skynetDocumentUrl,
  verifySkynetDocument,
} from "../services/skynetDocuments.js";
import { validateInternationalOrder } from "../services/internationalValidation.js";
import { requireClearanceReview } from "../services/internationalReadiness.js";
import { requireLiveCourierBooking } from "../services/liveBookingGate.js";
import {
  readInternationalDocument,
  cachedInternationalPdf,
} from "../services/internationalDocumentStorage.js";

export const skynetDocumentRouter = Router();
skynetDocumentRouter.get(
  "/document/:id",
  rateLimit({
    windowMs: 60000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
  }),
  asyncHandler(async (req, res) => {
    const { user, order } = verifySkynetDocument(req.params.id, req.query);
    const key = `skynet.booking.${order}`;
    const journal = await db.query.platformSettings.findFirst({
      where: eq(platformSettings.key, key),
    });
    if (!journal)
      throw new AppError(
        403,
        "Document sharing is unavailable before shipment submission",
      );
    const shared = (journal.value as any).documentIds;
    if (!Array.isArray(shared) || !shared.includes(req.params.id))
      throw new AppError(403, "Document is not shared for this booking");
    const [document] = await rows(
      sql`SELECT d.* FROM wowshipping_international_documents d JOIN wowshipping_international_orders o ON o.id=${order}::uuid AND o.user_id=d.user_id WHERE d.id=${req.params.id}::uuid AND d.user_id=${user}::uuid AND o.carrier='skynet'`,
    );
    if (!document) throw new AppError(404, "Document unavailable");
    res.set({
      "Content-Type": document.mime,
      "Content-Disposition": 'inline; filename="exporter-kyc"',
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    });
    res.send(await readInternationalDocument(document));
  }),
);

export const skynetSellerRouter = Router();
skynetSellerRouter.use(requireAuth, (req, res, next) => {
  void (async () => {
    if (res.locals.isDemo)
      throw new AppError(
        403,
        "courier live actions are unavailable in demo accounts",
      );
    const actor = await db.query.users.findFirst({
      where: eq(users.id, req.actorId!),
    });
    if (!actor?.isActive) throw new AppError(403, "Account inactive");
    if (actor.parentUserId) {
      const owner = await db.query.users.findFirst({
        where: eq(users.id, req.userId!),
      });
      if (!owner?.isActive || actor.parentUserId !== req.userId)
        throw new AppError(403, "Account inactive");
      const permission =
        req.path === "/rates"
          ? "tools.view"
          : req.method === "GET"
            ? "orders.view"
            : "orders.create";
      if (!actor.permissions?.includes(permission))
        throw new AppError(403, "Insufficient order permissions");
    }
    if (!(await assignedInternationalCarriers(req.userId!)).includes("skynet"))
      throw new AppError(403, "courier is not assigned to your account");
    res.setHeader("Cache-Control", "no-store");
  })()
    .then(() => next())
    .catch(next);
});
skynetSellerRouter.use(
  rateLimit({
    windowMs: 60000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
  }),
);
skynetSellerRouter.post(
  "/rates",
  asyncHandler(async (req, res) => {
    const input = req.body;
    if (!Array.isArray(input.packages) || input.packages.length > 50)
      throw new AppError(400, "Enter 1–50 packages");
    const data = {
      shipmentType: input.shipmentType,
      country: input.country,
      orderDate: input.bookingDate,
      packages: input.packages.map((p: any) => ({
        weight: Number(p?.weight),
        length: Number(p?.length),
        breadth: Number(p?.breadth),
        height: Number(p?.height),
      })),
      skynet: { originCode: input.originCode },
    };
    const { client, account } = await skynetAccount();
    const rules = await internationalOfferRules("skynet", req.userId!, account);
    if (!rules.length)
      throw new AppError(
        409,
        "No added courier has a configured rate on your plan",
      );
    const rates = (await inrOffers(await client.rates(skynetRateInput(data)),"total")).flatMap(
      (rate) => {
        const rule = rules.find((r) => r.remoteId === rate.serviceCode);
        return rule
          ? [{ ...rate, name: rule.displayName, wowPrice: internationalPrice(rate.inrTotal, rule.policy) }]
          : [];
      },
    );
    res.json({
      rates: rates.map((rate) => sellerSkynetRate(rate, rate.wowPrice)),
      currency: "INR",
      message:
        "Shipping prices use the courier quote for actual weight. Final billing may include volumetric weight, additional surcharges and duties. Request a fresh quote on the saved order before booking.",
    });
  }),
);
export async function skynetOrderFor(user: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError(400, "Invalid order");
  const [order] = await rows(
    sql`SELECT * FROM wowshipping_international_orders WHERE id=${id}::uuid AND user_id=${user}::uuid AND carrier='skynet'`,
  );
  if (!order) throw new AppError(404, "courier order not found");
  return order;
}
export async function skynetBookingFor(user: string, id: string) {
  await skynetOrderFor(user, id);
  const key = `skynet.booking.${id}`;
  const row = await db.query.platformSettings.findFirst({
    where: eq(platformSettings.key, key),
  });
  if ((row?.value as any)?.state !== "booked")
    throw new AppError(409, "No confirmed courier booking");
  return JSON.parse(openInternational((row!.value as any).encrypted, key));
}
const orderData = (order: any) =>
  JSON.parse(
    openInternational(
      order.encrypted_data,
      `${order.user_id}:order:${order.id}`,
    ),
  );
function expectSaved(order: any, input: any, complete: boolean) {
  const data = validateInternationalOrder(orderData(order), complete);
  if (
    JSON.stringify(data) !==
    JSON.stringify(validateInternationalOrder(input, complete))
  )
    throw new AppError(
      409,
      "Save the current order changes before continuing with courier",
    );
  return data;
}
export async function skynetOrderLabel(user: string, id: string) {
  const booking = await skynetBookingFor(user, id);
  return cachedInternationalPdf(
    user,
    id,
    "skynet-label",
    JSON.stringify(booking.result),
    () => skynetLabel(booking.result),
  );
}
export async function skynetOrderTracking(user: string, id: string) {
  const order = await skynetOrderFor(user, id);
  const booking = await skynetBookingFor(user, id);
  const account = await skynetConfig();
  if (!account?.enabled || account.customerCode !== booking.customerCode)
    throw new AppError(
      409,
      "The courier account used for this shipment is unavailable",
    );
  return skynetTrackingView(
    await new SkynetClient(account).tracking(order.awb),
  );
}
export async function reconcileSkynetBooking(id: string, actor: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError(400, "Invalid order");
  const [order] = await rows(
    sql`SELECT * FROM wowshipping_international_orders WHERE id=${id}::uuid AND carrier='skynet'`,
  );
  if (!order || order.status !== "booking_pending")
    throw new AppError(409, "Only a pending courier booking can be reconciled");
  const key = `skynet.booking.${id}`;
  const journal = await db.query.platformSettings.findFirst({
    where: eq(platformSettings.key, key),
  });
  if (!(journal?.value as any)?.encrypted)
    throw new AppError(
      409,
      "The original submission snapshot is unavailable; contact support",
    );
  const snapshot = JSON.parse(
    openInternational((journal!.value as any).encrypted, key),
  );
  const { account, client } = await skynetAccount();
  if (account.customerCode !== snapshot.customerCode)
    throw new AppError(
      409,
      "Restore the courier account used for this submission",
    );
  const awb = snapshot.shipmentSnapshot.skynet.trackingNo;
  client.responseObserver = observeBookingResponses("skynet", order.id, actor, ["tracking"]);
  const proof = await client.tracking(awb);
  const root = Array.isArray(proof) ? proof[0] : proof.data || proof;
  if (
    root?.tracking_no !== awb ||
    root.errors !== false ||
    root.reference_no !== order.reference
  )
    throw new AppError(
      409,
      "courier has not confirmed this tracking number and WOW order reference together; the booking remains pending",
    );
  snapshot.result = { success: true, data: { tracking_no: awb } };
  snapshot.trackingProof = proof;
  snapshot.reconciledAt = new Date().toISOString();
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`,
    );
    const changed = await tx.execute(
      sql`UPDATE wowshipping_international_orders SET status='booked',awb=${awb},updated_at=now() WHERE id=${id}::uuid AND status='booking_pending' RETURNING id`,
    );
    if (!changed.rows.length)
      throw new AppError(
        409,
        "Shipment state changed; reload before reconciling",
      );
    await confirmInternationalCharge(tx, order.id);
    await tx
      .update(platformSettings)
      .set({
        value: {
          ...(journal!.value as any),
          state: "booked",
          encrypted: sealInternational(JSON.stringify(snapshot), key),
        },
        updatedAt: new Date(),
      })
      .where(eq(platformSettings.key, key));
  });
  await internationalAudit(
    actor,
    order.user_id,
    "skynet-reconciled-booking",
    id,
  );
  return {
    awb,
    message:
      "courier tracking confirms this shipment. The existing booking was reconciled without submitting another shipment.",
  };
}
skynetSellerRouter.post(
  "/orders/:id/rates",
  asyncHandler(async (req, res) => {
    const order = await skynetOrderFor(req.userId!, req.params.id);
    if (!["draft", "ready"].includes(order.status))
      throw new AppError(409, "Shipment already submitted");
    const { account, client } = await skynetAccount();
    const data = skynetBookingData(expectSaved(order, req.body.expectedData, false), account);
    client.responseObserver = observeBookingResponses("skynet", order.id, req.actorId!, ["rates"]);
    if (!data.skynet.originCode) throw new AppError(409, "This service needs dispatch setup by your account manager. Choose another available courier or contact support.");
    const rules = await internationalOfferRules("skynet", req.userId!, account);
    if (!rules.length)
      throw new AppError(
        409,
        "No added courier has a configured rate on your plan",
      );
    const rates = (await inrOffers(await client.rates(skynetRateInput(data)),"total")).flatMap(
      (rate) => {
        const rule = rules.find((r) => r.remoteId === rate.serviceCode);
        return rule
          ? [{ ...rate, name: rule.displayName, wowPrice: internationalPrice(rate.inrTotal, rule.policy) }]
          : [];
      },
    );
    const quote = {
      id: randomUUID(),
      expiresAt: Date.now() + 15 * 60 * 1000,
      fingerprint: skynetQuoteFingerprint(data, account),
      rates,
      currency: "INR",
    };
    const key = `skynet.quote.${order.id}`;
    const value = { encrypted: sealInternational(JSON.stringify(quote), key) };
    await db
      .insert(platformSettings)
      .values({ key, value })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value, updatedAt: new Date() },
      });
    res.json({
      id: quote.id,
      expiresAt: quote.expiresAt,
      currency: quote.currency,
      rates: rates.map((rate) => sellerSkynetRate(rate, rate.wowPrice)),
      message:
        "The displayed shipping price is reserved from your WOW wallet when booking. Volumetric weight, remote-area fees and duties may change final billing.",
    });
  }),
);
skynetSellerRouter.post(
  "/orders/:id/book",
  asyncHandler(async (req, res) => {
    requireLiveCourierBooking();
    if (req.body.confirmLive !== true || req.body.confirmKycSharing !== true)
      throw new AppError(
        400,
        "Confirm live courier billing and sharing exporter KYC with courier",
      );
    const order = await skynetOrderFor(req.userId!, req.params.id);
    if (!["draft", "ready"].includes(order.status))
      throw new AppError(
        409,
        "Shipment already submitted; reconcile with courier before retrying",
      );
    const { account, client } = await skynetAccount();
    const data = validateInternationalOrder(skynetBookingData(expectSaved(order, req.body.expectedData, false), account, order.id), true);
    const clearance = await requireClearanceReview(req.userId!, order, data);
    const quoteKey = `skynet.quote.${order.id}`;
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
      quote.fingerprint !== skynetQuoteFingerprint(data, account)
    )
      throw new AppError(
        409,
        "Request fresh courier rates for the saved shipment before booking",
      );
    const rate = quote.rates.find(
      (r: any) =>
        r.id === data.skynet.rateId &&
        r.serviceCode === data.serviceCode &&
        r.bookable,
    );
    if (!rate)
      throw new AppError(
        409,
        "Select an API-enabled service from the current courier rates and save the order",
      );
    const price = assertAcceptedPrice(
      rate.wowPrice,
      req.body.acceptedTotal,
      await internationalMarkup(
        "skynet",
        req.userId!,
        rate.wowPrice?.courierId || "00000000-0000-0000-0000-000000000000",
      ),
    );
    const identity = skynetIdentity(clearance.kyc);
    const docs = await rows(
      sql`SELECT id,kind,name FROM wowshipping_international_documents WHERE user_id=${req.userId!}::uuid ORDER BY created_at DESC`,
    );
    const identityDocs =
      identity.type === "Aadhaar Number"
        ? [
            docs.find((d) => d.kind === "aadhaarFront"),
            docs.find((d) => d.kind === "aadhaarBack"),
          ].filter(Boolean)
        : [
            identity.kinds
              .map((kind) => docs.find((d) => d.kind === kind))
              .find(Boolean),
          ].filter(Boolean);
    if (identity.type === "Aadhaar Number" && !identityDocs.length) {
      const identityDoc = docs.find((d) => d.kind === "identity");
      if (identityDoc) identityDocs.push(identityDoc);
    }
    if (
      identity.type === "Aadhaar Number" &&
      identityDocs.length === 1 &&
      identityDocs[0].kind !== "identity"
    )
      throw new AppError(
        400,
        "Upload both sides of Aadhaar or a complete combined identity document before courier booking",
      );
    const kycDetails = identityDocs.map((d: any, i: number) => ({
      document_type: identity.type,
      document_no: identity.number,
      document_sub_type: i === 0 ? "doc_1" : "doc_2",
      document_name: d.name,
      file_path: skynetDocumentUrl(d.id, req.userId!, order.id),
    }));
    const payload = buildSkynetDocket(
      data,
      clearance.kyc,
      clearance.pickup,
      order.reference,
      kycDetails,
      typeof req.body.otp === "string" ? req.body.otp : "",
    );
    await client.authenticate();
    const key = `skynet.booking.${order.id}`;
    const snapshot = {
      customerCode: account.customerCode,
      exporterSnapshot: clearance.kyc,
      pickupSnapshot: clearance.pickup,
      documentsSnapshot: clearance.documents,
      shipmentSnapshot: data,
      quote: rate,
      pricing: price,
    };
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`,
      );
      // One provider tracking number can never be submitted twice through WOW.
      const uniqueKey = `skynet.awb.${account.customerCode}.${data.skynet.trackingNo}`;
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${uniqueKey},0))`,
      );
      const prior = await tx.query.platformSettings.findFirst({
        where: eq(platformSettings.key, key),
      });
      const used = await tx.query.platformSettings.findFirst({
        where: eq(platformSettings.key, uniqueKey),
      });
      if (prior || used)
        throw new AppError(
          409,
          "This order or courier tracking number was already submitted. Reconcile before retrying.",
        );
      const locked = await tx.execute(
        sql`SELECT status,encrypted_data FROM wowshipping_international_orders WHERE id=${order.id}::uuid AND user_id=${req.userId!}::uuid FOR UPDATE`,
      );
      if (
        locked.rows[0]?.encrypted_data !== order.encrypted_data ||
        !["draft", "ready"].includes(String(locked.rows[0]?.status))
      )
        throw new AppError(
          409,
          "Order changed during booking; review and try again",
        );
      const exporter = await tx.execute(
        sql`SELECT encrypted_data,revision,status FROM wowshipping_international_profiles WHERE user_id=${req.userId!}::uuid AND section='kyc' FOR SHARE`,
      );
      if (
        exporter.rows[0]?.encrypted_data !== clearance.profile.encrypted_data ||
        exporter.rows[0]?.revision !== clearance.profile.revision ||
        exporter.rows[0]?.status !== "approved"
      )
        throw new AppError(
          409,
          "Exporter KYC changed during booking; obtain a fresh review",
        );
      await tx.execute(
        sql`SELECT id FROM pickup_addresses WHERE id=${data.pickupAddressId}::uuid FOR SHARE`,
      );
      const currentPickup = await tx.query.pickupAddresses.findFirst({
        where: eq(pickupAddresses.id, data.pickupAddressId),
      });
      if (JSON.stringify(currentPickup) !== JSON.stringify(clearance.pickup))
        throw new AppError(
          409,
          "Pickup details changed during booking; request a fresh quote",
        );
      await reserveInternationalCharge(tx, {
        orderId: order.id,
        userId: req.userId!,
        carrier: "skynet",
        quoteId: quote.id,
        price,
      });
      await tx.insert(platformSettings).values([
        {
          key,
          value: {
            state: "submitted",
            encrypted: sealInternational(JSON.stringify(snapshot), key),
            documentIds: identityDocs.map((d) => d.id),
            submittedAt: new Date().toISOString(),
          },
        },
        { key: uniqueKey, value: { orderId: order.id } },
      ]);
      await tx.execute(
        sql`UPDATE wowshipping_international_orders SET status='booking_pending',updated_at=now() WHERE id=${order.id}::uuid`,
      );
    });
    // Never auto-retry a shipment: timeout/rejection stays pending for reconciliation.
    client.responseObserver = observeBookingResponses("skynet", order.id, req.actorId!, ["authenticate", "createDocket"]);
    const result = await client.createDocket(payload);
    const encrypted = sealInternational(
      JSON.stringify({ ...snapshot, result: result.raw }),
      key,
    );
    await db.transaction(async (tx) => {
      await confirmInternationalCharge(tx, order.id);
      await tx
        .update(platformSettings)
        .set({
          value: {
            state: "booked",
            documentIds: identityDocs.map((d) => d.id),
            encrypted,
          },
          updatedAt: new Date(),
        })
        .where(eq(platformSettings.key, key));
      await tx.execute(
        sql`UPDATE wowshipping_international_orders SET status='booked',awb=${result.awb},courier_name=${String(rate.name || "International courier")},courier_logo=(SELECT coalesce(b.logo_url,c.logo) FROM couriers c LEFT JOIN courier_brands b ON b.id=c.brand_id WHERE c.id=${price.courierId}::uuid LIMIT 1),updated_at=now() WHERE id=${order.id}::uuid AND user_id=${req.userId!}::uuid`,
      );
    });
    await internationalAudit(
      req.actorId!,
      req.userId!,
      "skynet-live-booking",
      order.id,
    );
    res.json({
      awb: result.awb,
      sellingTotal: price.sellingTotalMinor / 100,
      currency: price.currency,
      message:
        "courier confirmed the shipment at the accepted shipping price. Final carrier adjustments may apply.",
    });
  }),
);
skynetSellerRouter.get(
  "/orders/:id/label",
  asyncHandler(async (req, res) => {
    const pdf = await skynetOrderLabel(req.userId!, req.params.id);
    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": 'attachment; filename="courier-label.pdf"',
    });
    res.send(pdf);
  }),
);
skynetSellerRouter.get(
  "/orders/:id/tracking",
  asyncHandler(async (req, res) => {
    res.json(await skynetOrderTracking(req.userId!, req.params.id));
  }),
);
