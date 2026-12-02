import { Router } from "express";
import { randomUUID } from "node:crypto";
import PDFDocument from "pdfkit";
import { sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { requireAuth } from "../middleware/auth.js";
import { sealInternational } from "../services/international.js";
import rateLimit from "express-rate-limit";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { AppError } from "../utils/AppError.js";
import {
  DEMO_COOKIE,
  DEMO_PARTITIONED_COOKIE,
  setDemoCookie,
  demoEnabled,
  demoSessionResponse,
  findDemoSession,
  isDemoSeller,
  newDemoSession,
} from "../services/internationalDemo.js";
const router = Router();
router.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  if (!demoEnabled()) {
    res.status(404).json({ error: "Demo access is disabled" });
    return;
  }
  next();
});
router.post(
  "/session",
  (req, res, next) => {
    void findDemoSession(
      req.cookies?.[DEMO_COOKIE] || req.cookies?.[DEMO_PARTITIONED_COOKIE],
    )
      .then((id) => {
        res.locals.demoId = id;
        next();
      })
      .catch(next);
  },
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (_req, res) => !!res.locals.demoId,
    message: { error: "Too many demo sessions. Please try again later." },
  }),
  asyncHandler(async (req, res) => {
    let id = res.locals.demoId as string | undefined;
    if (!id) {
      const created = await newDemoSession();
      id = created.userId;
      setDemoCookie(res, created.session);
    }
    if (!id) throw new AppError(500, "Unable to create demo session");
    res.json(await demoSessionResponse(id));
  }),
);
router.post("/logout", (_req, res) => {
  res.clearCookie(DEMO_COOKIE, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
    path: "/api/demo",
  });
  if (process.env.NODE_ENV === "production")
    res.clearCookie(DEMO_PARTITIONED_COOKIE, {
      httpOnly: true,
      secure: true,
      sameSite: "none",
      partitioned: true,
      path: "/api/demo",
    });
  res.json({ success: true });
});
router.post(
  "/sample-kyc",
  requireAuth,
  asyncHandler(async (req, res) => {
    if (!res.locals.isDemo)
      throw new AppError(
        403,
        "Sample KYC is restricted to isolated demo accounts",
      );
    if (!(await isDemoSeller(req.userId!)))
      throw new AppError(
        403,
        "This demo session has expired. Open a new demo from the sign-in page.",
      );
    const data = {
      organisationType: "Company",
      companyName: "WOW Demo Exports",
      iec: "ABCDE1234F",
      adCode: "12345678901234",
      pan: "ABCDE1234F",
      documentType: "Company Registration",
      documentNumber: "DEMO-NOT-A-REAL-IDENTIFIER",
      termsAccepted: true,
    };
    const docs: Array<{
      id: string;
      kind: string;
      encrypted: string;
      size: number;
    }> = [];
    for (const kind of ["pan", "identity", "signature", "iec", "adCode"]) {
      const id = randomUUID();
      const pdf = new PDFDocument({ size: "A4", margin: 50 });
      const chunks: Buffer[] = [];
      const finished = new Promise<Buffer>((resolve, reject) => {
        pdf.on("data", (c) => chunks.push(c));
        pdf.on("end", () => resolve(Buffer.concat(chunks)));
        pdf.on("error", reject);
      });
      pdf.fontSize(24).text("WOW Shippings Demo");
      pdf
        .moveDown()
        .fontSize(15)
        .text("SAMPLE UPLOAD - NOT AN IDENTITY DOCUMENT");
      pdf
        .moveDown()
        .fontSize(12)
        .text(
          `Document category: ${kind}\n\nThis is a placeholder for demonstrating the document upload and review workflow. It does not represent any real person, tax registration, bank, licence or signature. It is not valid for verification or shipping.`,
        );
      pdf.end();
      const file = await finished;
      docs.push({
        id,
        kind,
        encrypted: sealInternational(
          file.toString("base64"),
          `${req.userId}:document:${id}`,
        ),
        size: file.length,
      });
    }
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${req.userId!},0))`,
      );
      const existing = (
        (await tx.execute(
          sql`SELECT id FROM wowshipping_international_documents WHERE user_id=${req.userId!}::uuid AND name LIKE 'DEMO-SAMPLE-%' LIMIT 1`,
        )) as any
      ).rows.length;
      if (!existing)
        for (const d of docs)
          await tx.execute(
            sql`INSERT INTO wowshipping_international_documents(id,user_id,kind,name,mime,size,encrypted_data) VALUES(${d.id}::uuid,${req.userId!}::uuid,${d.kind},${`DEMO-SAMPLE-${d.kind}.pdf`},'application/pdf',${d.size},${d.encrypted})`,
          );
      await tx.execute(
        sql`INSERT INTO wowshipping_international_profiles(user_id,section,encrypted_data,status) VALUES(${req.userId!}::uuid,'kyc',${sealInternational(JSON.stringify(data), `${req.userId}:kyc`)},'pending') ON CONFLICT(user_id,section) DO UPDATE SET encrypted_data=excluded.encrypted_data,status='pending',revision=wowshipping_international_profiles.revision+1,review_note='',updated_at=now()`,
      );
    });
    res.json({
      success: true,
      mode: "demo",
      message:
        "Sample KYC submitted for demo review. These are placeholder documents, not identity documents.",
    });
  }),
);
export default router;
