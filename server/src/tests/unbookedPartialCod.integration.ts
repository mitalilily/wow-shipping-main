// Empty schema clones only. Runs the actual repair CLI against fixtures;
// no seller records, courier calls, storage uploads or real money changes.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import pg from "pg";
import { sql, eq } from "drizzle-orm";
import { connectDB, db, disconnectDB } from "../config/db.js";
import { users, orders, storeOrders, storeIntegrations } from "../db/schema.js";

if (process.env.PARTIAL_COD_QA !== "1") throw new Error("Run with PARTIAL_COD_QA=1");
const originalUrl = process.env.DATABASE_URL!;
const client = new pg.Client({ connectionString: originalUrl.replace(/([?&])sslmode=[^&]*/g, "$1").replace(/[?&]$/, ""), ssl: false });
const schema = `qa_partial_cod_${randomUUID().replaceAll("-", "")}`;
assert.match(schema, /^qa_partial_cod_[a-f0-9]{32}$/);
try {
  await client.connect(); await client.query(`CREATE SCHEMA ${schema}`);
  for (const { tablename } of (await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public'")).rows) {
    assert.match(tablename, /^[a-z_0-9]+$/i);
    await client.query(`CREATE TABLE ${schema}."${tablename}" (LIKE public."${tablename}" INCLUDING ALL)`);
  }
  const url = new URL(originalUrl); url.searchParams.set("options", `-csearch_path=${schema},public`); process.env.DATABASE_URL = url.toString();
  await connectDB();
  const seller = randomUUID(), integration = randomUUID();
  await db.insert(users).values({ id: seller, role: "user" });
  await db.insert(storeIntegrations).values({ id: integration, userId: seller, platform: "shopify", name: "QA", storeUrl: "https://qa-partial.myshopify.com" });
  const seed = async (ref: string, extra: Record<string, any> = {}, storeExtra: Record<string, any> = {}) => {
    const [order] = await db.insert(orders).values({ userId: seller, orderId: ref, status: "ready_to_ship", paymentMode: "cod", declaredValue: "899", codAmount: "899", items: [], metadata: { audit: "keep" }, ...extra }).returning();
    await db.insert(storeOrders).values({ userId: seller, integrationId: integration, platform: "shopify", orderId: order.id, externalOrderId: ref, financialStatus: "partially_paid",
      normalized: { paymentStatus: "partially_paid", totalAmount: 899, collectableAmount: 850, ...storeExtra } });
    return order;
  };
  const eligible = await seed("QA-ELIGIBLE");
  const booked = await seed("QA-BOOKED", { status: "booked", awb: "QA-AWB" });
  const deleted = await seed("QA-DELETED", { deletedAt: new Date() });
  const edited = await seed("QA-EDITED", { metadata: { financialSnapshot: { total: 899, cod: 800 } }, codAmount: "800" });
  const missing = await seed("QA-MISSING", {}, { collectableAmount: null });
  const pending = await seed("QA-PENDING");
  await db.execute(sql`INSERT INTO booking_attempts(booking_key,user_id,draft_order_id,seller_order_id,status,provider_order_id) VALUES(${`draft:${pending.id}`},${seller},${pending.id},${pending.orderId},'awb_pending','QA-REMOTE')`);
  const read = async (id: string) => (await db.select().from(orders).where(eq(orders.id, id)))[0];
  const execute = async (apply = false) => {
    const { stdout } = await promisify(execFile)(process.execPath, ["dist/scripts/backfillUnbookedPartialCod.js", ...(apply ? ["--apply"] : [])], { env: process.env, maxBuffer: 1024 * 1024 });
    return JSON.parse(stdout.trim().split("\n").at(-1)!);
  };
  assert.equal((await execute()).changed, 1); assert.equal((await read(eligible.id)).codAmount, "899.00");
  const applied = await execute(true); assert.equal(applied.changed, 1); assert.equal(applied.skipped.provider_attempt_requires_review, 1);
  const fixed = await read(eligible.id); assert.equal(Number(fixed.codAmount), 850); assert.equal(Number(fixed.declaredValue), 899);
  assert.equal((fixed.metadata as any).partialCodSnapshot.paid, 49); assert.equal((fixed.metadata as any).audit, "keep");
  assert.equal((fixed.metadata as any).partialCodBackfillOriginal.codAmount, "899.00");
  assert.equal((await execute(true)).changed, 0);
  for (const unchanged of [booked, deleted, edited, missing, pending]) assert.deepEqual(await read(unchanged.id), unchanged);
  assert.equal(Number((await db.execute(sql`SELECT count(*) AS n FROM wallet_transactions`)).rows[0].n), 0);
  console.log("PASS: actual backfill CLI dry-run/apply/idempotence, exact split, original audit, booked/deleted/edited/missing/pending exclusions, zero wallet changes");
  const manual = await seed("QA-MANUAL-DECIMAL", { declaredValue: "1228.48", codAmount: "1126.72", metadata: { audit: "manual" } });
  const runCollectable = async (apply = false) => {
    const { stdout } = await promisify(execFile)(process.execPath, ["dist/scripts/backfillCollectableCod.js", ...(apply ? ["--apply"] : [])], { env: process.env, maxBuffer: 1024 * 1024 });
    return JSON.parse(stdout.trim().split("\n").at(-1)!);
  };
  assert.ok((await runCollectable()).changed >= 1); assert.equal(((await read(manual.id)).metadata as any)?.localPaymentSnapshot, undefined);
  const collectable = await runCollectable(true); assert.ok(collectable.changed >= 1);
  const saved = await read(manual.id); assert.equal(Number(saved.declaredValue), 1228.48); assert.equal(Number(saved.codAmount), 1126.72);
  assert.equal((saved.metadata as any).financialSnapshot.paid, 101.76); assert.equal((saved.metadata as any).audit, "manual");
  assert.equal((await runCollectable(true)).changed, 0);
  assert.deepEqual(await read(booked.id), booked); assert.deepEqual(await read(deleted.id), deleted); assert.deepEqual(await read(pending.id), pending);
  assert.equal(Number((await db.execute(sql`SELECT count(*) AS n FROM wallet_transactions`)).rows[0].n), 0);
  console.log("PASS: collectable-COD backfill CLI dry-run/apply/idempotence stores original invoice and arbitrary decimal advance, skips pending/booked/deleted, zero wallet changes");
} finally {
  await disconnectDB();
  await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await client.end();
  process.env.DATABASE_URL = originalUrl;
}
