// Explicit opt-in integration QA: isolated, empty PostgreSQL schema; no seller
// records are copied or changed. Only its own test images/schema are removed.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import express from "express";
import type { Server } from "node:http";
import { connectDB, disconnectDB } from "../config/db.js";
import { sellerWeightManagementRouter, adminWeightManagementRouter } from "../routes/weightManagement.js";
import { signAccessToken } from "../services/auth.js";
import { UserRole } from "../models/User.js";
import { deleteDocument } from "../services/storage.js";
import { evidenceCategories } from "../services/weightEvidenceValidation.js";

if (process.env.WEIGHT_EVIDENCE_QA !== "1") throw new Error("Run with WEIGHT_EVIDENCE_QA=1");
const originalUrl = process.env.DATABASE_URL!;
const adminDb = new pg.Client({ connectionString: originalUrl.replace(/([?&])sslmode=[^&]*/g, "$1").replace(/[?&]$/, ""), ssl: false });
const schema = `qa_weight_evidence_${randomUUID().replaceAll("-", "")}`;
assert.match(schema, /^qa_weight_evidence_[a-f0-9]{32}$/);
const seller = randomUUID(), otherSeller = randomUUID(), admin = randomUUID(), staff = randomUUID(), discrepancy = randomUUID(), freeze = randomUUID();
let server: Server | undefined;
const keys = new Set<string>();
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64");
const details = { productCategory: "QA", productUrl: "https://example.com/product", dimensions: { length: 30, width: 20, height: 10 }, actualWeight: 0.5, chargeableWeight: 999 };
try {
  await adminDb.connect();
  await adminDb.query(`CREATE SCHEMA ${schema}`);
  for (const table of ["users", "weight_discrepancies", "weight_freezes", "weight_discrepancy_history", "wallets", "wallet_transactions"]) await adminDb.query(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL)`);
  await adminDb.query(`INSERT INTO ${schema}.users (id, role, is_active) VALUES ($1,'user',true),($2,'user',true),($3,'superadmin',true),($4,'admin',true)`, [seller, otherSeller, admin, staff]);
  await adminDb.query(`INSERT INTO ${schema}.weight_discrepancies (id,user_id,awb,order_number,status,excess_charge,metadata) VALUES ($1,$2,'QA-AWB','QA-ORDER','dispute_raised',123,'{"bookingAudit":"preserve"}')`, [discrepancy, seller]);
  await adminDb.query(`INSERT INTO ${schema}.weight_freezes (id,user_id,product_id,status,metadata) VALUES ($1,$2,'QA-ORDER','request_accepted','{"bookingAudit":"preserve"}')`, [freeze, seller]);
  const testUrl = new URL(originalUrl);
  testUrl.searchParams.set("options", `-csearch_path=${schema},public`);
  process.env.DATABASE_URL = testUrl.toString();
  await connectDB();
  const app = express();
  app.use("/api/weight-management", sellerWeightManagementRouter);
  app.use("/api/admin/weight-management", adminWeightManagementRouter);
  app.use((err: { status?: number; message?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => res.status(err.status ?? 500).json({ error: err.message }));
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const tokens = { seller: signAccessToken(seller, UserRole.USER), other: signAccessToken(otherSeller, UserRole.USER), admin: signAccessToken(admin, UserRole.SUPERADMIN), staff: signAccessToken(staff, UserRole.ADMIN) };
  const post = async (kind: "discrepancies" | "freezes", id: string, who: keyof typeof tokens, submissionId = randomUUID(), categories: readonly string[] = evidenceCategories, customDetails = details, badImage = false) => {
    const form = new FormData(); form.set("submissionId", submissionId); form.set("details", JSON.stringify(customDetails));
    for (const category of categories) form.append(category, new Blob([badImage ? Buffer.from("<svg/>") : png], { type: "image/png" }), "test.png");
    const response = await fetch(`${origin}/api/${who === "admin" || who === "staff" ? "admin/" : ""}weight-management/${kind}/${id}/evidence-package`, { method: "POST", headers: { Authorization: `Bearer ${tokens[who]}` }, body: form });
    const body = await response.json() as any;
    for (const key of body.record?.evidenceKeys ?? []) keys.add(key);
    return { response, body };
  };
  const submissionId = randomUUID();
  const first = await post("discrepancies", discrepancy, "seller", submissionId);
  assert.equal(first.response.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.record.status, "dispute_raised"); assert.equal(Number(first.body.record.excessCharge), 123);
  assert.equal(first.body.record.metadata.bookingAudit, "preserve");
  assert.equal(first.body.record.metadata.evidenceSubmissions[0].details.chargeableWeight, 1.2);
  assert.equal(first.body.record.evidenceKeys.length, 7);
  const replay = await post("discrepancies", discrepancy, "seller", submissionId);
  assert.equal(replay.body.record.evidenceKeys.length, 7); assert.equal(replay.body.record.metadata.evidenceSubmissions.length, 1);
  await Promise.all([post("discrepancies", discrepancy, "seller", randomUUID(), ["scale"]), post("discrepancies", discrepancy, "admin", randomUUID(), ["package_label"])]).then((results) => results.forEach((r) => assert.equal(r.response.status, 200, JSON.stringify(r.body))));
  const row = (await adminDb.query(`SELECT * FROM ${schema}.weight_discrepancies WHERE id=$1`, [discrepancy])).rows[0];
  assert.equal(row.evidence_keys.length, 9); assert.equal(row.metadata.evidenceSubmissions.length, 3);
  assert.deepEqual(new Set(row.metadata.evidenceSubmissions.map((s: any) => s.actorRole)), new Set(["seller", "admin"]));
  assert.equal((await post("discrepancies", discrepancy, "other")).response.status, 404);
  assert.equal((await post("discrepancies", discrepancy, "staff")).response.status, 403);
  assert.equal((await post("discrepancies", discrepancy, "seller", randomUUID(), ["scale"], { ...details, actualWeight: -1 })).response.status, 400);
  assert.equal((await post("discrepancies", discrepancy, "seller", randomUUID(), ["scale"], details, true)).response.status, 400);
  for (const who of ["seller", "admin"] as const) {
    const result = await post("freezes", freeze, who, randomUUID(), ["scale"]);
    assert.equal(result.response.status, 200, JSON.stringify(result.body)); assert.equal(result.body.record.status, "request_accepted");
  }
  for (const who of ["seller", "admin"] as const) {
    const form = new FormData(); form.append("category", "scale"); form.append("image", new Blob([png], { type: "image/png" }), "test.png");
    const response = await fetch(`${origin}/api/${who === "admin" ? "admin/" : ""}weight-management/freezes/${freeze}/evidence`, { method: "POST", headers: { Authorization: `Bearer ${tokens[who]}` }, body: form });
    assert.equal(response.status, 200);
    const body = await response.json() as any;
    for (const key of body.freeze.evidenceKeys) keys.add(key);
    const attachment = body.freeze.metadata.evidenceAttachments.at(-1);
    assert.equal(attachment.actorRole, who); assert.equal(attachment.actorId, who === "admin" ? admin : seller);
    assert.equal(body.freeze.status, "request_accepted");
    assert.equal(body.freeze.metadata.bookingAudit, "preserve");
    assert.equal(body.freeze.metadata.evidenceSubmissions.length, 2);
  }
  const key = first.body.record.evidenceKeys[0];
  for (const [who, expected] of [["seller", 200], ["other", 403], ["admin", 200]] as const) {
    const response = await fetch(`${origin}/api/${who === "admin" ? "admin/" : ""}weight-management/evidence?key=${encodeURIComponent(key)}`, { headers: { Authorization: `Bearer ${tokens[who]}` } });
    assert.equal(response.status, expected);
    if (expected === 200) assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
  }
  assert.equal((await adminDb.query(`SELECT count(*) FROM ${schema}.wallet_transactions`)).rows[0].count, "0");
  console.log("PASS: seven categorized images, authenticated download, seller isolation, admin permission, replay, concurrent submissions, preserved status/pricing/metadata, invalid images/measurements, both freeze roles, zero wallet transactions");
} finally {
  server?.close();
  await Promise.allSettled([...keys].map((key) => deleteDocument(key)));
  await disconnectDB();
  await adminDb.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await adminDb.end();
  process.env.DATABASE_URL = originalUrl;
}
