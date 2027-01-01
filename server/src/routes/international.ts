import {purchaseRouter} from "./purchaseRates.js"
import { shipmentCourierResponses } from "../services/internationalCourierResponses.js";
import { originalShipmentDocument } from "../services/internationalOriginals.js";
import { couriers } from "../db/schema.js";
import { previewInternationalBulk, importInternationalBulk } from "../services/internationalBulk.js";
import { calculateInternationalRates } from "../services/internationalRateCalculator.js";
import { sellerRateCardCouriers } from "../services/sellerRateCard.js";
import { getCourierDisplayMap } from "../services/courier.js";
import {
  internationalPricingCatalog,
  listManualInternationalRates,
  saveManualInternationalRate,
} from "../services/internationalManualRates.js";
import {
  internationalOrderPricing,
  internationalPlanMarkup,
  addInternationalPlanCourier,
  removeInternationalPlanCourier,
  hasInternationalPlanPricing,
  internationalMarkup,
  INTERNATIONAL_PRICING_PROVIDERS,
  setInternationalMarkup,
} from "../services/internationalPricing.js";
import {
  COMPLIANCE_DOCUMENT_KINDS,
  SHIPMENT_DOCUMENT_LABELS,
  validateKycSubmission,
} from "../services/internationalCompliance.js";
import {
  storeInternationalDocument,
  readInternationalDocument,
  discardInternationalDocument,
} from "../services/internationalDocumentStorage.js";
import {
  internationalReadiness,
  clearanceFingerprint,
} from "../services/internationalReadiness.js";
import { m5cBookingFor } from "./m5cSeller.js";
import {
  skynetBookingFor,
  skynetOrderTracking,
  reconcileSkynetBooking,
} from "./skynetSeller.js";
import { shipmozoConfigured } from "../services/shipmozoAccount.js";
import {
  shipmozoBookingFor,
  shipmozoInternationalTracking,
  checkPendingShipmozoOrder,
} from "./shipmozoInternational.js";
import { generateInternationalHouseLabel } from "../services/documents/index.js";
import { shipmozoScanTime } from "../services/shipmozoTracking.js";
import { lookupExternalInternationalTracking, trackingCarrier } from "../services/externalInternationalTracking.js";
import { skynetConfigured } from "../services/skynetAccount.js";
import { m5cAccount } from "../services/m5cAccounts.js";
import { m5cConfigured } from "../services/m5cAccounts.js";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import multer from "multer";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { internationalKycContext } from "../services/internationalKycContext.js";
import { users, pickupAddresses } from "../db/schema.js";
import { requireAuth, requireSuperadminAuth } from "../middleware/auth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { AppError } from "../utils/AppError.js";
import {
  demoEnabled,
  demoQuote,
  DEMO_STAGES,
  createDemoSellerAccount,
} from "../services/internationalDemo.js";
import { generateInternationalDemoDocument } from "../services/internationalDocuments.js";
import {
  assignedInternationalCarriers,
  internationalAudit,
  openInternational,
  rows,
  sealInternational,
} from "../services/international.js";
import {
  cleanProfile,
  INTERNATIONAL_CARRIERS,
  positiveNumber,
  validateInternationalFile,
  validateInternationalOrder,
} from "../services/internationalValidation.js";

const uuid = (id: string) => {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      id,
    )
  )
    throw new AppError(400, "Invalid identifier");
  return id;
};
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024, files: 1, fields: 2 },
});
const documentKinds = [
  ...COMPLIANCE_DOCUMENT_KINDS,
  "iec",
  "adCode",
  "pan",
  "identity",
  "aadhaarFront",
  "aadhaarBack",
  "signature",
  "lut",
  "MSD LICENSE",
  "FDA LICENSE",
  "NON DG LICENSE",
  "OTHER CARGOX LICENSE",
];
export const internationalRouter = Router();
internationalRouter.use(requireAuth);
// Sensitive international compliance data belongs to the account owner. Team
// members can use order/tools routes only with the relevant seller permission.
internationalRouter.use((req, res, next) => {
  void (async () => {
    const actor = await db.query.users.findFirst({
      where: eq(users.id, req.actorId!),
    });
    if (!actor?.isActive) throw new AppError(403, "Account is inactive");
    if (res.locals.isDemo) {
      const [session] = await rows(
        sql`SELECT user_id FROM wowshipping_demo_sessions WHERE user_id=${req.userId!}::uuid AND expires_at>now()`,
      );
      if (!session)
        throw new AppError(
          403,
          "This demo session has expired. Open a new demo from the sign-in page.",
        );
    }
    if (actor.parentUserId) {
      const owner = await db.query.users.findFirst({
        where: eq(users.id, req.userId!),
      });
      if (!owner?.isActive || actor.parentUserId !== req.userId)
        throw new AppError(403, "Account is inactive");
    }
    if (actor.parentUserId) {
      const permission = req.path.startsWith("/order")
        ? req.method === "GET"
          ? "orders.view"
          : "orders.create"
        : req.path.startsWith("/rates") ||
            req.path.startsWith("/tracking") ||
            req.path.startsWith("/carriers") || req.path.startsWith("/calculator")
          ? "tools.view"
          : null;
      if (!permission || !actor.permissions?.includes(permission))
        throw new AppError(
          403,
          "Ask your account owner to manage international compliance settings",
        );
    }
  })()
    .then(() => next())
    .catch((err) => {
      res.status(err instanceof AppError ? err.status : 500).json({
        error:
          err instanceof AppError
            ? err.message
            : "Unable to check account access",
      });
    });
});

internationalRouter.get(
  "/carriers",
  asyncHandler(async (req, res) => {
    res.json({
      carriers: await Promise.all(
        (await assignedInternationalCarriers(req.userId!))
          .filter(
            (id) =>
              ["m5c", "skynet", "shipmozo"].includes(id) && !res.locals.isDemo,
          )
          .map(async (id) => {
            let pricingConfigured = !!res.locals.isDemo;
            if (["shipmozo", "skynet", "m5c"].includes(id)) {
              try {
                pricingConfigured = await hasInternationalPlanPricing(
                  id,
                  req.userId!,
                );
              } catch (error) {
                if (![409, 503].includes((error as any).status)) throw error;
                pricingConfigured = false;
              }
            }
            const services =
              pricingConfigured && !res.locals.isDemo
                ? await rows(
                    sql`SELECT c.id,coalesce(nullif(c.meta_data->>'displayName',''),c.name) AS name,coalesce(c.logo,b.logo_url) AS logo FROM wowshipping_international_plan_couriers r JOIN couriers c ON c.id=r.courier_id LEFT JOIN courier_brands b ON b.id=c.brand_id JOIN users u ON coalesce(u.plan,'basic')=r.plan_slug WHERE u.id=${req.userId!}::uuid AND c.service_provider=${id} AND c.is_enabled=true AND r.markup_percent IS NOT NULL AND (c.service_provider<>'m5c' OR EXISTS(SELECT 1 FROM wow_purchase_cards p WHERE p.courier_id=c.id AND coalesce(p.config->>'from','')<=to_char(now() AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD') AND coalesce(nullif(p.config->>'until',''),'9999')>=to_char(now() AT TIME ZONE 'Asia/Kolkata','YYYY-MM-DD'))) ORDER BY c.name`,
                  )
                : [];
            return {
              id,
              services,
              pricingConfigured,
              name:
                id === "shipmozo"
                  ? "International courier services"
                  : id === "skynet"
                    ? "International courier services"
                    : id === "m5c"
                      ? "International courier services"
                      : id === "dhl"
                        ? "DHL Express"
                        : id === "fedex"
                          ? "FedEx"
                          : "Aramex",
              bookingAvailable:
                pricingConfigured &&
                (id === "shipmozo"
                  ? !res.locals.isDemo &&
                    process.env.LIVE_COURIER_BOOKING_ENABLED === "true" &&
                    (await shipmozoConfigured())
                  : id === "skynet"
                    ? !res.locals.isDemo &&
                      process.env.LIVE_COURIER_BOOKING_ENABLED === "true" &&
                      (await skynetConfigured())
                    : id === "m5c"
                      ? !res.locals.isDemo &&
                        process.env.LIVE_COURIER_BOOKING_ENABLED === "true" &&
                        (await m5cConfigured())
                      : demoEnabled()),
              mode: ["m5c", "skynet", "shipmozo"].includes(id)
                ? "live"
                : "demo",
            };
          }),
      ),
    });
  }),
);
internationalRouter.get(
  "/order-defaults",
  asyncHandler(async (req, res) => {
    const [row] = await rows(
      sql`SELECT encrypted_data FROM wowshipping_international_profiles WHERE user_id=${req.userId!}::uuid AND section='preferences'`,
    );
    const stored = row
      ? JSON.parse(
          openInternational(row.encrypted_data, `${req.userId}:preferences`),
        )
      : {};
    const preferences = Object.fromEntries(
      ["purpose", "currency", "igst", "incoterm", "commodity3c", "meis"]
        .filter((key) => stored[key] !== undefined && stored[key] !== "")
        .map((key) => [key, stored[key]]),
    );
    res.setHeader("Cache-Control", "no-store");
    res.json({ preferences });
  }),
);
internationalRouter.get(
  "/settings/:section",
  asyncHandler(async (req, res) => {
    cleanProfile(req.params.section, {});
    const [row] = await rows(
      sql`SELECT * FROM wowshipping_international_profiles WHERE user_id=${req.userId!}::uuid AND section=${req.params.section}`,
    );
    res.setHeader("Cache-Control", "no-store");
    const domestic = req.params.section === "kyc" ? await internationalKycContext(req.userId!) : null;
    res.json(
      row
        ? {
            data: { ...domestic?.defaults, ...JSON.parse(
              openInternational(
                row.encrypted_data,
                `${req.userId}:${req.params.section}`,
              ),
            ) },
            status: row.status,
            reviewNote: row.review_note,
            revision: row.revision,
            domesticApproved: domestic?.approved,
            reusedDocuments: domestic?.evidence.map((item) => item.kind) || [],
          }
        : { data: domestic?.defaults || {}, status: "draft", revision: 0, domesticApproved: domestic?.approved, reusedDocuments: domestic?.evidence.map((item) => item.kind) || [] },
    );
  }),
);
internationalRouter.put(
  "/settings/:section",
  asyncHandler(async (req, res) => {
    const section = req.params.section;
    const domestic = section === "kyc" ? await internationalKycContext(req.userId!) : null;
    const data = cleanProfile(section, section === "kyc" ? { ...domestic?.defaults, ...req.body.data } : req.body.data);
    const submit = req.body.submit === true;
    if (!Number.isInteger(req.body.revision) || req.body.revision < 0)
      throw new AppError(400, "Reload these settings before saving");
    if (section === "bank" && submit) {
      for (const field of [
        "accountNumber",
        "accountType",
        "beneficiary",
        "ifsc",
        "bankName",
        "branchName",
      ])
        if (!data[field])
          throw new AppError(400, "Complete all bank account details");
      if (req.body.confirmAccountNumber !== data.accountNumber)
        throw new AppError(400, "Account numbers do not match");
    }
    if (section === "kyc" && submit) {
      const docs = await rows(
        sql`SELECT kind FROM wowshipping_international_documents WHERE user_id=${req.userId!}::uuid`,
      );
      validateKycSubmission(data, [...docs, ...(domestic?.evidence || [])], domestic?.approved || false);
    }

    const encrypted = sealInternational(
      JSON.stringify(data),
      `${req.userId}:${section}`,
    );
    const status =
      submit && ["kyc", "bank"].includes(section) ? "pending" : "draft";
    const saved =
      await rows(sql`INSERT INTO wowshipping_international_profiles(user_id,section,encrypted_data,status)
    SELECT ${req.userId!}::uuid,${section},${encrypted},${status} WHERE ${req.body.revision}::int=0
    ON CONFLICT(user_id,section) DO UPDATE SET encrypted_data=excluded.encrypted_data,status=excluded.status,review_note='',revision=wowshipping_international_profiles.revision+1,updated_at=now()
    WHERE wowshipping_international_profiles.revision=${req.body.revision}::int RETURNING revision`);
    // INSERT...SELECT is intentionally only for initial saves; existing revisions
    // use an explicit compare-and-swap UPDATE to avoid overwriting another tab.
    if (!saved.length && req.body.revision > 0) {
      const updated = await rows(
        sql`UPDATE wowshipping_international_profiles SET encrypted_data=${encrypted},status=${status},review_note='',revision=revision+1,updated_at=now() WHERE user_id=${req.userId!}::uuid AND section=${section} AND revision=${req.body.revision}::int RETURNING revision`,
      );
      if (!updated.length)
        throw new AppError(
          409,
          "Settings changed in another session. Reload before saving.",
        );
      saved.push(updated[0]);
    }
    if (!saved.length)
      throw new AppError(
        409,
        "Settings changed in another session. Reload before saving.",
      );
    await internationalAudit(
      req.actorId!,
      req.userId!,
      `save-${section}-${status}`,
      section,
    );
    res.json({ success: true, revision: saved[0].revision, status });
  }),
);

internationalRouter.get(
  "/documents",
  asyncHandler(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({
      documents: await rows(
        sql`SELECT id,kind,name,mime,size,created_at FROM wowshipping_international_documents WHERE user_id=${req.userId!}::uuid ORDER BY created_at`,
      ),
    });
  }),
);
internationalRouter.post(
  "/documents",
  (req, res, next) =>
    upload.single("document")(req, res, (err) => {
      if (err)
        res
          .status(400)
          .json({ error: "Upload one JPG, PNG or PDF document, at most 3 MB" });
      else next();
    }),
  asyncHandler(async (req, res) => {
    if (!req.file || !documentKinds.includes(req.body.kind))
      throw new AppError(400, "Select a document type and file");
    if (res.locals.internationalAdminSeller && !Object.hasOwn(SHIPMENT_DOCUMENT_LABELS, req.body.kind))
      throw new AppError(403, "Manage exporter KYC from the seller’s KYC page");
    validateInternationalFile(req.file.buffer, req.file.mimetype);
    const id = randomUUID();
    const name = req.file.originalname
      .replace(/[^\p{L}\p{N} ._-]/gu, "_")
      .slice(0, 150);
    let documentReference = "";
    try {
      await db.transaction(async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${req.userId!}, 0))`,
        );
        if (res.locals.isDemo) {
          const total = (
            (await tx.execute(
              sql`SELECT count(*)::int AS count,coalesce(sum(size),0)::int AS bytes FROM wowshipping_international_documents WHERE user_id=${req.userId!}::uuid`,
            )) as any
          ).rows[0];
          if (
            total.count >= 20 ||
            total.bytes + req.file!.size > 12 * 1024 * 1024
          )
            throw new AppError(
              400,
              "Demo document limit reached. Use the sample KYC files to explore the workflow.",
            );
        }
        const count = (
          (await tx.execute(
            sql`SELECT count(*)::int AS count FROM wowshipping_international_documents WHERE user_id=${req.userId!}::uuid AND kind=${req.body.kind}`,
          )) as any
        ).rows[0].count;
        if (count >= 5)
          throw new AppError(
            400,
            "You can upload up to five files per document type",
          );
        documentReference = await storeInternationalDocument(
          req.userId!,
          id,
          req.file!.buffer,
          !res.locals.isDemo,
        );
        await tx.execute(
          sql`INSERT INTO wowshipping_international_documents(id,user_id,kind,name,mime,size,encrypted_data) VALUES(${id}::uuid,${req.userId!}::uuid,${req.body.kind},${name},${req.file!.mimetype},${req.file!.size},${documentReference})`,
        );
        // Changing evidence revokes an existing approval until the next review.
        await tx.execute(
          sql`UPDATE wowshipping_international_profiles SET status='draft',revision=revision+1,updated_at=now() WHERE user_id=${req.userId!}::uuid AND section='kyc' AND ${["pan", "identity", "aadhaarFront", "aadhaarBack", "signature", "iec", "adCode", "addressProof", "businessRegistration", "authorisation", "gstCertificate"].includes(req.body.kind)}`,
        );
      });
    } catch (error) {
      await discardInternationalDocument(req.userId!, id, documentReference);
      throw error;
    }
    await internationalAudit(req.actorId!, req.userId!, "upload-document", id);
    res.status(201).json({
      id,
      kind: req.body.kind,
      name,
      mime: req.file.mimetype,
      size: req.file.size,
    });
  }),
);
internationalRouter.get(
  "/documents/:id",
  asyncHandler(async (req, res) => {
    const [doc] = await rows(
      sql`SELECT * FROM wowshipping_international_documents WHERE id=${uuid(req.params.id)}::uuid AND user_id=${req.userId!}::uuid`,
    );
    if (!doc) throw new AppError(404, "Document not found");
    res.set({
      "Content-Type": doc.mime,
      "Content-Disposition": `attachment; filename="${doc.name.replace(/[^a-zA-Z0-9._-]/g, "_")}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.send(await readInternationalDocument(doc));
  }),
);

function serializeOrder(row: any) {
  return {
    id: row.id,
    reference: row.reference,
    carrier: row.carrier,
    courierName: row.courier_name || null,
    courierLogo: row.courier_logo || null,
    status: row.status,
    awb: row.awb,
    booking: row.demo_booking || null,
    shippingPrice:
      row.international_selling_price == null
        ? null
        : Number(row.international_selling_price),
    shippingCurrency: row.international_selling_price == null ? null : "INR",
    billingStatus: row.international_billing_status || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    data: JSON.parse(
      openInternational(row.encrypted_data, `${row.user_id}:order:${row.id}`),
    ),
  };
}
async function withCurrentCourierDisplay<T extends ReturnType<typeof serializeOrder>>(orders: T[]): Promise<T[]> {
  const idFor = (order: T) => String(order.data?.purchaseCourierId || order.data?.requestedCourierId || "");
  const ids = orders.map(idFor).filter((id) => /^[a-f0-9-]{36}$/i.test(id));
  const display = await getCourierDisplayMap(ids);
  return orders.map((order) => {
    const courier = display.get(idFor(order));
    return { ...order, courierName: order.courierName || courier?.name || null,
      courierLogo: order.courierLogo || courier?.logo || null } as T;
  });
}
internationalRouter.get(
  "/orders",
  asyncHandler(async (req, res) => {
    const data = await rows(
      sql`SELECT o.*,c.selling_price AS international_selling_price,c.status AS international_billing_status FROM wowshipping_international_orders o LEFT JOIN wowshipping_international_charges c ON c.order_id=o.id WHERE o.user_id=${req.userId!}::uuid ORDER BY o.created_at DESC LIMIT 1000`,
    );
    res.setHeader("Cache-Control", "no-store");
    res.json({ orders: await withCurrentCourierDisplay(data.map(serializeOrder)) });
  }),
);
internationalRouter.get(
  "/orders/:id",
  asyncHandler(async (req, res) => {
    const [row] = await rows(
      sql`SELECT o.*,c.selling_price AS international_selling_price,c.status AS international_billing_status FROM wowshipping_international_orders o LEFT JOIN wowshipping_international_charges c ON c.order_id=o.id WHERE o.user_id=${req.userId!}::uuid AND o.id=${uuid(req.params.id)}::uuid`,
    );
    if (!row) throw new AppError(404, "Order not found");
    res.setHeader("Cache-Control", "no-store");
    const [review] = await rows(
      sql`SELECT value FROM platform_settings WHERE key=${`international.clearance.${row.id}`}`,
    );
    const [exporter] = await rows(
      sql`SELECT encrypted_data,revision FROM wowshipping_international_profiles WHERE user_id=${req.userId!}::uuid AND section='kyc'`,
    );
    const currentData = serializeOrder(row).data;
    const currentPickup = currentData.pickupAddressId
      ? await db.query.pickupAddresses.findFirst({
          where: eq(pickupAddresses.id, currentData.pickupAddressId),
        })
      : null;
    const clearance = review?.value
      ? {
          ...review.value,
          current:
            !!exporter &&
            review.value.fingerprint ===
              clearanceFingerprint(row, exporter, currentPickup),
        }
      : null;
    const [displayOrder] = await withCurrentCourierDisplay([serializeOrder(row)]);
    res.json({ ...displayOrder, clearance });
  }),
);
internationalRouter.get(
  "/orders/:id/documents/:kind",
  asyncHandler(async (req, res) => {
    const kind = req.params.kind;
    if (!["label", "invoice", "packing-list"].includes(kind))
      throw new AppError(400, "Unknown shipment document");
    const [row] = await rows(
      sql`SELECT * FROM wowshipping_international_orders WHERE id=${uuid(req.params.id)}::uuid AND user_id=${req.userId!}::uuid`,
    );
    if (!row) throw new AppError(404, "Order not found");
    if (
      !row.demo_booking &&
      ["shipmozo", "skynet", "m5c", "unassigned"].includes(row.carrier) &&
      kind !== "label"
    ) {
      const data = JSON.parse(
        openInternational(row.encrypted_data, `${req.userId}:order:${row.id}`),
      );
      const ids = Array.isArray(data.documentIds) ? data.documentIds : [];
      const docs = await rows(
        sql`SELECT * FROM wowshipping_international_documents WHERE user_id=${req.userId!}::uuid AND kind=${kind === "invoice" ? "invoice" : "packingList"} AND id::text IN (SELECT jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))`,
      );
      const original = originalShipmentDocument(data, docs, req.userId!, kind);
      res.set({
        "Content-Type": "application/pdf",
        "Cache-Control": "private, no-store",
        "Content-Disposition": `attachment; filename="original-${kind}.pdf"`,
      });
      res.send(await readInternationalDocument(original));
      return;
    }
    if (kind === "label" && row.awb && !row.demo_booking) {
      const data = JSON.parse(openInternational(row.encrypted_data, `${req.userId}:order:${row.id}`));
      const createdAt = row.created_at instanceof Date ? row.created_at : new Date(row.created_at);
      const buffer = await generateInternationalHouseLabel({
        userId: req.userId!,
        orderId: row.id,
        awb: String(row.awb),
        carrier: String(row.carrier),
        createdAt,
        data,
      });
      res.set({
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="shipping-label-${String(row.awb).replace(/[^a-z0-9_-]/gi, "")}.pdf"`,
        "Cache-Control": "private, no-store",
      });
      res.send(buffer);
      return;
    }
    if (kind === "label" && !row.demo_booking)
      throw new AppError(
        409,
        "A carrier label is available after the shipment has been booked",
      );
    const order = serializeOrder(row);
    order.data = validateInternationalOrder(order.data, true);
    const pickup = await db.query.pickupAddresses.findFirst({
      where: eq(pickupAddresses.id, order.data.pickupAddressId),
    });
    if (!pickup || pickup.userId !== req.userId)
      throw new AppError(404, "Pickup address not found");
    const buffer = await generateInternationalDemoDocument(
      order,
      pickup,
      kind as "label" | "invoice" | "packing-list",
    );
    await internationalAudit(
      req.actorId!,
      req.userId!,
      `demo-download-${kind}`,
      row.id,
    );
    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="DEMO-${kind}-${row.id.slice(0, 8)}.pdf"`,
      "Cache-Control": "no-store",
    });
    res.send(buffer);
  }),
);
async function saveOrder(req: any, res: any) {
  if (!req.body.data || typeof req.body.data !== "object" || Array.isArray(req.body.data)) throw new AppError(400,"Invalid shipment data");
  const id = req.params.id ? uuid(req.params.id) : randomUUID();
  const data = validateInternationalOrder(
    { ...req.body.data, orderId: req.body.data.orderId || `WOW-${id.toUpperCase()}` },
    req.body.submit === true,
  );
  if (data.carrier !== "unassigned" && !(await assignedInternationalCarriers(req.userId)).includes(data.carrier))
    throw new AppError(403, "This courier is not assigned to your account");
  if (res.locals.isDemo && !req.params.id) {
    const [count] = await rows(
      sql`SELECT count(*)::int AS count FROM wowshipping_international_orders WHERE user_id=${req.userId}::uuid`,
    );
    if (count.count >= 100)
      throw new AppError(
        400,
        "This demo session has reached its 100-order limit",
      );
  }
  if (data.pickupAddressId) {
    const pickup = await db.query.pickupAddresses.findFirst({
      where: eq(pickupAddresses.id, uuid(data.pickupAddressId)),
    });
    if (!pickup || pickup.userId !== req.userId || !pickup.isActive)
      throw new AppError(400, "Select one of your active pickup addresses");
  }
  // Saving and comparing quotes do not purchase a shipment. Account KYC and
  // required evidence are enforced again by each live booking handler.
  const status = req.body.submit === true ? "ready" : "draft";
  const encrypted = sealInternational(
    JSON.stringify(data),
    `${req.userId}:order:${id}`,
  );
  let saved;
  if (req.params.id)
    saved = await db.transaction(async (tx) => {
      const current = (await tx.execute(
        sql`SELECT * FROM wowshipping_international_orders
            WHERE id=${id}::uuid AND user_id=${req.userId}::uuid AND status IN ('draft','ready')
            FOR UPDATE`,
      )).rows[0];
      if (!current) return [];
      // An unchanged save should keep the existing quote usable.
      const unchanged = isDeepStrictEqual(
        JSON.parse(openInternational(String(current.encrypted_data), `${req.userId}:order:${id}`)),
        data,
      );
      if (unchanged && current.status === status) return [current];
      return (await tx.execute(
        sql`UPDATE wowshipping_international_orders SET carrier=${data.carrier},status=${status},
            encrypted_data=${unchanged ? current.encrypted_data : encrypted},updated_at=now()
            WHERE id=${id}::uuid RETURNING *`,
      )).rows;
    });
  else
    saved = await rows(
      sql`INSERT INTO wowshipping_international_orders(id,user_id,reference,carrier,status,encrypted_data) VALUES(${id}::uuid,${req.userId}::uuid,${`WOWI-${id.toUpperCase()}`},${data.carrier},${status},${encrypted}) RETURNING *`,
    );
  if (!saved.length) throw new AppError(409, "This order cannot be edited");
  await internationalAudit(req.actorId, req.userId, `save-order-${status}`, id);
  res.status(req.params.id ? 200 : 201).json(serializeOrder(saved[0]));
}
internationalRouter.post("/orders", asyncHandler(saveOrder));
internationalRouter.post("/orders/:id/clone", asyncHandler(async (req, res) => {
  const [source] = await rows(sql`SELECT * FROM wowshipping_international_orders WHERE id=${uuid(req.params.id)}::uuid AND user_id=${req.userId!}::uuid`);
  if (!source) throw new AppError(404, "Order not found");
  const id = randomUUID();
  const data = JSON.parse(openInternational(source.encrypted_data, `${req.userId}:order:${source.id}`));
  const draft = {
    ...data,
    orderId: `WOW-${id.toUpperCase()}`,
    orderDate: new Date().toISOString().slice(0, 10),
    carrier: "unassigned",
  };
  for (const key of ["shipmozo", "skynet", "m5c", "quoteId", "courierId", "serviceId"]) delete draft[key];
  const encrypted = sealInternational(JSON.stringify(draft), `${req.userId}:order:${id}`);
  const [created] = await rows(sql`INSERT INTO wowshipping_international_orders(id,user_id,reference,carrier,status,encrypted_data) VALUES(${id}::uuid,${req.userId!}::uuid,${`WOWI-${id.toUpperCase()}`},'unassigned','draft',${encrypted}) RETURNING *`);
  await internationalAudit(req.actorId!, req.userId!, "clone-order-to-draft", id);
  res.status(201).json(serializeOrder(created));
}));
internationalRouter.post("/orders/bulk/preview", asyncHandler(async (req, res) => {
  res.json({ rows: await previewInternationalBulk(req.userId!, req.body.rows, req.body.courierId) });
}));
internationalRouter.post("/orders/bulk", asyncHandler(async (req, res) => {
  res.status(201).json(await importInternationalBulk(req.userId!, req.actorId!, req.body.batchId, req.body.rows, req.body.courierId));
}));
internationalRouter.post("/calculator", asyncHandler(async (req, res) => {
  res.json(await calculateInternationalRates(req.userId!, req.body));
}));
internationalRouter.put("/orders/:id", asyncHandler(saveOrder));
internationalRouter.delete("/orders/:id", asyncHandler(async (req,res)=>{
 const deleted=await rows(sql`DELETE FROM wowshipping_international_orders WHERE id=${uuid(req.params.id)}::uuid AND user_id=${req.userId!}::uuid AND awb IS NULL AND status IN ('draft','ready','cancelled') RETURNING id`);
 if(!deleted.length)throw new AppError(409,"Only unbooked drafts or cancelled drafts can be deleted. Booked shipment history is retained.");
 await internationalAudit(req.actorId!,req.userId!,"delete-unbooked-order",req.params.id);
 res.json({success:true});
}));
internationalRouter.post(
  "/orders/:id/cancel",
  asyncHandler(async (req, res) => {
    const cancelled = await rows(
      sql`UPDATE wowshipping_international_orders SET status='cancelled',updated_at=now() WHERE id=${uuid(req.params.id)}::uuid AND user_id=${req.userId!}::uuid AND status IN ('draft','ready') RETURNING id`,
    );
    if (!cancelled.length)
      throw new AppError(409, "This order cannot be cancelled here");
    await internationalAudit(
      req.actorId!,
      req.userId!,
      "cancel-order",
      req.params.id,
    );
    res.json({ success: true });
  }),
);
internationalRouter.get(
  "/orders/:id/quote",
  asyncHandler(async (req, res) => {
    if (!demoEnabled())
      throw new AppError(
        503,
        "Demo estimates are disabled. Live courier quotes are not connected.",
      );
    const [order] = await rows(
      sql`SELECT * FROM wowshipping_international_orders WHERE id=${uuid(req.params.id)}::uuid AND user_id=${req.userId!}::uuid`,
    );
    if (!order) throw new AppError(404, "Order not found");
    if (["m5c", "skynet", "shipmozo"].includes(order.carrier))
      throw new AppError(
        409,
        "Use this courier’s live booking section for service selection and quotes.",
      );
    if (
      !(await assignedInternationalCarriers(req.userId!)).includes(
        order.carrier,
      )
    )
      throw new AppError(403, "This courier is no longer assigned");
    const data = validateInternationalOrder(
      JSON.parse(
        openInternational(
          order.encrypted_data,
          `${req.userId}:order:${order.id}`,
        ),
      ),
      true,
    );
    res.json({
      quote: demoQuote(order.carrier, data),
      mode: "demo",
      reference: order.reference,
      requiresConfirmation: true,
    });
  }),
);
internationalRouter.post(
  "/orders/:id/ship",
  asyncHandler(async (req, res) => {
    if (!demoEnabled())
      throw new AppError(
        503,
        "Demo booking is disabled. Live courier booking is not connected.",
      );
    if (req.body.confirmDemo !== true)
      throw new AppError(
        400,
        "Confirm the demo booking before continuing. No courier or payment will be contacted.",
      );
    const result = await db.transaction(async (tx) => {
      const order = (
        (await tx.execute(
          sql`SELECT * FROM wowshipping_international_orders WHERE id=${uuid(req.params.id)}::uuid AND user_id=${req.userId!}::uuid FOR UPDATE`,
        )) as any
      ).rows[0];
      if (!order) throw new AppError(404, "Order not found");
      if (["m5c", "skynet", "shipmozo"].includes(order.carrier))
        throw new AppError(409, "Use the live courier booking section");
      if (order.demo_booking) return order;
      if (order.status !== "ready")
        throw new AppError(
          409,
          "Save a complete order before creating a demo shipment",
        );
      if (
        !(await assignedInternationalCarriers(req.userId!, tx)).includes(
          order.carrier,
        )
      )
        throw new AppError(403, "This courier is no longer assigned");
      const data = validateInternationalOrder(
        JSON.parse(
          openInternational(
            order.encrypted_data,
            `${req.userId}:order:${order.id}`,
          ),
        ),
        true,
      );
      const quote = demoQuote(order.carrier, data);
      const awb = `DEMO-${order.carrier.toUpperCase()}-${order.id.slice(0, 8).toUpperCase()}`;
      const booking = {
        mode: "demo",
        quote,
        awb,
        charged: 0,
        bookedAt: new Date().toISOString(),
      };
      const changed = (
        (await tx.execute(
          sql`UPDATE wowshipping_international_orders SET status='booked',awb=${awb},demo_booking=${JSON.stringify(booking)}::jsonb,updated_at=now() WHERE id=${order.id}::uuid RETURNING *`,
        )) as any
      ).rows[0];
      const stage = DEMO_STAGES[0];
      await tx.execute(
        sql`INSERT INTO wowshipping_international_tracking(order_id,user_id,stage,status,title,description) VALUES(${order.id}::uuid,${req.userId!}::uuid,0,${stage.status},${stage.title},${stage.description})`,
      );
      await tx.execute(
        sql`INSERT INTO wowshipping_international_audit(actor_id,seller_id,action,resource) VALUES(${req.actorId!}::uuid,${req.userId!}::uuid,'demo-booking-no-charge',${order.id})`,
      );
      return changed;
    });
    res.json({
      ...serializeOrder(result),
      mode: "demo",
      message:
        "Demo shipment booked. No courier was contacted and no amount was charged.",
    });
  }),
);
internationalRouter.post(
  "/orders/:id/demo-advance",
  asyncHandler(async (req, res) => {
    if (!demoEnabled()) throw new AppError(403, "Demo controls are disabled");
    await db.transaction(async (tx) => {
      const order = (
        (await tx.execute(
          sql`SELECT * FROM wowshipping_international_orders WHERE id=${uuid(req.params.id)}::uuid AND user_id=${req.userId!}::uuid FOR UPDATE`,
        )) as any
      ).rows[0];
      if (!order || !order.demo_booking)
        throw new AppError(404, "Demo shipment not found");
      if (order.status === "cancelled")
        throw new AppError(409, "This demo shipment was cancelled");
      const current =
        (
          (await tx.execute(
            sql`SELECT max(stage)::int AS stage FROM wowshipping_international_tracking WHERE order_id=${order.id}::uuid`,
          )) as any
        ).rows[0].stage ?? 0;
      const next = DEMO_STAGES[current + 1];
      if (!next)
        throw new AppError(409, "The demo shipment has already been delivered");
      await tx.execute(
        sql`INSERT INTO wowshipping_international_tracking(order_id,user_id,stage,status,title,description) VALUES(${order.id}::uuid,${req.userId!}::uuid,${current + 1},${next.status},${next.title},${next.description})`,
      );
      await tx.execute(
        sql`UPDATE wowshipping_international_orders SET status=${next.status},updated_at=now() WHERE id=${order.id}::uuid`,
      );
    });
    res.json({ success: true, mode: "demo" });
  }),
);
internationalRouter.post(
  "/rates",
  asyncHandler(async (req, res) => {
    if (!demoEnabled())
      throw new AppError(
        503,
        "Demo estimates are disabled. Live courier quotes are not connected.",
      );
    const { country, pincode } = req.body;
    if (
      !/^[A-Z]{2}$/.test(country || "") ||
      country === "IN" ||
      !/^\d{6}$/.test(pincode || "")
    )
      throw new AppError(400, "Enter a pickup pincode and destination country");
    const weight = positiveNumber(req.body.weight, "weight", 0.05, 1000);
    const dims = ["length", "breadth", "height"].map((k) =>
      positiveNumber(req.body[k], k, 0.51, 1000),
    );
    const assigned = await assignedInternationalCarriers(req.userId!);
    const quotes = assigned
      .filter((carrier) => !["m5c", "skynet", "shipmozo"].includes(carrier))
      .map((carrier) =>
        demoQuote(carrier, {
          weight,
          length: dims[0],
          breadth: dims[1],
          height: dims[2],
        }),
      );
    res.json({
      quotes,
      mode: "demo",
      message:
        "Illustrative demo estimates for your assigned couriers. No live courier quote is requested and nothing will be charged.",
    });
  }),
);
internationalRouter.get(
  "/tracking",
  rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: true, legacyHeaders: false }),
  asyncHandler(async (req, res) => {
    const awb = String(req.query.awb || "").trim();
    if (!/^[\w-]{4,100}$/.test(awb))
      throw new AppError(400, "Enter a valid AWB");
    const selected = trackingCarrier(req.query.courier);
    const [order] = await rows(
      sql`SELECT id,reference,carrier,status,awb,demo_booking,updated_at FROM wowshipping_international_orders WHERE user_id=${req.userId!}::uuid AND awb=${awb}`,
    );
    if (!order || (selected && selected !== order.carrier)) {
      if (res.locals.isDemo) throw new AppError(404, "No shipment found for this AWB");
      res.setHeader("Cache-Control", "no-store");
      res.json(await lookupExternalInternationalTracking(awb, selected));
      return;
    }
    const savedTracking = async () => (await rows(sql`SELECT status,title,description,occurred_at
      FROM wowshipping_international_tracking WHERE order_id=${order.id}::uuid
      AND user_id=${req.userId!}::uuid AND fingerprint IS NOT NULL
      ORDER BY occurred_at DESC,id DESC LIMIT 100`)).map((event: any) => ({
        status: event.status,
        title: event.title,
        description: event.description,
        occurred_at: event.occurred_at,
      }));
    const liveOrSaved = async (load: () => Promise<{ status: string; events: any[] }>) => {
      try {
        const live = await load();
        res.json({ order: { ...order, status: live.status || order.status }, events: live.events,
          mode: "live", canAdvance: false, message: "Live courier tracking" });
      } catch (error) {
        const events = await savedTracking();
        if (!events.length) throw error;
        res.json({ order, events, mode: "saved", canAdvance: false,
          message: "Showing the last automatic tracking update. Live courier tracking is temporarily unavailable." });
      }
    };
    if (order.carrier === "shipmozo") {
      const tracking = await shipmozoInternationalTracking(
        req.userId!,
        order.id,
      );
      res.json({
        order: { ...order, status: tracking.current_status || order.status },
        events: (tracking.scan_detail || []).map((s: any) => ({
          status: s.status,
          title: s.status,
          description: s.location,
          occurred_at: shipmozoScanTime(s.date),
        })),
        mode: "live",
        canAdvance: false,
        message: "Live courier tracking",
      });
      return;
    }
    if (order.carrier === "skynet") {
      await liveOrSaved(async () => {
        const result = await skynetOrderTracking(req.userId!, order.id);
        return { status: result.status, events: result.events };
      });
      return;
    }
    if (order.carrier === "m5c") {
      await liveOrSaved(async () => {
        const booking = await m5cBookingFor(req.userId!, order.id);
        const { client } = await m5cAccount(booking.accountCode);
        const data = await client.call("tracking", { Awbno: order.awb });
        return { status: data.trackDetails?.[0]?.Status || order.status,
          events: (data.Event || []).map((e: any) => ({
            title: e.EventDescription, description: e.Location,
            occurred_at: `${String(e.EventDate).slice(0, 10)} ${e.EventTime}`,
          })) };
      });
      return;
    }
    const events = await rows(
      sql`SELECT stage,status,title,description,occurred_at FROM wowshipping_international_tracking WHERE order_id=${order.id}::uuid AND user_id=${req.userId!}::uuid ORDER BY stage DESC`,
    );
    res.setHeader("Cache-Control", "no-store");
    res.json({
      order,
      events,
      mode: order.demo_booking ? "demo" : "unconnected",
      canAdvance:
        !!order.demo_booking &&
        !["delivered", "cancelled"].includes(order.status),
      message: order.demo_booking
        ? "Demo tracking timeline. Use Simulate Next Update to preview the courier event flow. No physical shipment exists."
        : "Live carrier tracking is not connected.",
    });
  }),
);

export function createInternationalAdminRouter(demo = false) {
  const adminInternationalRouter = Router();
  if (demo) {
    adminInternationalRouter.use(requireAuth);
    adminInternationalRouter.use((req, res, next) => {
      if (!res.locals.isDemo) {
        res.status(403).json({ error: "A demo session is required" });
        return;
      }
      void rows(
        sql`SELECT user_id FROM wowshipping_demo_sessions WHERE user_id=${req.userId!}::uuid AND expires_at>now()`,
      )
        .then((sessions) => {
          if (!sessions.length) {
            res.status(403).json({ error: "This demo session has expired" });
            return;
          }
          res.locals.demoSellerId = req.userId;
          next();
        })
        .catch(next);
    });
    adminInternationalRouter.use((req, res, next) => {
      const target = req.path.match(/^\/sellers\/([^/]+)/)?.[1];
      if (target && target !== res.locals.demoSellerId) {
        res
          .status(403)
          .json({ error: "Demo access is restricted to your sample seller" });
        return;
      }
      next();
    });
  } else adminInternationalRouter.use(requireSuperadminAuth);
  if (!demo) {
    adminInternationalRouter.use("/purchase",purchaseRouter);
    adminInternationalRouter.get("/tracking/live",
      rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: true, legacyHeaders: false }),
      asyncHandler(async(req,res)=>{
        const awb=String(req.query.awb||"").trim();
        res.setHeader("Cache-Control", "no-store");
        res.json(await lookupExternalInternationalTracking(awb,trackingCarrier(req.query.courier)));
      }));
    adminInternationalRouter.get("/orders/:id/courier-responses", asyncHandler(async (req, res) => {
      const id = uuid(req.params.id);
      const [order] = await rows(sql`SELECT user_id FROM wowshipping_international_orders WHERE id=${id}::uuid`);
      if (!order) throw new AppError(404, "Order not found");
      await internationalAudit(req.actorId!, order.user_id, "admin-view-courier-responses", id);
      res.setHeader("Cache-Control", "no-store");
      res.json({ responses: await shipmentCourierResponses(id) });
    }));
    adminInternationalRouter.post("/orders/:id/check-shipmozo", asyncHandler(async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.json(await checkPendingShipmozoOrder(uuid(req.params.id), req.actorId!));
    }));
    const calculatorSeller = async (id: unknown) => {
      if (typeof id !== "string") throw new AppError(400, "Select a seller");
      const seller = await db.query.users.findFirst({ where: eq(users.id, uuid(id)) });
      if (!seller?.isActive || seller.role !== "user" || seller.parentUserId)
        throw new AppError(400, "Select an active seller account");
      return seller.id;
    };
    adminInternationalRouter.get("/tracking/resolve",asyncHandler(async(req,res)=>{
      const awb=String(req.query.awb||"").trim();
      if(!/^[\w-]{4,100}$/.test(awb))throw new AppError(400,"Enter a valid AWB");
      const [order]=await rows(sql`SELECT user_id,awb FROM wowshipping_international_orders WHERE awb=${awb} LIMIT 1`);
      if(!order)throw new AppError(404,"No international shipment found for this AWB");
      res.json({sellerId:order.user_id,awb:order.awb});
    }));
    adminInternationalRouter.post("/calculator", asyncHandler(async (req, res) => {
      res.json(await calculateInternationalRates(await calculatorSeller(req.body.sellerId), req.body));
    }));
    adminInternationalRouter.post("/orders/bulk/preview", asyncHandler(async (req, res) => {
      res.json({ rows: await previewInternationalBulk(await calculatorSeller(req.body.sellerId), req.body.rows, req.body.courierId) });
    }));
    adminInternationalRouter.post("/orders/bulk", asyncHandler(async (req, res) => {
      res.status(201).json(await importInternationalBulk(await calculatorSeller(req.body.sellerId), req.actorId!, req.body.batchId, req.body.rows, req.body.courierId));
    }));
    adminInternationalRouter.get("/orders/bulk/options", asyncHandler(async (req, res) => {
      const sellerId = await calculatorSeller(req.query.sellerId);
      const seller = await db.query.users.findFirst({ where: eq(users.id, sellerId) });
      res.json({ couriers: (await sellerRateCardCouriers(sellerId, seller?.plan || "basic", [])).filter(c => c.shippingType === "international") });
    }));
    adminInternationalRouter.post(
      "/pricing/manual",
      asyncHandler(async () => {
        throw new AppError(
          410,
          "Use Add Courier and set its margin percentage. Manual country/weight pricing is retired.",
        );
      }),
    );
    adminInternationalRouter.post(
      "/pricing/couriers",
      asyncHandler(async (req, res) => {
        const catalog = await internationalPricingCatalog();
        if (!catalog.some((c) => c.id === req.body.courierId))
          throw new AppError(400, "Select a configured international courier");
        const result = await addInternationalPlanCourier(
          req.body.plan,
          req.body.courierId,
        );
        await internationalAudit(
          req.actorId!,
          req.actorId!,
          "international-plan-add-courier",
          `${req.body.plan}:${req.body.courierId}`,
        );
        res.json(result);
      }),
    );
    adminInternationalRouter.delete(
      "/pricing/couriers/:courierId",
      asyncHandler(async (req, res) => {
        const result = await removeInternationalPlanCourier(
          String(req.query.plan || ""),
          req.params.courierId,
        );
        await internationalAudit(
          req.actorId!,
          req.actorId!,
          "international-plan-remove-courier",
          `${req.query.plan}:${req.params.courierId}`,
        );
        res.json(result);
      }),
    );
    adminInternationalRouter.get(
      "/pricing",
      asyncHandler(async (req, res) => {
        const plan = String(req.query.plan || "");
        if (!/^[a-z0-9-]{1,64}$/.test(plan))
          throw new AppError(400, "Select a pricing plan");
        const selected = (
          await rows(
            sql`SELECT slug,name,is_active FROM plans WHERE slug=${plan}`,
          )
        )[0];
        if (!selected) throw new AppError(404, "Pricing plan not found");
        res.setHeader("Cache-Control", "no-store");
        const catalog = await internationalPricingCatalog();
        const added = await rows(
          sql`SELECT r.courier_id,r.markup_percent,r.revision,p.revision AS card,p.config->>'from' AS start_date,p.config->>'until' AS end_date FROM wowshipping_international_plan_couriers r LEFT JOIN wow_purchase_cards p USING(courier_id) WHERE r.plan_slug=${plan}`,
        );
        const addedMap = new Map(added.map((r) => [r.courier_id, r]));
        res.json({
          plan: selected,
          catalog,
          couriers: catalog
            .filter((c) => addedMap.has(c.id))
            .map((c) => ({
              ...c,
              hasCard: !!addedMap.get(c.id)!.card,
              start:addedMap.get(c.id)!.start_date,end:addedMap.get(c.id)!.end_date,
              percent:
                addedMap.get(c.id)!.markup_percent === null
                  ? null
                  : Number(addedMap.get(c.id)!.markup_percent),
            })),
        });
      }),
    );
    adminInternationalRouter.put(
      "/pricing/:carrier",
      asyncHandler(async (req, res) => {
        const policy = await setInternationalMarkup(
          req.params.carrier,
          req.body.percent,
          req.body.plan,
          req.body.courierId,
        );
        await internationalAudit(
          req.actorId!,
          req.actorId!,
          "international-markup-updated",
          req.params.carrier,
        );
        res.json(policy);
      }),
    );
  }
  if (!demo)
    adminInternationalRouter.post(
      "/demo-account",
      asyncHandler(async (req, res) => {
        res.json(
          await createDemoSellerAccount(req.body.identifier, req.body.password),
        );
      }),
    );
  adminInternationalRouter.get(
    "/",
    asyncHandler(async (_req, res) => {
      const scope = res.locals.demoSellerId || null;
      const sellers = await rows(
        sql`SELECT id,name,email,seller_code FROM users WHERE role='user' AND parent_user_id IS NULL AND (${scope}::uuid IS NULL OR id=${scope}::uuid) ORDER BY created_at DESC LIMIT 1000`,
      );
      const orders = await rows(
        sql`SELECT o.*, c.selling_price AS international_selling_price, c.status AS international_billing_status
            FROM wowshipping_international_orders o
            LEFT JOIN wowshipping_international_charges c ON c.order_id=o.id
            WHERE (${scope}::uuid IS NULL OR o.user_id=${scope}::uuid)
            ORDER BY o.created_at DESC LIMIT 1000`,
      );
      const profiles = await rows(
        sql`SELECT user_id,section,status,review_note,revision,updated_at FROM wowshipping_international_profiles WHERE section IN ('kyc','bank') AND (${scope}::uuid IS NULL OR user_id=${scope}::uuid) ORDER BY updated_at DESC`,
      );
      res.setHeader("Cache-Control", "no-store");
      const displayOrders = await withCurrentCourierDisplay(orders.map(serializeOrder));
      res.json({ sellers, orders: displayOrders.map((order, index) => ({...order,user_id:orders[index].user_id,courier_name:order.courierName})), profiles });
    }),
  );
  adminInternationalRouter.get(
    "/sellers/:id",
    asyncHandler(async (req, res) => {
      const id = uuid(req.params.id);
      const profiles = await rows(
        sql`SELECT * FROM wowshipping_international_profiles WHERE user_id=${id}::uuid`,
      );
      const documents = await rows(
        sql`SELECT id,kind,name,mime,size FROM wowshipping_international_documents WHERE user_id=${id}::uuid`,
      );
      const rates = await rows(
        sql`SELECT * FROM wowshipping_international_rates WHERE user_id=${id}::uuid`,
      );
      await internationalAudit(req.actorId!, id, "admin-view-compliance", id);
      res.setHeader("Cache-Control", "no-store");
      res.json({
        carriers: await assignedInternationalCarriers(id),
        profiles: profiles.map((p) => ({
          section: p.section,
          status: p.status,
          revision: p.revision,
          data: JSON.parse(
            openInternational(p.encrypted_data, `${id}:${p.section}`),
          ),
        })),
        documents,
        rates,
      });
    }),
  );
  adminInternationalRouter.get(
    "/orders/:id",
    asyncHandler(async (req, res) => {
      const [order] = await rows(
        sql`SELECT * FROM wowshipping_international_orders WHERE id=${uuid(req.params.id)}::uuid AND (${res.locals.demoSellerId || null}::uuid IS NULL OR user_id=${res.locals.demoSellerId || null}::uuid)`,
      );
      if (!order) throw new AppError(404, "Order not found");
      const data = serializeOrder(order);
      const pickup = data.data.pickupAddressId
        ? await db.query.pickupAddresses.findFirst({
            where: eq(pickupAddresses.id, data.data.pickupAddressId),
          })
        : null;
      const docs = await rows(
        sql`SELECT id,kind,name,mime,size FROM wowshipping_international_documents WHERE user_id=${order.user_id}::uuid`,
      );
      const [profile] = await rows(
        sql`SELECT * FROM wowshipping_international_profiles WHERE user_id=${order.user_id}::uuid AND section='kyc'`,
      );
      const review = await rows(
        sql`SELECT value FROM platform_settings WHERE key=${`international.clearance.${order.id}`}`,
      );
      let snapshot: any = null;
      let pickupSnapshot: any = null;
      if (order.carrier === "skynet" && order.awb) {
        const booking = await skynetBookingFor(order.user_id, order.id);
        snapshot = booking.exporterSnapshot || null;
        pickupSnapshot = booking.pickupSnapshot || null;
      }
      if (order.carrier === "shipmozo" && order.awb) {
        const booking = await shipmozoBookingFor(order.user_id, order.id);
        snapshot = booking.exporterSnapshot || null;
        pickupSnapshot = booking.pickupSnapshot || null;
      }
      if (order.carrier === "m5c" && order.awb) {
        const booking = await m5cBookingFor(order.user_id, order.id);
        snapshot = booking.exporterSnapshot || null;
        pickupSnapshot = booking.pickupSnapshot || null;
      }

      await internationalAudit(
        req.actorId!,
        order.user_id,
        "admin-view-shipment",
        order.id,
      );
      res.setHeader("Cache-Control", "no-store");
      res.json({
        ...data,
        userId: order.user_id,
        pricing: demo
          ? null
          : await internationalOrderPricing(order.id, order.carrier),
        documents: docs.filter((d) =>
          (data.data.documentIds || []).includes(d.id),
        ),
        exporter:
          snapshot ||
          (profile
            ? JSON.parse(
                openInternational(
                  profile.encrypted_data,
                  `${order.user_id}:kyc`,
                ),
              )
            : null),
        review: review[0]?.value || null,
        pickup: pickupSnapshot || pickup,
        fingerprint: profile
          ? clearanceFingerprint(order, profile, pickup)
          : null,
      });
    }),
  );
  if (!demo)
    adminInternationalRouter.post(
      "/orders/:id/reconcile-skynet",
      asyncHandler(async (req, res) => {
        res.json(
          await reconcileSkynetBooking(uuid(req.params.id), req.actorId!),
        );
      }),
    );
  if (!demo)
    adminInternationalRouter.put(
      "/orders/:id/clearance",
      asyncHandler(async (req, res) => {
        if (
          !["approved", "rejected"].includes(req.body.status) ||
          typeof req.body.note !== "string" ||
          req.body.note.trim().length < 10 ||
          req.body.note.length > 2000
        )
          throw new AppError(
            400,
            "Select review status and record carrier clearance instructions (10-2000 characters)",
          );
        const [order] = await rows(
          sql`SELECT * FROM wowshipping_international_orders WHERE id=${uuid(req.params.id)}::uuid`,
        );
        if (!order || !["draft", "ready"].includes(order.status))
          throw new AppError(409, "Only an unbooked shipment can be reviewed");
        const data = serializeOrder(order).data;
        let state: any;
        if (req.body.status === "approved")
          state = await internationalReadiness(
            order.user_id,
            validateInternationalOrder(data, true),
          );
        else {
          const [profile] = await rows(
            sql`SELECT * FROM wowshipping_international_profiles WHERE user_id=${order.user_id}::uuid AND section='kyc'`,
          );
          if (!profile) throw new AppError(409, "Exporter profile unavailable");
          const pickup = data.pickupAddressId
            ? await db.query.pickupAddresses.findFirst({
                where: eq(pickupAddresses.id, data.pickupAddressId),
              })
            : null;
          state = { profile, pickup };
        }
        const fingerprint = clearanceFingerprint(
          order,
          state.profile,
          state.pickup,
        );
        if (req.body.fingerprint !== fingerprint)
          throw new AppError(
            409,
            "Order or exporter changed. Reload and review again",
          );
        const value = {
          status: req.body.status,
          note: req.body.note.trim(),
          fingerprint,
          reviewerId: req.actorId!,
          reviewedAt: new Date().toISOString(),
        };
        await db.execute(
          sql`INSERT INTO platform_settings(key,value) VALUES(${`international.clearance.${order.id}`},${JSON.stringify(value)}::jsonb) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=now()`,
        );
        await internationalAudit(
          req.actorId!,
          order.user_id,
          `clearance-${req.body.status}`,
          order.id,
        );
        res.json(value);
      }),
    );
  adminInternationalRouter.get(
    "/documents/:id",
    asyncHandler(async (req, res) => {
      const [doc] = await rows(
        sql`SELECT * FROM wowshipping_international_documents WHERE id=${uuid(req.params.id)}::uuid AND (${res.locals.demoSellerId || null}::uuid IS NULL OR user_id=${res.locals.demoSellerId || null}::uuid)`,
      );
      if (!doc) throw new AppError(404, "Document not found");
      await internationalAudit(
        req.actorId!,
        doc.user_id,
        "admin-download-document",
        doc.id,
      );
      res.set({
        "Content-Type": doc.mime,
        "Content-Disposition": `attachment; filename="${doc.name.replace(/[^a-zA-Z0-9._-]/g, "_")}"`,
        "Cache-Control": "no-store",
      });
      res.send(await readInternationalDocument(doc));
    }),
  );
  adminInternationalRouter.put(
    "/sellers/:id/carriers",
    asyncHandler(async (req, res) => {
      const id = uuid(req.params.id);
      const carriers = req.body.carriers;
      if (
        !Array.isArray(carriers) ||
        carriers.some((c) => !INTERNATIONAL_CARRIERS.includes(c)) ||
        new Set(carriers).size !== carriers.length
      )
        throw new AppError(400, "Invalid carrier assignment");
      await db.execute(
        sql`INSERT INTO wowshipping_international_assignments(user_id,carriers) VALUES(${id}::uuid,${JSON.stringify(carriers)}::jsonb) ON CONFLICT(user_id) DO UPDATE SET carriers=excluded.carriers,updated_at=now()`,
      );
      await internationalAudit(req.actorId!, id, "admin-assign-carriers", id);
      res.json({ success: true });
    }),
  );
  adminInternationalRouter.put(
    "/sellers/:id/review/:section",
    asyncHandler(async (req, res) => {
      const id = uuid(req.params.id);
      const section = req.params.section;
      if (
        !["kyc", "bank"].includes(section) ||
        !["approved", "rejected"].includes(req.body.status) ||
        !Number.isInteger(req.body.revision)
      )
        throw new AppError(400, "Invalid review");
      const note = String(req.body.note || "")
        .trim()
        .slice(0, 1000);
      if (req.body.status === "rejected" && !note)
        throw new AppError(400, "Add a rejection reason");
      const changed = await rows(
        sql`UPDATE wowshipping_international_profiles SET status=${req.body.status},review_note=${note},revision=revision+1,updated_at=now() WHERE user_id=${id}::uuid AND section=${section} AND status='pending' AND revision=${req.body.revision}::int RETURNING revision`,
      );
      if (!changed.length)
        throw new AppError(
          409,
          "This submission changed or is not awaiting review",
        );
      await internationalAudit(
        req.actorId!,
        id,
        `admin-review-${section}-${req.body.status}`,
        section,
      );
      res.json({ success: true });
    }),
  );
  adminInternationalRouter.post(
    "/sellers/:id/rates",
    asyncHandler(async (req, res) => {
      if (!demo)
        throw new AppError(
          410,
          "International pricing is managed by plan under Rate Card > International Pricing.",
        );
      const seller = uuid(req.params.id);
      const v = req.body;
      if (
        !INTERNATIONAL_CARRIERS.includes(v.carrier) ||
        !/^[A-Z]{2}$/.test(v.country || "") ||
        v.country === "IN" ||
        typeof v.service !== "string" ||
        !v.service.trim() ||
        v.service.length > 100
      )
        throw new AppError(400, "Complete carrier, destination and service");
      const baseWeight = positiveNumber(
          v.baseWeight,
          "base weight",
          0.05,
          1000,
        ),
        basePrice = positiveNumber(v.basePrice, "base price", 0.01, 10000000),
        stepWeight = positiveNumber(
          v.stepWeight,
          "weight increment",
          0.01,
          1000,
        ),
        stepPrice = positiveNumber(v.stepPrice, "increment price", 0, 10000000),
        maxWeight = positiveNumber(
          v.maxWeight,
          "maximum weight",
          baseWeight,
          1000,
        );
      await db.execute(
        sql`INSERT INTO wowshipping_international_rates(id,user_id,carrier,country,service,base_weight,base_price,step_weight,step_price,max_weight,transit_days) VALUES(${randomUUID()}::uuid,${seller}::uuid,${v.carrier},${v.country},${v.service.trim()},${baseWeight},${basePrice},${stepWeight},${stepPrice},${maxWeight},${String(v.transitDays || "").slice(0, 100)}) ON CONFLICT(user_id,carrier,country,service) DO UPDATE SET base_weight=excluded.base_weight,base_price=excluded.base_price,step_weight=excluded.step_weight,step_price=excluded.step_price,max_weight=excluded.max_weight,transit_days=excluded.transit_days,updated_at=now()`,
      );
      await internationalAudit(
        req.actorId!,
        seller,
        "admin-set-rate",
        `${v.carrier}:${v.country}:${v.service}`,
      );
      res.json({ success: true });
    }),
  );

  return adminInternationalRouter;
}
export const adminInternationalRouter = createInternationalAdminRouter();
export const demoInternationalAdminRouter =
  createInternationalAdminRouter(true);
