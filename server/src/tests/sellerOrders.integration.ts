// Disposable schema only. Real HTTP/auth/controllers/SQL/PDF services; no real
// seller writes, provider requests, object-storage writes or wallet charges.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import pg from "pg";
import express from "express";
import { eq, sql } from "drizzle-orm";
import { connectDB, disconnectDB, db } from "../config/db.js";
import { users, orders, couriers, labelSettings, storeIntegrations, serviceProviders, trackingEvents } from "../db/schema.js";
import orderRouter from "../routes/orders.js";
import { signAccessToken } from "../services/auth.js";
import { UserRole } from "../models/User.js";
import { confirmSellerOrder } from "../services/orderConfirmation.js";
import { updateDraftOrder } from "../services/orderDraft.js";
import { getOrderLabel, generateBulkLabels } from "../services/documents/index.js";
import { getS3Client } from "../config/storage.js";
import { buildOrderWhere } from "../services/reports.service.js";
import logger from "../config/logger.js";
import { importNormalizedOrder } from "../services/stores/orderImport.js";
import { createLabelDownloadReceipt, ensureLabelDownloadSchema } from "../services/labelDownloads.js";
import { indiaDateString, parseDateFilterBoundary } from "../utils/dateFilters.js";
import { orderStatusFilter, normalizedTrackingStatus } from "../utils/orderStatusFilters.js";
import { resolveOrderStatus } from "../config/courierStatusMap.js";
import { mergeOrderMetadata } from "../utils/orderMetadata.js";
import { processWebhookEvent } from "../services/webhookProcessor.js";
import { recordNdr, takeNdrAction } from "../services/ndrService.js";
import { cancelOrder } from "../services/orderCancellation.js";
import { ShiprocketProvider } from "../services/providers/index.js";

if (process.env.SELLER_ORDERS_QA !== "1") throw new Error("Run with SELLER_ORDERS_QA=1");
const originalUrl = process.env.DATABASE_URL!;
const client = new pg.Client({ connectionString: originalUrl.replace(/([?&])sslmode=[^&]*/g, "$1").replace(/[?&]$/, ""), ssl: false });
const schema = `qa_seller_orders_${randomUUID().replaceAll("-", "")}`;
const seller = randomUUID(), other = randomUUID(), courier = randomUUID(), alternate = randomUUID();
logger.silent = true;
process.env.JWT_SECRET = "isolated-orders-qa-only";
process.env.CLIENT_URL = "https://example.test";
process.env.S3_ENDPOINT = "http://127.0.0.1:1";
process.env.S3_ACCESS_KEY_ID = "qa-only"; process.env.S3_SECRET_ACCESS_KEY = "qa-only";
process.env.S3_BUCKET = "isolated-test-bucket";
process.env.S3_KEY_PREFIX = schema;
const app = express(); app.use(express.json()); app.use("/api/orders", orderRouter);
app.use((err: any, _req: any, res: any, _next: any) => res.status(err.status || 500).json({ error: err.message }));
let server: ReturnType<typeof app.listen> | undefined;
const originalNdrAction = ShiprocketProvider.prototype.ndrAction;
try {
  await client.connect(); await client.query(`CREATE SCHEMA ${schema}`);
  for (const { tablename } of (await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public'")).rows) {
    assert.match(tablename, /^[a-z_0-9]+$/i);
    await client.query(`CREATE TABLE ${schema}."${tablename}" (LIKE public."${tablename}" INCLUDING ALL)`);
  }
  const url = new URL(originalUrl); url.searchParams.set("options", `-csearch_path=${schema},public`); process.env.DATABASE_URL = url.toString();
  await connectDB();
  await ensureLabelDownloadSchema();
  await db.insert(users).values([{ id: seller, role: "user" }, { id: other, role: "user" }]);
  await db.insert(couriers).values([{ id: courier, name: "QA Target", serviceProvider: "manual" }, { id: alternate, name: "QA Other", serviceProvider: "manual" }]);
  await db.insert(labelSettings).values({ userId: seller, showLogo: false });
  const seed = async (orderId: string, extra: Record<string, any> = {}) => (await db.insert(orders).values({ userId: seller, orderId,
    orderType: "b2c", paymentMode: "cod", declaredValue: "899", codAmount: "850", status: "ready_to_ship",
    deliveryAddress: { contactName: "QA Buyer", phone: "9999999998", city: "Delhi", state: "Delhi", pincode: "110001", addressLine1: "QA Address" },
    items: [{ name: "QA Product", quantity: 1, unitPrice: 899 }], metadata: { audit: "keep", financialSnapshot: { total: 899, cod: 850, paid: 49 } },
    ...(extra.awb ? { awbAssignedAt: new Date() } : {}), ...extra }).returning())[0];
  for (let i = 0; i < 15; i++) await seed(`BOOKED-${i}`, { status: "booked", awb: `QA-${i}`, courierId: i < 3 ? courier : alternate, createdAt: new Date("2026-11-27T10:00:00Z"), awbAssignedAt: new Date("2026-11-27T10:00:00Z") });
  for (let i = 0; i < 26; i++) await seed(`DRAFT-${i}`);
  const target = await seed("CONFIRM-ME");
  const foreign = await seed("OTHER-SELLER", { userId: other });
  const deleted = await seed("DELETED", { deletedAt: new Date() });
  server = app.listen(0, "127.0.0.1"); await new Promise<void>(resolve => server!.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}/api/orders`;
  const token = signAccessToken(seller, UserRole.USER);
  const http = async (path: string, method = "GET", auth: string | null = token) => {
    const response = await fetch(base + path, { method, headers: auth ? { Authorization: `Bearer ${auth}` } : {} });
    return { status: response.status, data: await response.json() as any };
  };
  assert.equal((await http("", "GET", null)).status, 401);
  assert.equal((await http(`/${target.id}/confirm`, "POST", signAccessToken(seller, UserRole.ADMIN))).status, 403);
  assert.equal((await http("/not-a-uuid/confirm", "POST")).status, 400);
  assert.equal((await http(`/${foreign.id}/confirm`, "POST")).status, 409);
  assert.equal((await http(`/${deleted.id}/confirm`, "POST")).status, 409);
  const before = (await http("?status=ready_to_ship")).data.pagination.total;
  const concurrent = await Promise.all([http(`/${target.id}/confirm`, "POST"), http(`/${target.id}/confirm`, "POST")]);
  assert.ok(concurrent.every(r => r.status === 200 && r.data.order.status === "ready_to_ship" && !r.data.order.awb));
  assert.equal(concurrent[0].data.order.metadata.sellerConfirmation.confirmedAt, concurrent[1].data.order.metadata.sellerConfirmation.confirmedAt);
  const confirmed = (await http("?status=confirmed")).data;
  assert.equal(confirmed.pagination.total, 1); assert.equal(confirmed.orders[0].id, target.id);
  assert.equal(confirmed.stats.confirmed, 1); assert.equal((await http("?status=ready_to_ship")).data.pagination.total, before - 1);
  const edited = await updateDraftOrder(target.id, { userId: seller, orderId: target.orderId, orderType: "B2C", buyerName: "Edited Buyer", buyerPhone: "9999999998",
    orderAmount: 899, codAmount: 850, products: [{ name: "Edited product", quantity: 2, unitPrice: 449.5 }] });
  assert.ok((edited.metadata as any).sellerConfirmation.confirmedAt); assert.equal((edited.metadata as any).financialSnapshot.paid, 49);
  const refreshed = (await http(`/${target.id}`)).data.order; assert.equal(refreshed.sellerConfirmed, true); assert.equal(refreshed.products[0].quantity, 2);
  assert.equal((await http(`/${target.id}/unconfirm`,"POST",null)).status,401);
  assert.equal((await http(`/${target.id}/unconfirm`,"POST",signAccessToken(seller,UserRole.ADMIN))).status,403);
  assert.equal((await http('/bad/unconfirm','POST')).status,400);
  assert.equal((await http(`/${foreign.id}/unconfirm`,'POST')).status,409);
  assert.equal((await http(`/${deleted.id}/unconfirm`,'POST')).status,409);
  const undos=await Promise.all([http(`/${target.id}/unconfirm`,'POST'),http(`/${target.id}/unconfirm`,'POST')]);
  assert.ok(undos.every(r=>r.status===200&&!r.data.order.sellerConfirmed));
  assert.equal(undos[1].data.order.metadata.sellerConfirmationHistory.length,1);
  assert.equal(undos[1].data.order.metadata.sellerConfirmationHistory[0].confirmedAt,refreshed.metadata.sellerConfirmation.confirmedAt);
  assert.equal(undos[1].data.order.metadata.sellerConfirmationHistory[0].undoneBy,seller);
  assert.deepEqual(undos[1].data.order.products,refreshed.products);
  assert.deepEqual(undos[1].data.order.metadata.financialSnapshot,refreshed.metadata.financialSnapshot);
  assert.equal((await http('?status=confirmed')).data.pagination.total,0);
  assert.equal((await http('?status=ready_to_ship')).data.pagination.total,before);
  await http(`/${target.id}/confirm`,'POST');
  const activeClaim=randomUUID();
  await db.execute(sql`INSERT INTO booking_attempts(id,booking_key,user_id,draft_order_id,seller_order_id,status) VALUES(${activeClaim}::uuid,${activeClaim},${seller}::uuid,${target.id}::uuid,${target.orderId},'in_progress')`);
  assert.equal((await http(`/${target.id}/unconfirm`,'POST')).status,409);
  await db.execute(sql`DELETE FROM booking_attempts WHERE id=${activeClaim}::uuid`);
  console.log('PASS: undo confirmation actual HTTP/auth/ownership, concurrent idempotent audit, return to New, preserved product/financial data, reconfirm and active booking guard; no courier or wallet changes');
  assert.equal((await http("?draftsOnly=true")).data.pagination.total, before);
  const third = (await http("?status=ready_to_ship&page=3&limit=10&sortField=orderAmount&sortOrder=asc")).data;
  assert.equal(third.pagination.page, 3); assert.equal(third.orders.length, 6);
  assert.equal((await http("?status=ready_to_ship&page=3&limit=10&sortField=orderAmount&sortOrder=asc")).data.orders[0].id, third.orders[0].id);
  const filtered = (await http("?courier=QA%20Target&dateFrom=2026-11-27&dateTo=2026-11-27&orderType=B2C")).data;
  assert.equal(filtered.pagination.total, 3); assert.equal(filtered.orders.length, 3); assert.equal(filtered.pagination.totalPages, 1);
  assert.equal(filtered.stats.total, 3); assert.ok(filtered.orders.every((o: any) => o.courierName === "QA Target"));
  assert.deepEqual(filtered.courierOptions, ["QA Other", "QA Target"]);
  assert.equal((await http("?courier=QA%20Target&search=BOOKED-1&paymentType=cod")).data.pagination.total, 1);
  assert.equal((await http("?courier=QA%20Target&paymentType=prepaid")).data.pagination.total, 0);
  const exportRows = await db.select().from(orders).where(buildOrderWhere(seller, { sellerConfirmation: "confirmed" }));
  assert.deepEqual(exportRows.map(o => o.id), [target.id]);
  await db.update(orders).set({ status: "booked", awb: "QA-CONFIRMED", awbAssignedAt: new Date() }).where(eq(orders.id, target.id));
  assert.equal((await http("?status=confirmed")).data.pagination.total, 0);
  assert.equal((await http(`/${target.id}`)).data.order.sellerConfirmed, false);
  assert.equal((await http(`/${target.id}/confirm`, "POST")).status, 409);
  assert.equal((await http(`/${target.id}/unconfirm`,"POST")).status,409);
  assert.ok((await http("?status=booked")).data.orders.some((o: any) => o.id === target.id));
  console.log("PASS: actual HTTP/auth and SQL confirmation ownership, concurrency, repeat-click audit, edit persistence, New/Confirmed/All/Drafts separation, booked exit, page 3 reload, 3-of-15 courier/date/payment/search counts and exports");
  const objects = new Map<string, Buffer>(); let storageFailure = false;
  (getS3Client() as any).send = async (command: any) => {
    if (storageFailure) throw new Error("QA storage unavailable");
    const { Key, Body } = command.input;
    if (!Body && Key.endsWith("bad.pdf")) return { Body: Readable.from([Buffer.from("not a PDF")]), ContentType: "application/pdf" };
    if (Body) { objects.set(Key, Buffer.from(Body)); return {}; }
    assert.ok(objects.has(Key)); return { Body: Readable.from([objects.get(Key)!]), ContentType: "application/pdf" };
  };
  const read = async (id: string) => (await db.select().from(orders).where(eq(orders.id, id)))[0];
  assert.equal((await http(`/${target.id}`)).data.order.labelGenerated, false);
  const pdf = await getOrderLabel(await read(target.id)); assert.ok(pdf.buffer.subarray(0, 4).equals(Buffer.from("%PDF")));
  const labelled = await read(target.id); const firstStamp = (labelled.metadata as any).labelGeneratedAt;
  assert.ok(firstStamp); assert.equal((labelled.metadata as any).sellerConfirmation.confirmedBy, seller);
  assert.equal((await http(`/${target.id}`)).data.order.labelGenerated, true);
  await getOrderLabel(labelled); assert.equal(((await read(target.id)).metadata as any).labelGeneratedAt, firstStamp);
  await db.update(orders).set({ labelUrl: null }).where(eq(orders.id, target.id));
  assert.equal((await http(`/${target.id}`)).data.order.labelGenerated, true);
  const fail = await seed("FAIL-LABEL", { status: "booked", awb: "QA-FAIL" }); storageFailure = true;
  await assert.rejects(() => getOrderLabel(fail), /QA storage unavailable/);
  assert.equal((await http(`/${fail.id}`)).data.order.labelGenerated, false); storageFailure = false;
  const noAwb = await seed("NO-AWB"); await assert.rejects(() => getOrderLabel(noAwb), /Book the order/);
  const bulk = await generateBulkLabels([target.id, fail.id, noAwb.id, foreign.id], seller);
  assert.equal(bulk.count, 2); assert.deepEqual(bulk.skipped, [noAwb.orderId]);
  assert.equal((await http(`/${fail.id}`)).data.order.labelGenerated, true);
  assert.equal((await db.select().from(orders).where(eq(orders.id, foreign.id)))[0].labelUrl, null);
  assert.equal(Number((await db.execute(sql`SELECT count(*) AS n FROM wallet_transactions`)).rows[0].n), 0);
  assert.equal(Number((await db.execute(sql`SELECT count(*) AS n FROM booking_attempts`)).rows[0].n), 0);
  console.log("PASS: actual single/cached/regenerated/bulk PDF labels, persistent first-generation audit, partial failures, no-AWB rejection and foreign-order exclusion; zero courier bookings or wallet changes");
  // Generating/caching/assembling labels is not a seller download.
  for (const id of [target.id, fail.id]) assert.equal((await http(`/${id}`)).data.order.labelDownloaded, false);
  const beforePending = (await http("?status=pending_label")).data.pagination.total;
  const singleResponse = await fetch(`${base}/${target.id}/label`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(singleResponse.status, 200); assert.ok((await singleResponse.arrayBuffer()).byteLength > 100);
  const singleReceipt = singleResponse.headers.get("x-label-download-receipt")!; assert.ok(singleReceipt);
  assert.equal((await http(`/${target.id}`)).data.order.labelDownloaded, false, "PDF issued but not acknowledged");
  assert.equal((await http(`/label-downloads/${singleReceipt}/ack`, "POST", null)).status, 401);
  assert.equal((await http(`/label-downloads/${singleReceipt}/ack`, "POST", signAccessToken(other, UserRole.USER))).status, 404);
  assert.equal((await http("/label-downloads/not-a-uuid/ack", "POST")).status, 400);
  const acknowledgements = await Promise.all([http(`/label-downloads/${singleReceipt}/ack`, "POST"), http(`/label-downloads/${singleReceipt}/ack`, "POST")]);
  assert.ok(acknowledgements.every(r => r.status === 200));
  assert.equal(acknowledgements.filter(r => r.data.alreadyRecorded).length, 1);
  const downloadStamp = ((await read(target.id)).metadata as any).labelDownloadedAt; assert.ok(downloadStamp);
  const staleTrackingMetadata = (await read(target.id)).metadata as Record<string, unknown>;
  assert.equal((await http(`/${target.id}`)).data.order.labelDownloaded, true);
  assert.equal((await http("?status=pending_label")).data.pagination.total, beforePending - 1);
  assert.equal((await read(target.id)).status, "booked");
  const corrupt = await seed("CORRUPT-LABEL", { status: "booked", awb: "QA-CORRUPT", labelUrl: "bad.pdf", metadata: { labelAwb: "QA-CORRUPT", labelSource: "house", labelGenerated: true } });
  const badResponse = await fetch(`${base}/${corrupt.id}/label`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(badResponse.status, 502); assert.equal(badResponse.headers.get("x-label-download-receipt"), null);
  const bulkResponse = await fetch(`${base}/labels`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ orderIds: [target.id, fail.id, corrupt.id, noAwb.id, foreign.id] }) });
  assert.equal(bulkResponse.status, 200); assert.ok((await bulkResponse.arrayBuffer()).byteLength > 100);
  const bulkReceipt = bulkResponse.headers.get("x-label-download-receipt")!;
  const included = (await db.execute(sql`SELECT order_ids FROM label_download_receipts WHERE id=${bulkReceipt}::uuid`)).rows[0].order_ids as string[];
  assert.deepEqual(new Set(included), new Set([target.id, fail.id]));
  assert.equal((await http(`/${fail.id}`)).data.order.labelDownloaded, false);
  assert.equal((await http(`/label-downloads/${bulkReceipt}/ack`, "POST")).status, 200);
  const overlapA = await createLabelDownloadReceipt(seller, [target.id, fail.id], "bulk");
  const overlapB = await createLabelDownloadReceipt(seller, [fail.id, target.id], "bulk");
  assert.ok((await Promise.all([http(`/label-downloads/${overlapA}/ack`, "POST"), http(`/label-downloads/${overlapB}/ack`, "POST")])).every(r => r.status === 200));
  assert.equal((await http(`/${fail.id}`)).data.order.labelDownloaded, true);
  assert.equal(((await read(target.id)).metadata as any).labelDownloadedAt, downloadStamp);
  const lastDownloadStamp = ((await read(target.id)).metadata as any).labelLastDownloadedAt;
  await db.update(orders).set({ metadata: mergeOrderMetadata({ ...staleTrackingMetadata, ndrReason: "QA later scan", labelDownloadedAt: null }) }).where(eq(orders.id, target.id));
  assert.equal(((await read(target.id)).metadata as any).labelDownloadedAt, downloadStamp);
  assert.equal(((await read(target.id)).metadata as any).labelLastDownloadedAt, lastDownloadStamp);
  assert.equal((await http(`/${target.id}`)).data.order.labelDownloaded, true);
  for (const id of [corrupt.id, noAwb.id]) assert.equal((await http(`/${id}`)).data.order.labelDownloaded, false);
  assert.ok(!((await read(foreign.id)).metadata as any)?.labelDownloadedAt);
  const expired = await seed("EXPIRED-RECEIPT", { status: "booked", awb: "QA-EXPIRED" });
  const expiredReceipt = await createLabelDownloadReceipt(seller, [expired.id], "single");
  await db.execute(sql`UPDATE label_download_receipts SET expires_at=now()-interval '1 minute' WHERE id=${expiredReceipt}::uuid`);
  assert.equal((await http(`/label-downloads/${expiredReceipt}/ack`, "POST")).status, 410);
  assert.equal((await http(`/${expired.id}`)).data.order.labelDownloaded, false);
  const pendingExport = await db.select({ id: orders.id }).from(orders).where(buildOrderWhere(seller, { labelDownload: "pending" }));
  assert.ok(pendingExport.some(o => o.id === corrupt.id)); assert.ok(!pendingExport.some(o => o.id === target.id || o.id === fail.id || o.id === noAwb.id));
  console.log("PASS: download receipts require browser acknowledgement, single/bulk ownership and UUID guards, concurrent/idempotent first audit, exact included PDFs only, corrupt/unbooked/foreign/skipped exclusions, expiry and Pending label queue/CSV without tracking or wallet changes");
  const today = indiaDateString(), todayStart = parseDateFilterBoundary(today, "start")!;
  const yesterday = new Date(todayStart.getTime() - 60_000), oldBooking = new Date(todayStart.getTime() - 7 * 86400_000);
  const tracked = await seed("DATE-QA-TRACKED", { status: "booked", awb: "QA-DATE-TRACKED", createdAt: yesterday });
  const legacy = await seed("DATE-QA-LEGACY", { status: "in_transit", awb: "QA-DATE-LEGACY", awbAssignedAt: oldBooking, createdAt: yesterday, labelUrl: "old.pdf", metadata: { labelGenerated: true } });
  const missingTime = await seed("DATE-QA-MISSING-TIME", { status: "booked", awb: "QA-DATE-NO-TIME", awbAssignedAt: null, createdAt: yesterday });
  const knownLegacy = await seed("DATE-QA-KNOWN", { status: "delivered", awb: "QA-DATE-KNOWN", awbAssignedAt: oldBooking, createdAt: yesterday, metadata: { labelDownloadedAt: new Date().toISOString() } });
  const newDraft = await seed("DATE-QA-DRAFT");
  const completed: (typeof orders.$inferSelect)[] = [];
  for (const status of ["delivered", "rto_delivered", "lost", "cancelled"]) completed.push(await seed(`DATE-QA-${status}`, { status, awb: `QA-DATE-${status}` }));
  for (const id of [legacy.id, missingTime.id, newDraft.id, ...completed.map(o => o.id)]) assert.equal((await http(`/${id}`)).data.order.labelDownloadStatus, null);
  assert.equal((await http(`/${knownLegacy.id}`)).data.order.labelDownloadStatus, "downloaded");
  assert.equal((await http(`/${tracked.id}`)).data.order.labelDownloadStatus, "pending");
  const dateQuery = `&dateFrom=${today}&dateTo=${today}&search=DATE-QA-`;
  const todayPending = (await http(`?status=pending_label&datePreset=today${dateQuery}`)).data;
  assert.deepEqual(todayPending.orders.map((o: any) => o.id), [tracked.id]); assert.equal(todayPending.stats.pending_label, todayPending.pagination.total);
  const bookingTotal = Number((await db.execute(sql`SELECT count(*) AS n FROM orders WHERE user_id=${seller}::uuid AND deleted_at IS NULL AND awb_assigned_at>=${todayStart} AND awb_assigned_at<=${parseDateFilterBoundary(today,"end")!}`)).rows[0].n);
  assert.ok(bookingTotal>todayPending.stats.selectedTotal);
  assert.equal(todayPending.stats.selectedTotal,1);
  assert.equal((await http(`?status=pending_label${dateQuery}`)).data.pagination.total, 1);
  assert.equal((await http(`?status=pending_label&datePreset=custom${dateQuery}`)).data.pagination.total, 1);
  const todayAll = (await http(`?datePreset=today${dateQuery}`)).data;
  assert.deepEqual(new Set(todayAll.orders.map((o: any) => o.id)), new Set([newDraft.id, ...completed.map(o => o.id)]));
  const queueExport = await db.select({ id: orders.id }).from(orders).where(buildOrderWhere(seller, { search: "DATE-QA-", labelDownload: "pending", from: today, to: today, dateField: "awbAssignedAt" }));
  assert.deepEqual(queueExport.map(o => o.id), [tracked.id]);
  const allPending = (await http("?status=pending_label&limit=100")).data;
  assert.equal(allPending.pagination.total, allPending.stats.pending_label);
  assert.ok(allPending.orders.every((o: any) => o.labelDownloadStatus === "pending"));
  assert.ok(!allPending.orders.some((o: any) => [legacy.id, missingTime.id, knownLegacy.id, ...completed.map(o => o.id)].includes(o.id)));
  console.log("PASS: historical unknown labels stay blank and excluded, verified history stays green, terminal/draft exclusions, dated Pending label uses booking date with matching stats/CSV");
  const end=parseDateFilterBoundary(today,'end')!;
  const journey=await seed('EVENT-QA-JOURNEY',{status:'delivered',awb:'QA-EVT-JOURNEY',serviceProvider:'shiprocket',createdAt:oldBooking,awbAssignedAt:todayStart,deliveredAt:end});
  const observed=await seed('EVENT-QA-OBSERVED',{status:'out_for_delivery',awb:'QA-EVT-OBSERVED',serviceProvider:'shiprocket',createdAt:oldBooking,awbAssignedAt:oldBooking,metadata:{statusDateEvidence:{out_for_delivery:{at:todayStart.toISOString(),source:'observed_transition'}}}});
  const unknown=await seed('EVENT-QA-UNKNOWN',{status:'in_transit',awb:'QA-EVT-UNKNOWN',serviceProvider:'shiprocket',createdAt:new Date(),awbAssignedAt:oldBooking});
  const nextDay=await seed('EVENT-QA-NEXT',{status:'booked',awb:'QA-EVT-NEXT',createdAt:oldBooking,awbAssignedAt:new Date(end.getTime()+1)});
  await db.insert(trackingEvents).values([
    {orderId:journey.id,userId:seller,awb:journey.awb,statusCode:'18',statusText:'In Transit',courierEventCode:'18',eventTimestamp:todayStart},
    {orderId:journey.id,userId:seller,awb:journey.awb,statusCode:'in_transit',statusText:'In Transit',eventTimestamp:todayStart},
    {orderId:journey.id,userId:seller,awb:journey.awb,statusCode:'out_for_delivery',statusText:'Out For Delivery',eventTimestamp:end},
    {orderId:journey.id,userId:seller,awb:journey.awb,statusCode:'rto_initiated',statusText:'RTO',eventTimestamp:yesterday},
    {orderId:unknown.id,userId:seller,awb:unknown.awb,statusCode:'in_transit',statusText:'In Transit',eventTimestamp:null},
    {orderId:unknown.id,userId:seller,awb:'OLD-AWB',statusCode:'in_transit',eventTimestamp:todayStart},
  ]);
  const eventRange=`&search=EVENT-QA-&dateFrom=${today}&dateTo=${today}`;
  for(const [status,expected] of [['booked',[journey.id]],['in_transit',[journey.id]],['delivered',[journey.id]],['out_for_delivery',[journey.id,observed.id]],['rto',[]]]) {
    const result=(await http(`?status=${status}${eventRange}`)).data;
    assert.deepEqual(new Set(result.orders.map((o:any)=>o.id)),new Set(expected));
    assert.equal(result.pagination.total,result.stats[status as string]);assert.equal(result.stats.selectedTotal,result.pagination.total);
    const exported=await db.select({id:orders.id}).from(orders).where(buildOrderWhere(seller,{orderViewStatus:status as string,search:'EVENT-QA-',from:today,to:today}));
    assert.deepEqual(new Set(exported.map(o=>o.id)),new Set(expected));
  }
  const allEvents=(await http(`?${eventRange.slice(1)}`)).data; assert.deepEqual(allEvents.orders.map((o:any)=>o.id),[unknown.id]);
  assert.equal(allEvents.stats.booked,1);assert.equal(allEvents.stats.in_transit,1);assert.equal(allEvents.stats.out_for_delivery,2);
  const exactRange=(await http(`?status=booked&dateFrom=${todayStart.toISOString()}&dateTo=${end.toISOString()}&search=EVENT-QA-`)).data;
  assert.equal(exactRange.pagination.total,1);assert.ok(!exactRange.orders.some((o:any)=>o.id===nextDay.id));
  // Compare legacy SQL normalization with the actual provider resolver.
  for(const [provider,text,code,remarks] of [['shiprocket','In Transit','18',''],['shiprocket','REACHED BACK AT SELLER CITY','78',''],['shiprocket','Out For Delivery','17','RTO out for delivery'],['delhivery','In Transit','RT',''],['delhivery','Delivered','DL',''],['other','Unknown','','door closed'],['other','Unknown','','return to origin'],['other','Unknown','','out for delivery']]) {
    await db.update(orders).set({serviceProvider:provider}).where(eq(orders.id,journey.id));
    const actual=(await db.execute(sql`SELECT ${normalizedTrackingStatus} AS mapped FROM orders CROSS JOIN (VALUES(${code}::text,${text}::text,${code}::text,${remarks}::text)) AS e(status_code,status_text,courier_event_code,remarks) WHERE orders.id=${journey.id}::uuid`)).rows[0].mapped;
    assert.equal(actual,resolveOrderStatus(provider,text,remarks,code));
  }
  console.log('PASS: status-event dates across list/tab/KPI/CSV, booked includes progressed shipments, native delivery, observed transition, legacy provider normalization, repeated scans counted once, missing timestamps and stale AWBs excluded, IST boundaries and ordinary Today creation preserved');
  const historical = await seed("HISTORICAL-DOWNLOAD", { status: "booked", awb: "QA-HISTORY", createdAt: new Date("2026-11-25T00:00:00Z") });
  const logDirectory = await mkdtemp(path.join(tmpdir(), "qa-label-downloads-"));
  try {
    const lines = [`127.0.0.1 - - [27/Nov/2026:12:30:00 +0530] "GET /api/orders/${historical.id}/label HTTP/2.0" 200 2048 "https://example.test/orders" "QA"`,
      `127.0.0.1 - - [27/Nov/2026:12:35:00 +0530] "POST /api/orders/labels HTTP/2.0" 200 4096 "https://example.test/orders" "QA"`,
      `127.0.0.1 - - [27/Nov/2026:12:35:00 +0530] "GET /api/orders/${expired.id}/label HTTP/2.0" 499 0 "https://example.test/orders" "QA"`];
    const afterStart = new Date(Date.now() + 60_000);
    const nginxTime = `${String(afterStart.getUTCDate()).padStart(2,"0")}/${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][afterStart.getUTCMonth()]}/${afterStart.getUTCFullYear()}:${String(afterStart.getUTCHours()).padStart(2,"0")}:${String(afterStart.getUTCMinutes()).padStart(2,"0")}:${String(afterStart.getUTCSeconds()).padStart(2,"0")} +0000`;
    lines.push(`127.0.0.1 - - [${nginxTime}] "GET /api/orders/${expired.id}/label HTTP/2.0" 200 2048 "https://example.test/orders" "QA"`);
    await writeFile(path.join(logDirectory, "access.log"), lines.join("\n") + "\n");
    const backfill = async (apply = false) => {
      const { stdout } = await promisify(execFile)(process.execPath, ["dist/scripts/backfillLabelDownloads.js", `--nginx-directory=${logDirectory}`, ...(apply ? ["--apply"] : [])], { env: process.env });
      return JSON.parse(stdout.trim().split("\n").at(-1)!);
    };
    assert.equal((await backfill()).changed, 1); assert.ok(!((await read(historical.id)).metadata as any)?.labelDownloadedAt);
    const applied = await backfill(true); assert.equal(applied.changed, 1); assert.equal(applied.unattributableBulkTransfers, 1); assert.equal(applied.ignoredPostTrackingTransfers, 1);
    assert.equal(((await read(historical.id)).metadata as any).labelDownloadedAt, "2026-11-27T07:00:00.000Z");
    assert.equal((await backfill(true)).changed, 0);
    assert.equal((await http(`/${expired.id}`)).data.order.labelDownloaded, false);
    assert.equal(((await read(historical.id)).metadata as any).financialSnapshot.paid, 49);
    assert.equal(Number((await db.execute(sql`SELECT count(*) AS n FROM wallet_transactions`)).rows[0].n), 0);
    console.log("PASS: actual download backfill CLI dry-run/apply/idempotence, historical 200 single evidence, acknowledged receipts, no generation-only or failed/unacknowledged/unattributable bulk inference and no wallet changes");
  } finally { await rm(logDirectory, { recursive: true, force: true }); }
  await db.update(orders).set({ serviceProvider: "shiprocket" }).where(eq(orders.id, target.id));
  const tracking = await processWebhookEvent({ awb: "QA-CONFIRMED", provider: "shiprocket", courierStatus: "In Transit", chargedWeight: 1, rawPayload: {} });
  assert.equal(tracking.newStatus, "in_transit");
  const firstObserved=((await read(target.id)).metadata as any).statusDateEvidence.in_transit;
  assert.equal(firstObserved.source,'observed_transition');assert.ok(firstObserved.at);
  await processWebhookEvent({awb:'QA-CONFIRMED',provider:'shiprocket',courierStatus:'In Transit',rawPayload:{}});
  assert.deepEqual(((await read(target.id)).metadata as any).statusDateEvidence.in_transit,firstObserved);
  assert.equal((await http(`/${target.id}`)).data.order.labelDownloaded, true);
  await recordNdr({ orderId: target.id, userId: seller, reason: "QA NDR" });
  assert.equal((await http(`/${target.id}`)).data.order.labelDownloaded, true);
  const ndrAccount = randomUUID();
  await db.insert(serviceProviders).values({ id: ndrAccount, slug: "shiprocket", name: "QA NDR account", credentials: { b2c: { values: { email: "qa@example.test", password: "qa-only" } } } });
  await db.update(orders).set({ metadata: mergeOrderMetadata({ serviceProviderId: ndrAccount }) }).where(eq(orders.id, target.id));
  let ndrCalls = 0;
  ShiprocketProvider.prototype.ndrAction = async (awb) => { assert.equal(awb, "QA-CONFIRMED"); ndrCalls++; return { success: true }; };
  await takeNdrAction({ orderId: target.id, userId: seller, action: "reschedule", rescheduledDate: "2026-12-01" });
  await takeNdrAction({ orderId: target.id, userId: seller, action: "reattempt" });
  assert.equal((await http(`/${target.id}`)).data.order.labelDownloaded, true);
  await recordNdr({ orderId: target.id, userId: seller, reason: "QA RTO" });
  assert.equal(((await read(target.id)).metadata as any).ndrNextAction, undefined);
  await takeNdrAction({ orderId: target.id, userId: seller, action: "rto" });
  assert.equal(ndrCalls, 3);
  assert.equal((await http(`/${target.id}`)).data.order.labelDownloaded, true);
  await cancelOrder(fail.id, seller, "QA cancellation only");
  assert.equal((await http(`/${fail.id}`)).data.order.labelDownloaded, true);
  assert.equal((await read(fail.id)).status, "cancelled");
  assert.ok(!(await http("?status=pending_label")).data.orders.some((o: any) => o.id === fail.id));
  assert.equal(Number((await db.execute(sql`SELECT count(*) AS n FROM wallet_transactions`)).rows[0].n), 0);
  console.log("PASS: real tracking scan, NDR record/reschedule/reattempt/RTO and cancellation services preserve downloaded history; stale metadata cannot erase first/last audit and tracking transitions remain correct");
  const [integration] = await db.insert(storeIntegrations).values({ userId: seller, platform: "shopify", name: "QA", storeUrl: "https://qa-orders.myshopify.com" }).returning();
  const normalized = { externalPlatform: "shopify", externalOrderId: "QA-STORE-ORDER", integrationId: integration.id, orderNumber: "QA-STORE-ORDER",
    customer: { name: "QA Buyer", phone: "9999999998" }, shippingAddress: { name: "QA Buyer", phone: "9999999998", addressLine1: "QA", city: "Delhi", state: "Delhi", pincode: "110001", country: "India" },
    billingAddress: null, lineItems: [{ name: "QA Product", quantity: 1, unitPrice: 899 }], subtotal: 899, totalAmount: 899, collectableAmount: 850,
    shippingAmount: 0, discountAmount: 0, taxAmount: 0, currency: "INR", paymentStatus: "partially_paid", fulfillmentStatus: "unfulfilled", orderStatus: "open", paymentMode: "cod",
    createdAt: new Date(), updatedAt: new Date(), cancelled: false, raw: {} } as const;
  const imported = await importNormalizedOrder(integration, normalized as any);
  await confirmSellerOrder(imported.internalOrderId!, seller);
  await importNormalizedOrder(integration, { ...normalized, updatedAt: new Date(Date.now() + 1000) } as any);
  assert.equal((await http(`/${imported.internalOrderId}`)).data.order.sellerConfirmed, true);
  await http(`/${imported.internalOrderId}/unconfirm`,'POST');
  await importNormalizedOrder(integration,{...normalized,updatedAt:new Date(Date.now()+2000)} as any);
  const undoneImport=(await http(`/${imported.internalOrderId}`)).data.order;
  assert.equal(undoneImport.sellerConfirmed,false);assert.equal(undoneImport.metadata.sellerConfirmationHistory.length,1);
  console.log("PASS: real Shopify importer/resync preserves seller confirmation without booking, courier calls or wallet writes");
} finally {
  ShiprocketProvider.prototype.ndrAction = originalNdrAction;
  if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
  await disconnectDB(); await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await client.end();
  process.env.DATABASE_URL = originalUrl;
}
