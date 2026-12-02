// Real DB/services with disposable tables and a synthetic Shopify HTTP boundary.
// Never contacts Shopify, sends mail, books shipments or writes production rows.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import axios from "axios";
import { eq, sql } from "drizzle-orm";
import { connectDB, disconnectDB, db } from "../config/db.js";
import { users, orders, storeOrders, storeIntegrations } from "../db/schema.js";
import { encryptJson } from "../utils/secretBox.js";
import { notifyStoreOfShipment } from "../services/stores/tracking.js";
import { processShiprocketWebhook } from "../services/webhookProcessor.js";
import { trackingEvents, rtoEvents } from "../db/schema.js";
import { repairCourierException } from "../services/courierExceptionRepair.js";
import { listVisibleTrackingEvents } from "../services/trackingEvents.js";
import { normalizedTrackingStatus } from "../utils/orderStatusFilters.js";
import { serializeOrder } from "../utils/orderSerializer.js";
import { trackPublicShipment } from "../services/publicTools.js";
import logger from "../config/logger.js";

if (process.env.BUYER_NOTIFICATION_QA !== "1") throw new Error("Run with BUYER_NOTIFICATION_QA=1");
const originalUrl = process.env.DATABASE_URL!;
const client = new pg.Client({ connectionString: originalUrl.replace(/([?&])sslmode=[^&]*/g, "$1").replace(/[?&]$/, ""), ssl: false });
const schema = `qa_buyer_notifications_${randomUUID().replaceAll("-", "")}`;
const realRequest = axios.request;
const requests: any[] = [], events: any[] = [];
let fulfillment: any = null;
let failNextEventLookup = false;
logger.silent = true;
const waitFor = async (condition: () => Promise<boolean>) => {
  for (let i = 0; i < 200; i++) {
    if (await condition()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting for isolated asynchronous store sync");
};
try {
  await client.connect(); await client.query(`CREATE SCHEMA ${schema}`);
  for (const { tablename } of (await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public'")).rows) {
    assert.match(tablename, /^[a-z_0-9]+$/i);
    await client.query(`CREATE TABLE ${schema}."${tablename}" (LIKE public."${tablename}" INCLUDING ALL)`);
  }
  const url = new URL(originalUrl); url.searchParams.set("options", `-csearch_path=${schema},public`);
  process.env.DATABASE_URL = url.toString(); await connectDB();
  const [seller] = await db.insert(users).values({ role: "user", name: "QA Seller" }).returning();
  const [integration] = await db.insert(storeIntegrations).values({ userId: seller.id, platform: "shopify", name: "QA",
    storeUrl: "qa-buyer-notifications.myshopify.com", status: "active", settings: { notifyCustomer: true },
    credentials: encryptJson({ accessToken: "qa-token", shopDomain: "qa-buyer-notifications.myshopify.com" }) }).returning();
  const [order] = await db.insert(orders).values({ userId: seller.id, orderId: "QA-EMAIL-REPLAY", orderType: "b2c",
    paymentMode: "cod", declaredValue: "899", codAmount: "850", status: "booked", awb: "QA-EMAIL-AWB",
    serviceProvider: "shiprocket", metadata: { financialSnapshot: { total: 899, paid: 49, cod: 850 } } }).returning();
  const [link] = await db.insert(storeOrders).values({ userId: seller.id, integrationId: integration.id, orderId: order.id,
    platform: "shopify", externalOrderId: "5001", externalOrderNumber: "QA-EMAIL-REPLAY" }).returning();
  (axios as any).request = async (config: any) => {
    assert.ok(config.url.startsWith("https://qa-buyer-notifications.myshopify.com/"), "Unexpected outbound request blocked");
    requests.push({ url: config.url, method: config.method, data: structuredClone(config.data) });
    let data: any;
    if (config.url.endsWith("/fulfillment_orders.json")) data = { fulfillment_orders: fulfillment ? [] : [{ id: 777, status: "open" }] };
    else if (config.url.endsWith("/fulfillments.json") && config.method === "POST") {
      const info = config.data.fulfillment.tracking_info;
      fulfillment = { id: 888, tracking_number: info.number, tracking_company: info.company, tracking_url: info.url };
      data = { fulfillment };
    } else if (config.url.endsWith("/fulfillments.json")) data = { fulfillments: [fulfillment] };
    else if (config.url.endsWith("/update_tracking.json")) {
      assert.equal(config.data.fulfillment.notify_customer, false);
      const info = config.data.fulfillment.tracking_info;
      Object.assign(fulfillment, { tracking_number: info.number, tracking_company: info.company, tracking_url: info.url });
      data = {};
    } else if (config.data?.query?.includes("FulfillmentEventList")) {
      data = failNextEventLookup ? { errors: [{ message: "QA transient history lookup failure" }] }
        : { data: { fulfillment: { events: { nodes: events }, deliveredAt: null } } };
      failNextEventLookup = false;
    }
    else if (config.data?.query?.includes("mutation fulfillmentEventCreate")) {
      const event = config.data.variables.fulfillmentEvent;
      events.push({ status: event.status, happenedAt: event.happenedAt });
      data = { data: { fulfillmentEventCreate: { fulfillmentEvent: { id: `event-${events.length}` }, userErrors: [] } } };
    } else throw new Error("Unexpected Shopify request blocked");
    return { status: 200, data, headers: {} };
  };
  const read = () => db.query.orders.findFirst({ where: eq(orders.id, order.id) });
  const meta = async () => (await read())!.metadata as Record<string, any>;
  const drained = async () => {
    await waitFor(async () => {
      const row = await db.query.storeOrders.findFirst({ where: eq(storeOrders.id, link.id) });
      return Boolean(row?.trackingPushedAt) && !row?.trackingPushError;
    });
  };
  await notifyStoreOfShipment(order, "booked", { eventTimestamp: "2026-11-23 11:00:00" });
  const scans = [
    { date: "2026-11-23 12:00:00", "sr-status": "19", "sr-status-label": "OUT FOR PICKUP" },
    { date: "2026-11-23 13:00:00", "sr-status": "42", "sr-status-label": "PICKED UP" },
    { date: "2026-11-24 09:00:00", "sr-status": "18", "sr-status-label": "IN TRANSIT" },
    { date: "2026-11-29 10:41:35", "sr-status": "17", "sr-status-label": "OUT FOR DELIVERY" },
  ];
  const callback = { awb: order.awb, current_status: "OUT FOR DELIVERY", current_status_id: 17, scans };
  const concurrent = await Promise.all(Array.from({ length: 5 }, () => processShiprocketWebhook(callback)));
  assert.ok(concurrent.every(result => result.processedEvents === 1));
  await waitFor(async () => events.some(e => e.status === "OUT_FOR_DELIVERY")); await drained();
  await waitFor(async () => Number((await db.execute(sql`SELECT count(*) AS n FROM shipment_digest_events WHERE order_id=${order.id}`)).rows[0].n) === 1);
  assert.deepEqual(Object.keys((await meta()).statusDateEvidence), ["out_for_delivery"]);
  assert.equal((await db.execute(sql`SELECT count(DISTINCT (status_code,status_text,event_timestamp))::int AS n FROM tracking_events WHERE order_id=${order.id}`)).rows[0].n, 4);
  await processShiprocketWebhook(callback);
  assert.equal((await read())!.status, "out_for_delivery");
  // A repeated OFD scan updates the watermark without moving the dated status
  // or causing the callback's old history to generate any fresh emails.
  const firstEvidence = (await meta()).statusDateEvidence;
  await processShiprocketWebhook({ ...callback, scans: [...scans, { date: "2026-11-30 09:00:00", "sr-status": "17", "sr-status-label": "OUT FOR DELIVERY" }] });
  assert.deepEqual((await meta()).statusDateEvidence, firstEvidence);
  assert.equal((await meta()).courierStatusScanAt, "2026-11-30T03:30:00.000Z");
  await processShiprocketWebhook({ awb: order.awb, current_status: "UNDELIVERED", current_status_id: 21,
    scans: [{ date: "2026-11-29 18:00:00", "sr-status": "21", "sr-status-label": "UNDELIVERED" }] });
  assert.equal((await read())!.status, "out_for_delivery", "late callback must not rewind the current state");
  assert.equal(events.filter(e => e.status === "OUT_FOR_DELIVERY").length, 1);
  assert.equal(events.length, 2, "only booking and current OFD may have storefront side effects");
  failNextEventLookup = true;
  const currentOrder = (await read())!;
  await notifyStoreOfShipment(currentOrder, "out_for_delivery", { eventTimestamp: "2026-11-29 10:41:35" });
  assert.ok((await db.query.storeOrders.findFirst({ where: eq(storeOrders.id, link.id) }))?.trackingPushError);
  await notifyStoreOfShipment(currentOrder, "out_for_delivery", { eventTimestamp: "2026-11-29 10:41:35" });
  assert.equal((await db.query.storeOrders.findFirst({ where: eq(storeOrders.id, link.id) }))?.trackingPushError, null);
  assert.equal(events.length, 2, "retry must reuse the existing Shopify milestone");
  assert.equal(requests.filter(r => r.url.endsWith("/update_tracking.json")).length, 0);
  assert.equal(requests.filter(r => r.data?.fulfillment?.notify_customer === true).length, 1);
  console.log("PASS: replayed scan history retained, one current Shopify event, duplicate/late callbacks silent, repeated status watermark does not redate filters, exactly one initial buyer shipping notification");
  // A genuine later NDR and reattempt must still reach Shopify (no rank-based
  // blocking), followed by one true Delivered event. Retries are idempotent.
  await processShiprocketWebhook({ awb: order.awb, current_status: "UNDELIVERED", current_status_id: 21,
    scans: [{ date: "2026-11-30 10:00:00", "sr-status": "21", "sr-status-label": "UNDELIVERED" }] });
  await waitFor(async () => events.some(e => e.status === "ATTEMPTED_DELIVERY"));
  await processShiprocketWebhook({ ...callback, scans: [...scans, { date: "2026-11-30 11:00:00", "sr-status": "17", "sr-status-label": "OUT FOR DELIVERY" }] });
  await waitFor(async () => events.filter(e => e.status === "OUT_FOR_DELIVERY").length === 2);
  const delivered = { awb: order.awb, current_status: "DELIVERED", current_status_id: 7,
    scans: [...scans, { date: "2026-11-30 12:00:00", "sr-status": "7", "sr-status-label": "DELIVERED" }] };
  await processShiprocketWebhook(delivered);
  await waitFor(async () => events.some(e => e.status === "DELIVERED"));
  await processShiprocketWebhook(delivered);
  assert.equal(events.filter(e => e.status === "DELIVERED").length, 1);
  assert.equal((await read())!.status, "delivered");
  assert.deepEqual((await meta()).financialSnapshot, { total: 899, paid: 49, cod: 850 });
  assert.equal(Number((await db.execute(sql`SELECT count(*) AS n FROM wallet_transactions`)).rows[0].n), 0);
  console.log("PASS: genuine later NDR/OFD reattempt and delivery sync normally, delivered retry is idempotent, partial-COD financial snapshot and wallet unaffected");
  const [affected] = await db.insert(orders).values({ userId:seller.id,orderId:"QA-FALSE-RTO",awb:"QA-SHORTAGE",serviceProvider:"shiprocket",
    status:"rto_initiated",paymentMode:"cod",metadata:{financialSnapshot:{total:899,paid:49,cod:850},labelDownloadedAt:"2026-11-29T06:00:00Z",
      statusDateEvidence:{rto_initiated:{at:"2026-11-30T02:42:00.000Z",source:"courier"}}} }).returning();
  const raw = {tracking_data:{shipment_track_activities:[{date:"2026-11-30 08:12:00","sr-status-label":"UNTRACEABLE",activity:"SHIPMENT SHORTAGE",location:"JAIPUR HUB"}]}};
  await db.insert(trackingEvents).values([
    {orderId:affected.id,userId:seller.id,awb:affected.awb,statusCode:"in_transit",statusText:"IN TRANSIT",eventTimestamp:new Date("2026-11-29T04:10:00Z")},
    {orderId:affected.id,userId:seller.id,awb:affected.awb,statusCode:"rto_initiated",statusText:"RTO LOCK",remarks:"SHIPMENT SHORTAGE",location:"JAIPUR HUB",courierEventCode:"76",eventTimestamp:new Date("2026-11-30T02:42:00Z"),rawPayload:raw},
  ]);
  await db.insert(rtoEvents).values({orderId:affected.id,userId:seller.id,awb:affected.awb,phase:"initiated",status:"RTO LOCK",reason:"SHIPMENT SHORTAGE",rtoCharges:"0",rawPayload:raw});
  assert.equal((await repairCourierException(affected.awb!,false)).changed,true);
  assert.equal((await db.query.orders.findFirst({where:eq(orders.id,affected.id)}))!.status,"rto_initiated");
  await db.update(orders).set({metadata:sql`metadata || '{"rtoBilled":true}'::jsonb`}).where(eq(orders.id,affected.id));
  assert.equal((await repairCourierException(affected.awb!,true)).changed,false,"charged flags must block automatic financial assumptions");
  await db.update(orders).set({metadata:sql`metadata || '{"rtoBilled":false}'::jsonb`}).where(eq(orders.id,affected.id));
  const correction = await repairCourierException(affected.awb!,true);
  assert.equal(correction.changed,true);
  const corrected = (await db.query.orders.findFirst({where:eq(orders.id,affected.id)}))!;
  assert.equal(corrected.status,"in_transit");
  assert.equal(serializeOrder(corrected).courierException?.label,"SHIPMENT SHORTAGE");
  assert.equal((corrected.metadata as any).statusDateEvidence.rto_initiated,undefined);
  assert.deepEqual((corrected.metadata as any).financialSnapshot,{total:899,paid:49,cod:850});
  assert.equal((corrected.metadata as any).labelDownloadedAt,"2026-11-29T06:00:00Z");
  const timeline = await listVisibleTrackingEvents(affected.id);
  assert.equal(timeline[0].statusCode,"courier_exception");assert.equal(timeline[0].statusText,"UNTRACEABLE");assert.equal(timeline[0].remarks,"SHIPMENT SHORTAGE");
  const publicTracking = await trackPublicShipment(affected.awb!);
  assert.equal(publicTracking.courierException?.label,"SHIPMENT SHORTAGE");
  assert.equal(publicTracking.status,"in_transit");
  assert.equal(publicTracking.events[0].statusText,"UNTRACEABLE");
  const scanStatus = (await db.execute(sql`SELECT ${normalizedTrackingStatus} AS status FROM tracking_events e JOIN orders ON orders.id=e.order_id WHERE e.order_id=${affected.id} AND e.status_text='RTO LOCK'`)).rows[0].status;
  assert.equal(scanStatus,"courier_exception");
  assert.equal((await db.select().from(rtoEvents).where(eq(rtoEvents.orderId,affected.id)))[0].phase,"voided_exception");
  assert.equal((await repairCourierException(affected.awb!,true)).changed,false);
  await processShiprocketWebhook({awb:affected.awb,current_status:"UNTRACEABLE",current_status_id:88,scans:raw.tracking_data.shipment_track_activities});
  assert.equal((await db.query.orders.findFirst({where:eq(orders.id,affected.id)}))!.status,"in_transit");
  await processShiprocketWebhook({awb:affected.awb,current_status:"IN TRANSIT",current_status_id:18,scans:[{date:"2026-11-30 10:00:00","sr-status":"18","sr-status-label":"IN TRANSIT"}]});
  assert.equal(serializeOrder((await db.query.orders.findFirst({where:eq(orders.id,affected.id)}))!).courierException,null);
  await processShiprocketWebhook({awb:affected.awb,current_status:"RTO INITIATED",scans:[{date:"2026-11-30 11:00:00","sr-status-label":"RTO INITIATED"}]});
  assert.equal((await db.query.orders.findFirst({where:eq(orders.id,affected.id)}))!.status,"rto_initiated");
  assert.equal((await repairCourierException(affected.awb!,true)).changed,false);
  assert.equal(Number((await db.execute(sql`SELECT count(*) AS n FROM wallet_transactions`)).rows[0].n),0);
  console.log("PASS: exact exception scan, zero-charge reviewed repair dry-run/apply/idempotence, preserved audit/financial/label data, corrected dated SQL/timeline and later genuine RTO unaffected");
} finally {
  (axios as any).request = realRequest;
  await disconnectDB(); await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await client.end();
  process.env.DATABASE_URL = originalUrl;
}
