// Opt-in real booking/wallet QA. Empty schema clones only; all courier HTTP is
// stubbed, no real provider credentials, orders, storage objects or money used.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { sql, eq } from "drizzle-orm";
import { db, connectDB, disconnectDB } from "../config/db.js";
import { users, orders, couriers, pickupAddresses, serviceProviders, wallets, creditAccounts, b2cPricing, plans, b2cZones, locations } from "../db/schema.js";
import { createOrder, type CreateOrderInput } from "../services/orderCreation.js";
import { axios } from "../services/providers/BaseProvider.js";
import { ensureBookingProtectionSchema, claimProviderFundingProbe } from "../services/bookingProtection.js";
import { ensureCommercialVersions } from "../scripts/ensureCommercialVersions.js";
import logger from "../config/logger.js";
import { shipDrafts } from "../services/draftShipping.js";
import { adjustWallet, TransactionType } from "../services/wallet.js";
import { updateDraftOrder } from "../services/orderDraft.js";
import { shiprocketCreateContractErrors } from "./fixtures/shiprocketCreateContract.js";
import { AxiosError } from "axios";
import { cleanupBookingFunds } from "../services/bookingFunds.js";
import { confirmSellerOrder } from "../services/orderConfirmation.js";
import { serializeOrder } from "../utils/orderSerializer.js";
import { resolvePricingAuditSnapshot } from "../services/pricingAudit.js";
import { configuredB2cRate } from "../services/configuredB2cRate.js";
import { fetchAvailableCouriers } from "../services/courierAvailability.js";

if (process.env.SHIPROCKET_BOOKING_QA !== "1") throw new Error("Run with SHIPROCKET_BOOKING_QA=1");
const originalUrl = process.env.DATABASE_URL!;
const client = new pg.Client({ connectionString: originalUrl.replace(/([?&])sslmode=[^&]*/g, "$1").replace(/[?&]$/, ""), ssl: false });
const schema = `qa_shiprocket_booking_${randomUUID().replaceAll("-", "")}`;
assert.match(schema, /^qa_shiprocket_booking_[a-f0-9]{32}$/);
const originalPost = axios.post, originalGet = axios.get;
const seller = randomUUID(), account = randomUUID(), secondAccount = randomUUID(), courier = randomUUID(), secondCourier = randomUUID(), sameAccountCourier = randomUUID(), pickup = randomUUID();
const remote = new Map<string, { order_id: number; shipment_id: number; reference: string; awb: string; payload: any }>();
let addressUpdates = 0, paymentUpdates = 0, addressTimeout = false;
let funded = true, createTimeout = "", assignTimeout = "", lostCreate = "", creates = 0, assigns = 0;
let ignorePartialPayment = false;
let rejectValidationOnce = false;
logger.silent = true;
for (const key of ["S3_ENDPOINT", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]) delete process.env[key];
try {
  await client.connect(); await client.query(`CREATE SCHEMA ${schema}`);
  const tables = (await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public'")).rows;
  for (const { tablename } of tables) {
    assert.match(tablename, /^[a-z_0-9]+$/i);
    await client.query(`CREATE TABLE ${schema}."${tablename}" (LIKE public."${tablename}" INCLUDING ALL)`);
  }
  const url = new URL(originalUrl); url.searchParams.set("options", `-csearch_path=${schema},public`); process.env.DATABASE_URL = url.toString();
  await connectDB(); await ensureBookingProtectionSchema(); await ensureCommercialVersions();
  await db.insert(users).values({ id: seller, role: "user", plan: "basic", name: "QA Seller" });
  await db.insert(plans).values({ slug: "basic", name: "QA Basic" });
  await db.insert(serviceProviders).values([account, secondAccount].map((id) => ({ id, slug: "shiprocket", name: "QA Account", credentials: { b2c: { values: { email: `${id}@example.test`, password: "qa-only" } } } })));
  await db.insert(couriers).values([{ id: courier, name: "Amazon DS", serviceProvider: "shiprocket", businessType: ["b2c"], metaData: { courierId: 42, serviceProviderId: account } }, { id: sameAccountCourier, name: "Amazon DS 2", serviceProvider: "shiprocket", businessType: ["b2c"], metaData: { courierId: 43, serviceProviderId: account } }, { id: secondCourier, name: "Amazon DS 3", serviceProvider: "shiprocket", businessType: ["b2c"], metaData: { courierId: 42, serviceProviderId: secondAccount } }]);
  await db.insert(pickupAddresses).values({ id: pickup, userId: seller, nickname: "QA", contactName: "QA", phone: "9999999999", addressLine1: "QA", city: "Surat", state: "Gujarat", pincode: "394101" });
  await db.insert(wallets).values({ userId: seller, balance: "2000" });
  await db.insert(locations).values([{ pincode: "394101", city: "Surat", state: "Gujarat" }, { pincode: "110001", city: "Delhi", state: "Delhi" }]);
  await db.insert(b2cZones).values({ code: "ROI", name: "QA" });
  await db.insert(b2cPricing).values([courier,sameAccountCourier,secondCourier].map(courierId => ({ courierId, plan: "basic", mode: "surface", weightSlabs: [{ minWeight: 0, maxWeight: null }], zoneRates: [{ zone: "ROI", slabRates: [{ forward: 99, rto: 50, codCharges: 0, codPercent: 0 }] }] })));
  axios.post = (async (endpoint: string, body: any) => {
    if (endpoint.includes("/auth/login")) return { data: { token: "qa-only" } };
    if (endpoint.includes("addpickup")) return { data: { success: true } };
    if (endpoint.includes("orders/create")) {
      assert.deepEqual(shiprocketCreateContractErrors(body), {}, "Real create contract must be satisfied, not just the mock response");
      if (rejectValidationOnce) {
        rejectValidationOnce = false;
        throw new AxiosError("Request failed with status code 422", "ERR_BAD_REQUEST", undefined, undefined,
          { status: 422, data: { message: "Oops! Invalid Data.", errors: { shipping_address: ["Invalid address"] } }, headers: {}, statusText: "Unprocessable Entity", config: {} as any });
      }
      creates++;
      const r = { order_id: creates + 100, shipment_id: creates + 200, reference: body.order_id, awb: "", payload: { ...body } };
      if (lostCreate !== body.order_id) remote.set(String(r.shipment_id), r);
      if (createTimeout === body.order_id || lostCreate === body.order_id) throw new Error("ETIMEDOUT create");
      return { data: { order_id: r.order_id, shipment_id: r.shipment_id } };
    }
    if (endpoint.endsWith("orders/update/adhoc")) {
      paymentUpdates++;
      const r = [...remote.values()].find(r => r.reference === body.order_id)!; assert.ok(r); assert.equal(r.awb, "");
      assert.equal(body.partial_cod_collected, undefined); assert.equal(body.sub_total, 850);
      r.payload = { ...body, order_id: r.reference }; return { data: { success: true } };
    }
    if (endpoint.endsWith("orders/address/update")) {
      addressUpdates++;
      const r = [...remote.values()].find(r => r.order_id === body.order_id)!; assert.ok(r); assert.equal(r.awb, "");
      Object.assign(r.payload, { billing_customer_name: body.shipping_customer_name, billing_phone: body.shipping_phone, billing_email: body.shipping_email,
        billing_address: body.shipping_address, billing_address_2: body.shipping_address_2, billing_city: body.shipping_city, billing_state: body.shipping_state,
        billing_country: body.shipping_country, billing_pincode: body.shipping_pincode, billing_last_name: body.shipping_last_name });
      if (addressTimeout) throw new Error("ETIMEDOUT address update applied");
      return { data: { success: true } };
    }
    if (endpoint.includes("assign/awb")) {
      assigns++; const r = remote.get(String(body.shipment_id))!; assert.ok(r);
      if (!funded) return { data: { awb_assign_status: 0, response: { data: { error: "Your wallet balance is less than the minimum amount of Rs. 100" } } } };
      r.awb = `QA${r.shipment_id}`;
      if (assignTimeout === r.reference) throw new Error("ETIMEDOUT AWB");
      return { data: { awb_assign_status: 1, response: { data: { awb_code: r.awb } } } };
    }
    return { data: {} }; // label requests cannot return a PDF or touch storage
  }) as any;
  axios.get = (async (endpoint: string, config: any) => {
    if (endpoint.includes("courier/serviceability")) return {data:{data:{available_courier_companies:[{courier_name:"Amazon DS"},{courier_name:"Amazon DS 2"},{courier_name:"Amazon DS 3"}]}}};
    if (endpoint.endsWith("/orders")) return { data: { data: [...remote.values()].filter((r) => r.reference === config.params.filter).map((r) => ({ id: r.order_id, channel_order_id: r.reference, shipments: [{ id: r.shipment_id }] })) } };
    if (endpoint.includes("orders/show/")) {
      const r = [...remote.values()].find(r => String(r.order_id) === endpoint.split("/").pop())!; assert.ok(r);
      const p = r.payload;
      return { data: { data: { id: r.order_id, channel_order_id: r.reference, status: "NEW", total: ignorePartialPayment ? p.sub_total + 1 : p.sub_total, net_total: ignorePartialPayment ? p.sub_total + 1 : p.sub_total, payment_method: p.payment_method,
        partial_cod_collected: ignorePartialPayment ? null : p.partial_cod_collected ?? null,
        customer_name: [p.billing_customer_name,p.billing_last_name].filter(Boolean).join(" "), customer_phone: p.billing_phone, customer_email: p.billing_email, customer_address: p.billing_address,
        customer_address_2: p.billing_address_2, customer_city: p.billing_city, customer_state: p.billing_state, customer_country: p.billing_country, customer_pincode: p.billing_pincode,
        products: p.order_items, shipments: { id: r.shipment_id, order_id: r.order_id, status: "PENDING", awb: r.awb, weight: p.weight, length: p.length, breadth: p.breadth, height: p.height } } } };
    }
    const r = remote.get(endpoint.split("/").pop()!);
    return { data: { data: r ? { id: r.shipment_id, order_id: r.order_id, awb: r.awb, status: r.awb ? 1 : 11, courier_id: 42 } : {} } };
  }) as any;
  const input = (orderId: string, extra: Partial<CreateOrderInput> = {}): CreateOrderInput => ({
    userId: seller, orderId, orderDate: "2026-11-12", orderType: "B2C", paymentType: "cod",
    buyerName: "QA Buyer", buyerPhone: "9999999998", address: "QA", city: "Delhi", state: "Delhi", pincode: "110001",
    weight: 500, chargeableWeight: 500, length: 10, breadth: 10, height: 10,
    products: [{ name: "QA", quantity: 1, unitPrice: 899 }], orderAmount: 899, codAmount: 899,
    courierId: courier, pickupAddressId: pickup, preferredPickupDate: "2026-11-13", preferredPickupTime: "10:00 AM",
    rate: { forward: 99, rto: 50, freightCharge: 99, codCharges: 0, otherCharges: 0, totalCharge: 99, zone: "ROI" }, ...extra,
  });
  const balance = async () => Number((await db.select().from(wallets).where(eq(wallets.userId, seller)))[0].balance);
  const ageAttempt = async (orderId: string) => db.execute(sql`UPDATE booking_attempts SET updated_at=now()-interval '3 minutes' WHERE seller_order_id=${orderId}`);
  const releaseCooldown = async () => db.execute(sql`UPDATE provider_booking_blocks SET retry_after=now()-interval '1 minute'`);
  const savedAttempt = async (orderId: string) => (await db.execute(sql`SELECT * FROM booking_attempts WHERE seller_order_id=${orderId}`)).rows[0] as any;
  const normal = await createOrder(input("QA-NORMAL")); assert.ok(normal.awb); assert.equal(await balance(), 1901);
  await assert.rejects(() => createOrder(input("QA-NORMAL")), /already have an order/); assert.equal(creates, 1); assert.equal(await balance(), 1901);
  const [draft] = await db.insert(orders).values({ userId: seller, orderId: "QA-DRAFT", status: "draft" }).returning();
  const pending = input("QA-DRAFT", { draftId: draft.id });
  funded = false; await assert.rejects(() => createOrder(pending), /temporarily unavailable/);
  const stored = await savedAttempt(pending.orderId); assert.equal(stored.status, "awb_pending"); assert.ok(stored.provider_shipment_id); assert.ok(stored.provider_order_id); assert.equal(await balance(), 1901);
  const beforeRetryCreates = creates, beforeRetryAssigns = assigns;
  await assert.rejects(() => createOrder(pending), /temporarily unavailable/);
  await assert.rejects(() => createOrder(input("QA-SAME-ACCOUNT", { courierId: sameAccountCourier })), /temporarily unavailable/);
  assert.equal(creates, beforeRetryCreates); assert.equal(assigns, beforeRetryAssigns);
  funded = true; await createOrder(input("QA-OTHER-ACCOUNT", { courierId: secondCourier }));
  assert.equal(await balance(), 1802); await releaseCooldown();
  const resumed = await createOrder(pending); assert.equal(resumed.id, draft.id); assert.equal(resumed.systemOrderId, stored.system_order_id); assert.equal(creates, beforeRetryCreates + 1); assert.equal(await balance(), 1703);
  assert.equal(Number((await db.execute(sql`SELECT count(*) AS n FROM provider_booking_blocks`)).rows[0].n), 0);
  const [bulk] = await db.insert(orders).values({ userId: seller, orderId: "QA-CONCURRENT", status: "draft" }).returning();
  const concurrentInput = input("QA-CONCURRENT", { draftId: bulk.id }), beforeConcurrent = creates;
  const parallel = await Promise.allSettled([createOrder(concurrentInput), createOrder(concurrentInput)]);
  assert.equal(parallel.filter((r) => r.status === "fulfilled").length, 1); assert.equal(creates, beforeConcurrent + 1); assert.equal(await balance(), 1604);
  // Timeout after a remote AWB exists: reconcile it, don't POST assign again.
  const timeInput = input("QA-AWB-TIMEOUT");
  // The mock decides by saved reference after create, so set the timeout inside the POST wrapper.
  const post = axios.post; axios.post = (async (endpoint: string, body: any, config: any) => { if (endpoint.includes("orders/create")) assignTimeout = body.order_id; return post(endpoint, body, config); }) as any;
  await assert.rejects(() => createOrder(timeInput), /confirmation is pending/); axios.post = post;
  const timeoutAttempt = await savedAttempt(timeInput.orderId); assert.equal(timeoutAttempt.status, "unknown"); assert.equal(await balance(), 1604);
  await ageAttempt(timeInput.orderId); const beforeReconcileAssigns = assigns, beforeReconcileCreates = creates;
  const recovered = await createOrder(timeInput); assert.ok(recovered.awb); assert.equal(assigns, beforeReconcileAssigns); assert.equal(creates, beforeReconcileCreates); assert.equal(await balance(), 1505); assignTimeout = "";
  // Timeout after remote create but before IDs return: exact-reference lookup recovers it.
  axios.post = (async (endpoint: string, body: any, config: any) => { if (endpoint.includes("orders/create")) createTimeout = body.order_id; return post(endpoint, body, config); }) as any;
  await assert.rejects(() => createOrder(input("QA-CREATE-TIMEOUT")), /confirmation is pending/); axios.post = post;
  const beforeLookup = creates; await ageAttempt("QA-CREATE-TIMEOUT");
  assert.ok((await createOrder(input("QA-CREATE-TIMEOUT"))).awb); assert.equal(creates, beforeLookup); assert.equal(await balance(), 1406); createTimeout = "";
  // No remote match is not permission to issue another create.
  axios.post = (async (endpoint: string, body: any, config: any) => { if (endpoint.includes("orders/create")) lostCreate = body.order_id; return post(endpoint, body, config); }) as any;
  await assert.rejects(() => createOrder(input("QA-NO-MATCH")), /confirmation is pending/); axios.post = post;
  const beforeNoMatch = creates; await ageAttempt("QA-NO-MATCH"); await assert.rejects(() => createOrder(input("QA-NO-MATCH")), /confirmation is pending/); assert.equal(creates, beforeNoMatch); assert.equal(await balance(), 1406); lostCreate = "";
  const unresolved = await savedAttempt("QA-NO-MATCH"); assert.equal(unresolved.metadata.walletReservation.state, "held");
  // Test-only audited reconciliation: the stub deliberately created no remote
  // object. The booking code above never releases on a mere empty lookup.
  await db.execute(sql`UPDATE booking_attempts SET status='failed' WHERE id=${unresolved.id}`); await cleanupBookingFunds(unresolved.id);
  assert.equal((await savedAttempt("QA-NO-MATCH")).metadata.walletReservation.state,"released");
  funded = false; const edit = input("QA-EDIT"); await assert.rejects(() => createOrder(edit), /temporarily unavailable/);
  const beforeEdit = creates; await assert.rejects(() => createOrder({ ...edit, weight: 1000 }), /different details/); assert.equal(creates, beforeEdit);
  await releaseCooldown(); funded = true; await createOrder(edit); assert.equal(creates, beforeEdit); assert.equal(await balance(), 1307);
  // Historical failed records did not save external references: fail closed.
  await db.execute(sql`INSERT INTO booking_attempts(booking_key,user_id,seller_order_id,status) VALUES(${`order:${seller}:QA-LEGACY`},${seller},'QA-LEGACY','failed')`);
  const beforeLegacy = creates; await assert.rejects(() => createOrder(input("QA-LEGACY")), /support reconciliation/); assert.equal(creates, beforeLegacy);
  await db.update(wallets).set({ balance: "0" }).where(eq(wallets.userId, seller));
  await assert.rejects(() => createOrder(input("QA-NO-WALLET")), /Insufficient wallet balance/); assert.equal(creates, beforeLegacy);
  await db.insert(creditAccounts).values({ userId: seller, creditLimit: "150", usedCredit: "0", isActive: true });
  await createOrder(input("QA-CREDIT")); assert.equal(await balance(), -99);
  assert.equal(Number((await db.select().from(creditAccounts))[0].usedCredit), 99);
  // A paused account permits exactly one probe even under concurrent requests.
  await db.execute(sql`INSERT INTO provider_booking_blocks(account_id,reason,retry_after) VALUES(${account},'QA',now()-interval '1 minute')`);
  const probes = await Promise.all([claimProviderFundingProbe(account, randomUUID()), claimProviderFundingProbe(account, randomUUID())]); assert.equal(probes.filter(Boolean).length, 1);
  const ledger = (await db.execute(sql`SELECT count(*) AS n,sum(amount::numeric) AS amount FROM wallet_transactions WHERE type='debit'`)).rows[0];
  assert.equal(Number(ledger.n), 8); assert.equal(Number(ledger.amount), 792);
  // Exercise the actual bulk endpoint service, not only its shared create helper.
  await db.execute(sql`DELETE FROM provider_booking_blocks`);
  await db.update(wallets).set({ balance: "1000" }).where(eq(wallets.userId, seller));
  const bulkRows = await db.insert(orders).values(["QA-BULK-1", "QA-BULK-2"].map((orderId) => ({ userId: seller, orderId, status: "ready_to_ship", orderType: "b2c", paymentMode: "cod", pickupAddressId: pickup, weight: 500, dimensions: { length: 10, breadth: 10, height: 10 }, declaredValue: "899", codAmount: "899", items: [{ name: "QA", quantity: 1, unitPrice: 899 }], deliveryAddress: { contactName: "QA Buyer", phone: "9999999998", addressLine1: "QA", city: "Delhi", state: "Delhi", pincode: "110001" } }))).returning();
  const bulkItems = bulkRows.map((r) => ({ orderId: r.id, courierId: courier, rate: input(r.orderId).rate }));
  for (const row of bulkRows) await confirmSellerOrder(row.id, seller);
  funded = false; const beforeBulk = creates;
  const failedBulk = await shipDrafts(bulkItems, seller); assert.equal(failedBulk.failedCount, 2); assert.equal(creates, beforeBulk + 1); assert.equal(await balance(), 1000);
  for (const row of bulkRows) assert.equal(serializeOrder((await db.select().from(orders).where(eq(orders.id, row.id)))[0]).sellerConfirmed, true);
  await releaseCooldown(); funded = true;
  const resumedBulk = await shipDrafts(bulkItems, seller); assert.equal(resumedBulk.successCount, 2); assert.equal(creates, beforeBulk + 2); assert.equal(await balance(), 802);
  for (const row of bulkRows) {
    const booked = (await db.select().from(orders).where(eq(orders.id, row.id)))[0];
    assert.equal(serializeOrder(booked).sellerConfirmed, false); assert.ok((booked.metadata as any).sellerConfirmation.confirmedAt);
  }
  console.log("PASS: confirmed full-COD bulk drafts retain confirmation on failure, book through unchanged booking/wallet services, preserve audit and leave Confirmed after success");
  // A new local draft with the same seller reference cannot bypass a pending booking.
  await db.execute(sql`INSERT INTO booking_attempts(booking_key,user_id,seller_order_id,status,provider_slug) VALUES(${`draft:${randomUUID()}`},${seller},'QA-RECREATED','awb_pending','shiprocket')`);
  const beforeRecreated = creates; await assert.rejects(() => createOrder(input("QA-RECREATED")), /earlier booking/); assert.equal(creates, beforeRecreated);
  // Admin-assessed debt may exceed the credit limit, but cannot be spent on
  // single, draft or bulk bookings. Provider create must never be called.
  await adjustWallet({userId:seller,type:TransactionType.DEBIT,amount:1000,reason:"QA assessed debt",adminId:randomUUID(),idempotencyKey:randomUUID()});
  assert.equal(await balance(),-198);assert.equal(Number((await db.select().from(creditAccounts))[0].usedCredit),198);
  const beforeOverLimit=creates;
  await assert.rejects(()=>createOrder(input("QA-OVER-LIMIT-SINGLE")),/Insufficient wallet balance/);
  const [blockedDraft]=await db.insert(orders).values({userId:seller,orderId:"QA-OVER-LIMIT-DRAFT",status:"draft"}).returning();
  await assert.rejects(()=>createOrder(input("QA-OVER-LIMIT-DRAFT",{draftId:blockedDraft.id})),/Insufficient wallet balance/);
  const [blockedBulk]=await db.insert(orders).values({userId:seller,orderId:"QA-OVER-LIMIT-BULK",status:"ready_to_ship",orderType:"b2c",paymentMode:"cod",pickupAddressId:pickup,weight:500,dimensions:{length:10,breadth:10,height:10},declaredValue:"899",codAmount:"899",items:[{name:"QA",quantity:1,unitPrice:899}],deliveryAddress:{contactName:"QA Buyer",phone:"9999999998",addressLine1:"QA",city:"Delhi",state:"Delhi",pincode:"110001"}}).returning();
  const blockedResult=await shipDrafts([{orderId:blockedBulk.id,courierId:courier,rate:input(blockedBulk.orderId).rate}],seller);assert.equal(blockedResult.failedCount,1);assert.equal(creates,beforeOverLimit);assert.equal(await balance(),-198);
  await adjustWallet({userId:seller,type:TransactionType.CREDIT,amount:147,reason:"QA repayment restores booking capacity",adminId:randomUUID(),idempotencyKey:randomUUID()});assert.equal(await balance(),-51);
  await createOrder(input("QA-REPAID-BOOKING"));assert.equal(await balance(),-150);assert.equal(creates,beforeOverLimit+1);
  // Full corrected-draft flow: original funding rejection -> edit -> timeout
  // after address update -> same-shipment retry. No money until a confirmed AWB.
  await db.execute(sql`DELETE FROM provider_booking_blocks`);
  await adjustWallet({ userId: seller, type: TransactionType.CREDIT, amount: 1000, reason: "QA correction funding", adminId: randomUUID(), idempotencyKey: randomUUID() });
  const [correctionDraft] = await db.insert(orders).values({ userId: seller, orderId: "QA-ADDRESS-CORRECTION", status: "ready_to_ship", declaredValue: "899", codAmount: "899", items: input("QA").products,
    metadata: { source: { platform: "shopify" }, storeOrder: { subtotal: 899, totalAmount: 899, discountAmount: 0 }, discountIncludedInTotal: true, audit: "preserved" } }).returning();
  const originalCorrection = input(correctionDraft.orderId, { draftId: correctionDraft.id });
  funded = false; await assert.rejects(() => createOrder(originalCorrection), /temporarily unavailable/);
  const correctionCheckpoint = await savedAttempt(correctionDraft.orderId); const correctionBalance = await balance();
  await updateDraftOrder(correctionDraft.id, { ...originalCorrection, address: "Corrected QA address", discount: undefined });
  const updatedDraft = (await db.select().from(orders).where(eq(orders.id, correctionDraft.id)))[0];
  assert.equal((updatedDraft.metadata as any).audit, "preserved"); assert.equal((updatedDraft.metadata as any).storeOrder.totalAmount, 899);
  const correction = { ...originalCorrection, address: "Corrected QA address", courierId: sameAccountCourier };
  const correctionCreates = creates, correctionAssigns = assigns;
  // Old checkpoints with no verified baseline remain blocked until an audited repair.
  await db.execute(sql`UPDATE booking_attempts SET metadata=metadata-'immutableFingerprint' WHERE id=${correctionCheckpoint.id}`);
  await assert.rejects(() => createOrder(correction), /different details/); assert.equal(addressUpdates, 0);
  await db.execute(sql`UPDATE booking_attempts SET metadata=metadata||${JSON.stringify({ immutableFingerprint: correctionCheckpoint.metadata.immutableFingerprint })}::jsonb WHERE id=${correctionCheckpoint.id}`);
  await assert.rejects(() => createOrder({ ...correction, courierId: secondCourier }), /different details/); assert.equal(addressUpdates, 0);
  await assert.rejects(() => createOrder({ ...correction, orderAmount: 900 }), /different details/); assert.equal(addressUpdates, 0);
  await assert.rejects(() => createOrder({ ...correction, buyerPhone: "9999999997" }), /different details/); assert.equal(addressUpdates, 0);
  await releaseCooldown(); funded = true; addressTimeout = true;
  await assert.rejects(() => createOrder(correction), /confirmation is pending/);
  assert.equal(addressUpdates, 1); assert.equal(assigns, correctionAssigns); assert.equal(creates, correctionCreates); assert.equal(await balance(), correctionBalance);
  assert.equal((await savedAttempt(correction.orderId)).metadata.requestFingerprint, correctionCheckpoint.metadata.requestFingerprint);
  addressTimeout = false; await ageAttempt(correction.orderId); await releaseCooldown();
  const results = await Promise.allSettled([createOrder(correction), createOrder(correction)]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1, JSON.stringify(results.map(r => r.status === "rejected" ? r.reason?.message : "success")));
  const correctedOrder = (results.find(r => r.status === "fulfilled") as PromiseFulfilledResult<any>).value;
  assert.equal(correctedOrder.systemOrderId, correctionCheckpoint.system_order_id); assert.equal(correctedOrder.id, correctionDraft.id);
  assert.equal(correctedOrder.metadata.storeOrder.totalAmount, 899); assert.equal(correctedOrder.metadata.discountIncludedInTotal, true);
  assert.equal(addressUpdates, 1); assert.equal(assigns, correctionAssigns + 1); assert.equal(creates, correctionCreates); assert.equal(await balance(), correctionBalance - 99);
  assert.ok((await savedAttempt(correction.orderId)).metadata.addressVerifiedAt);
  console.log("PASS: address-only draft edit preserves Shopify metadata; legacy/account/amount guards; applied-but-timeout address read-back; same remote shipment and reference; concurrent retry exactly one AWB and wallet debit");
  const beforePartial = await balance();
  const [partialDraft] = await db.insert(orders).values({ userId: seller, orderId: "QA-PARTIAL-DRAFT", status: "ready_to_ship", declaredValue: "899", codAmount: "850", items: input("QA").products }).returning();
  const partialInput = input(partialDraft.orderId, { draftId: partialDraft.id, codAmount: 850 });
  await confirmSellerOrder(partialDraft.id, seller);
  ignorePartialPayment = true;
  const partialCreates = creates, partialAssigns = assigns;
  for (let retry = 0; retry < 2; retry++) await assert.rejects(() => createOrder(partialInput), /Remaining COD amount/);
  assert.equal(serializeOrder((await db.select().from(orders).where(eq(orders.id, partialDraft.id)))[0]).sellerConfirmed, true);
  assert.equal(creates, partialCreates + 1); assert.equal(assigns, partialAssigns); assert.equal(await balance(), beforePartial);
  const partialCheckpoint = await savedAttempt(partialDraft.orderId); assert.equal(partialCheckpoint.status, "awb_pending");
  ignorePartialPayment = false;
  const partialBooked = await createOrder(partialInput);
  assert.equal(serializeOrder(partialBooked).sellerConfirmed, false); assert.ok((partialBooked.metadata as any).sellerConfirmation.confirmedAt);
  assert.equal(partialBooked.id, partialDraft.id); assert.equal(Number(partialBooked.declaredValue), 899); assert.equal(Number(partialBooked.codAmount), 850);
  assert.equal((partialBooked.metadata as any).providerRawResponse.paymentVerification.paid, 49);
  assert.equal(creates, partialCreates + 1); assert.equal(assigns, partialAssigns + 1); assert.equal(await balance(), beforePartial - 99);
  const [partialBulk] = await db.insert(orders).values({ userId: seller, orderId: "QA-PARTIAL-BULK", status: "ready_to_ship", orderType: "b2c", paymentMode: "cod", pickupAddressId: pickup,
    weight: 500, dimensions: { length: 10, breadth: 10, height: 10 }, declaredValue: "899", codAmount: "850", items: input("QA").products,
    deliveryAddress: { contactName: "QA Buyer", phone: "9999999998", addressLine1: "QA", city: "Delhi", state: "Delhi", pincode: "110001" } }).returning();
  const partialBulkResult = await shipDrafts([{ orderId: partialBulk.id, courierId: courier, rate: input("QA").rate }], seller);
  assert.equal(partialBulkResult.successCount, 1); assert.equal(await balance(), beforePartial - 198);
  const savedPartialBulk = (await db.select().from(orders).where(eq(orders.id, partialBulk.id)))[0];
  assert.equal(Number(savedPartialBulk.codAmount), 850); assert.equal((savedPartialBulk.metadata as any).providerRawResponse.paymentVerification.collectable, 850);
  assert.equal((partialBooked.metadata as any).courierPaymentSnapshot.originalOrderTotal, 899);
  assert.equal((partialBooked.metadata as any).financialSnapshot.paid, 49);
  console.log("PASS: partial-COD draft/bulk sends remaining amount, wrong remote total blocks AWB/debit, local invoice/advance audit and exactly-once wallet charge");
  // The production incident: definitive 422 before create leaves the draft
  // retryable. No wallet debit, no provider IDs, no manual DB reset/backfill.
  const [rejectedDraft] = await db.insert(orders).values({ userId: seller, orderId: "QA-REVAMP-422", status: "ready_to_ship", declaredValue: "899", codAmount: "850", items: input("QA").products }).returning();
  const retryInput = input(rejectedDraft.orderId, { draftId: rejectedDraft.id, codAmount: 850 });
  const beforeRejectedBalance = await balance(), beforeRejectedCreates = creates, beforeRejectedAssigns = assigns;
  rejectValidationOnce = true;
  await assert.rejects(() => createOrder(retryInput), /Invalid fields: shipping_address/);
  const rejectedAttempt = await savedAttempt(rejectedDraft.orderId);
  assert.equal(rejectedAttempt.status, "failed"); assert.equal(rejectedAttempt.metadata.shiprocketPhase, "rejected");
  assert.match(rejectedAttempt.error, /Invalid fields: shipping_address/);
  assert.equal(rejectedAttempt.provider_order_id, null); assert.equal(rejectedAttempt.provider_shipment_id, null);
  assert.equal(rejectedAttempt.metadata.walletReservation.state, "released");
  assert.equal(creates, beforeRejectedCreates); assert.equal(assigns, beforeRejectedAssigns); assert.equal(await balance(), beforeRejectedBalance);
  const retried = await createOrder(retryInput);
  assert.equal(retried.systemOrderId, rejectedAttempt.system_order_id); assert.equal(retried.id, rejectedDraft.id);
  assert.equal(creates, beforeRejectedCreates + 1); assert.equal(assigns, beforeRejectedAssigns + 1); assert.equal(await balance(), beforeRejectedBalance - 99);
  // Partial-COD pending shipment + corrected address must reuse the same remote
  // order, preserve the verified split, and charge the wallet once.
  const editPartial = input("QA-PARTIAL-ADDRESS", { codAmount: 850 });
  funded = false; await assert.rejects(() => createOrder(editPartial), /temporarily unavailable/);
  const beforePartialEditCreates = creates, beforePartialEditBalance = await balance(), beforePartialEditUpdates = addressUpdates;
  await releaseCooldown(); funded = true;
  const editedPartial = await createOrder({ ...editPartial, address: "Corrected partial COD address", courierId: sameAccountCourier });
  assert.equal(creates, beforePartialEditCreates); assert.equal(addressUpdates, beforePartialEditUpdates + 1);
  assert.equal(Number(editedPartial.codAmount), 850); assert.equal(await balance(), beforePartialEditBalance - 99);
  console.log("PASS: revamp schema checked on every single/draft/bulk create; 422 retains field diagnostics/no debit and retries original draft/reference; partial-COD address correction reuses shipment and preserves split");
  await adjustWallet({ userId: seller, type: TransactionType.CREDIT, amount: 1000, reason: "QA payment-mode regression coverage", adminId: randomUUID(), idempotencyKey: randomUUID() });
  const modeBalance = await balance();
  const dynamicPartial = await createOrder(input("QA-DYNAMIC-PARTIAL", { orderAmount: 1228.48, codAmount: 1126.72, products: [{ name: "QA decimal-price item", quantity: 1, unitPrice: 1228.48 }] }));
  assert.equal((dynamicPartial.metadata as any).providerRawResponse.paymentVerification.paid, 101.76);
  assert.equal(Number(dynamicPartial.codAmount), 1126.72);
  await createOrder(input("QA-PREPAID-SINGLE", { paymentType: "prepaid", codAmount: 0 }));
  const [prepaidDraft] = await db.insert(orders).values({ userId: seller, orderId: "QA-PREPAID-DRAFT", status: "draft" }).returning();
  await createOrder(input(prepaidDraft.orderId, { draftId: prepaidDraft.id, paymentType: "prepaid", codAmount: 0 }));
  const [prepaidBulk] = await db.insert(orders).values({ userId: seller, orderId: "QA-PREPAID-BULK", status: "ready_to_ship", orderType: "b2c", paymentMode: "prepaid", pickupAddressId: pickup,
    weight: 500, dimensions: { length: 10, breadth: 10, height: 10 }, declaredValue: "899", codAmount: "0", items: input("QA").products,
    deliveryAddress: { contactName: "QA Buyer", phone: "9999999998", addressLine1: "QA", city: "Delhi", state: "Delhi", pincode: "110001" } }).returning();
  assert.equal((await shipDrafts([{ orderId: prepaidBulk.id, courierId: courier, rate: input("QA").rate }], seller)).successCount, 1);
  assert.equal(await balance(), modeBalance - 396);
  console.log("PASS: arbitrary decimal advance amount (101.76, not hardcoded 49); prepaid single/draft/bulk regression and exact wallet debits");
  funded = false;
  await releaseCooldown();
  const legacyPartial = input("QA-LEGACY-PARTIAL", { codAmount: 850 });
  await assert.rejects(() => createOrder(legacyPartial), /temporarily unavailable|wallet balance/);
  const legacyAttempt = await savedAttempt(legacyPartial.orderId);
  const legacyRemote = remote.get(legacyAttempt.provider_shipment_id)!; legacyRemote.payload.sub_total = 899;
  await db.execute(sql`UPDATE booking_attempts SET metadata=metadata-'shiprocketPayloadVersion' WHERE id=${legacyAttempt.id}`);
  const migrationCreates = creates, migrationBalance = await balance();
  funded = true; await releaseCooldown();
  const migrated = await createOrder(legacyPartial);
  assert.ok(migrated.awb); assert.equal(creates, migrationCreates); assert.equal(paymentUpdates, 1);
  assert.equal(legacyRemote.payload.sub_total, 850); assert.equal(Number(migrated.declaredValue), 899);
  assert.equal((migrated.metadata as any).financialSnapshot.paid, 49); assert.equal(await balance(), migrationBalance - 99);
  console.log("PASS: legacy pending invoice-total COD is corrected in place under original claim, no duplicate create, original invoice/advance retained and exactly one debit");
  await db.update(wallets).set({balance:"99"}).where(eq(wallets.userId,seller));
  await db.update(creditAccounts).set({isActive:false}).where(eq(creditAccounts.userId,seller));
  const priceRecovery=input("QA-REVIEWED-COURIER-PRICE",{codAmount:850});
  funded=false;await assert.rejects(()=>createOrder(priceRecovery),/temporarily unavailable/);funded=true;await releaseCooldown();
  const recoveryCreates=creates,recoveryAssigns=assigns;
  await db.update(b2cPricing).set({zoneRates:[{zone:"ROI",slabRates:[{forward:101,rto:50,codCharges:0,codPercent:0}]}]}).where(eq(b2cPricing.courierId,sameAccountCourier));
  const higher={...priceRecovery,courierId:sameAccountCourier,rate:{...priceRecovery.rate,forward:101,freightCharge:101,totalCharge:101}};
  await assert.rejects(()=>createOrder(higher),/Insufficient wallet balance/);
  assert.equal((await savedAttempt(priceRecovery.orderId)).status,"awb_pending");assert.equal(creates,recoveryCreates);assert.equal(assigns,recoveryAssigns);
  await adjustWallet({userId:seller,type:TransactionType.CREDIT,amount:2,reason:"QA approved price difference",adminId:randomUUID(),idempotencyKey:randomUUID()});
  const higherBooked=await createOrder(higher);assert.ok(higherBooked.awb);assert.equal(creates,recoveryCreates);assert.equal(await balance(),0);
  assert.equal((higherBooked.rateSnapshot as any)?.totalCharge,101);
  await db.update(b2cPricing).set({zoneRates:[{zone:"ROI",slabRates:[{forward:97,rto:50,codCharges:0,codPercent:0}]}]}).where(eq(b2cPricing.courierId,sameAccountCourier));
  await adjustWallet({userId:seller,type:TransactionType.CREDIT,amount:99,reason:"QA cheaper recovery",adminId:randomUUID(),idempotencyKey:randomUUID()});
  const cheaper=input("QA-CHEAPER-COURIER",{codAmount:850});funded=false;await assert.rejects(()=>createOrder(cheaper),/temporarily unavailable/);funded=true;await releaseCooldown();
  const cheaperCreates=creates;await createOrder({...cheaper,courierId:sameAccountCourier,rate:{...cheaper.rate,forward:97,freightCharge:97,totalCharge:97}});
  assert.equal(creates,cheaperCreates);assert.equal(await balance(),2);
  const cheaperHold=(await savedAttempt(cheaper.orderId)).metadata.walletReservation;assert.equal(cheaperHold.amount,99);assert.equal(cheaperHold.chargeAmount,97);assert.equal(cheaperHold.state,"settled");
  await db.update(b2cPricing).set({zoneRates:[{zone:"ROI",slabRates:[{forward:99,rto:50,codCharges:0,codPercent:0}]}]}).where(eq(b2cPricing.courierId,sameAccountCourier));
  console.log("PASS: reviewed higher/lower courier price recovery keeps original shipment; insufficient difference stays retryable; retain larger hold until confirmation and debit only confirmed reviewed price");
  const beforeInvalid = creates, invalidBalance = await balance();
  await assert.rejects(() => createOrder(input("QA-TAMPERED", { rate: { ...input("QA").rate, totalCharge: 0 } })), /Refresh courier rates/);
  await db.update(users).set({ plan: "unpriced" }).where(eq(users.id, seller));
  await assert.rejects(() => createOrder(input("QA-NO-PLAN-RATE")), /assigned plan/);
  await db.update(users).set({ plan: "basic" }).where(eq(users.id, seller));
  const [invalidBulk] = await db.insert(orders).values({ userId: seller, orderId: "QA-INVALID-BULK", status: "ready_to_ship", orderType: "b2c", paymentMode: "cod", pickupAddressId: pickup,
    weight: 500, dimensions: { length: 10, breadth: 10, height: 10 }, declaredValue: "899", codAmount: "899", items: [{ name: "QA", quantity: 0, unitPrice: 899 }],
    deliveryAddress: { contactName: "QA Buyer", phone: "123", addressLine1: "QA", city: "Delhi", state: "Delhi", pincode: "110001" } }).returning();
  const invalidResult = await shipDrafts([{ orderId: invalidBulk.id, courierId: courier, rate: input("QA").rate }], seller);
  assert.equal(invalidResult.failedCount,1); assert.equal(creates,beforeInvalid); assert.equal(await balance(),invalidBalance);
  // Independent orders compete for the same funds, not just the same draft.
  await db.update(creditAccounts).set({ isActive: false }).where(eq(creditAccounts.userId,seller));
  await db.update(wallets).set({ balance: "99" }).where(eq(wallets.userId,seller));
  const beforeCompeting=creates;
  const competing = await Promise.allSettled([createOrder(input("QA-FUNDS-A")),createOrder(input("QA-FUNDS-B"))]);
  assert.equal(competing.filter(r=>r.status==="fulfilled").length,1); assert.equal(creates,beforeCompeting+1); assert.equal(await balance(),0);
  await adjustWallet({userId:seller,type:TransactionType.CREDIT,amount:99,reason:"QA reservation reconciliation",adminId:randomUUID(),idempotencyKey:randomUUID()});
  axios.post=(async(endpoint:string,body:any,config:any)=>{if(endpoint.includes("orders/create"))createTimeout=body.order_id;return post(endpoint,body,config);}) as any;
  await assert.rejects(()=>createOrder(input("QA-HELD-UNKNOWN")),/confirmation is pending/);axios.post=post;
  const held=await savedAttempt("QA-HELD-UNKNOWN"),heldCreates=creates;assert.equal(held.metadata.walletReservation.state,"held");assert.equal(await balance(),99);
  await assert.rejects(()=>createOrder(input("QA-CANNOT-SPEND-HOLD")),/Insufficient wallet balance/);assert.equal(creates,heldCreates);
  // Recording an assessed debt cannot prevent completion/debit of the already
  // reserved remote shipment, but may not authorize another new shipment.
  await adjustWallet({userId:seller,type:TransactionType.DEBIT,amount:200,reason:"QA debt during pending shipment",adminId:randomUUID(),idempotencyKey:randomUUID()});
  assert.equal(await balance(),-101);await ageAttempt("QA-HELD-UNKNOWN");createTimeout="";
  await db.update(b2cPricing).set({zoneRates:[{zone:"ROI",slabRates:[{forward:101,rto:50,codCharges:0,codPercent:0}]}]}).where(eq(b2cPricing.courierId,courier));
  assert.ok((await createOrder(input("QA-HELD-UNKNOWN"))).awb);assert.equal(creates,heldCreates);assert.equal(await balance(),-200);
  assert.equal((await savedAttempt("QA-HELD-UNKNOWN")).metadata.walletReservation.state,"settled");
  assert.deepEqual((await savedAttempt("QA-HELD-UNKNOWN")).metadata.bookingPricingAudit,held.metadata.bookingPricingAudit,"Card edits must not rewrite a pending shipment's original commercial audit");
  await db.update(b2cPricing).set({zoneRates:[{zone:"ROI",slabRates:[{forward:99,rto:50,codCharges:0,codPercent:0}]}]}).where(eq(b2cPricing.courierId,courier));
  await assert.rejects(()=>createOrder(input("QA-DEBT-BLOCKS-NEW")),/Insufficient wallet balance/);assert.equal(creates,heldCreates);
  console.log("PASS: authoritative plan/rate tamper rejection; shared bulk field validation; two different concurrent orders cannot spend the same funds; unknown holds retained; reserved shipment reconciles after assessed debt; exact single debit and no new spending");
  // Same real single/draft/bulk booking paths, now beyond the final weight slab.
  await db.update(wallets).set({balance:"2000"}).where(eq(wallets.userId,seller));
  const tailCard = {weightSlabs:[{minWeight:0,maxWeight:500}],zoneRates:[{zone:"ROI",slabRates:[{forward:99,rto:50,codCharges:0,codPercent:0}],additionalWeight:500,additionalRate:20,additionalRtoRate:10}]};
  await db.update(b2cPricing).set(tailCard).where(eq(b2cPricing.courierId,courier));
  const tailRate = {...configuredB2cRate(tailCard as any,{id:"ROI",code:"ROI"},1100,"cod",899)!.rate,zone:"ROI"};
  assert.equal(tailRate.totalCharge,139);assert.equal(tailRate.rto,70);
  for (const paymentType of ["prepaid","cod"] as const) {
    const choices=await fetchAvailableCouriers({origin:"394101",destination:"110001",weight:1100,length:10,breadth:10,height:10,paymentType,orderAmount:899,orderType:"B2C",plan:"basic"});
    const quoted=choices.find(c=>c.courierId===courier)!;
    assert.ok(quoted,"Finite last slab must not hide an otherwise serviceable courier");
    assert.equal(quoted.rate.forward,139);assert.equal(quoted.rate.freightCharge,139);assert.equal(quoted.rate.rto,70);assert.equal(quoted.rate.totalCharge,139);
  }
  const tailStart=await balance();
  for (const [suffix,paymentType,codAmount] of [["COD","cod",899],["PARTIAL","cod",850],["PREPAID","prepaid",0]] as const) {
    const booked=await createOrder(input(`QA-TAIL-${suffix}`,{weight:1100,paymentType,codAmount,rate:tailRate}));
    assert.ok(booked.awb);assert.equal((booked.rateSnapshot as any).freightCharge,139);assert.equal((booked.rateSnapshot as any).rto,70);
    const captured=await resolvePricingAuditSnapshot(booked.metadata);
    assert.equal((captured!.pricingCard as any).selectedZoneRate.additionalRate,20);
    assert.equal((captured!.weightPricing as any).additionalUnits,2);
    const shipment=[...remote.values()].find(r=>r.awb===booked.awb)!;
    assert.equal(shipment.payload.sub_total,paymentType==="cod"?codAmount:899);
  }
  const [tailDraft]=await db.insert(orders).values({userId:seller,orderId:"QA-TAIL-BULK",status:"ready_to_ship",orderType:"b2c",paymentMode:"cod",pickupAddressId:pickup,
    weight:1100,dimensions:{length:10,breadth:10,height:10},declaredValue:"899",codAmount:"850",items:[{name:"QA Tail",quantity:1,unitPrice:899}],
    deliveryAddress:{contactName:"QA Buyer",phone:"9999999999",addressLine1:"QA address lane 123",city:"Delhi",state:"Delhi",pincode:"110001"}}).returning();
  const tailBulk=await shipDrafts([{orderId:tailDraft.id,courierId:courier,rate:tailRate}],seller);
  assert.equal(tailBulk.successCount,1);assert.equal(await balance(),tailStart-139*4);
  await assert.rejects(()=>createOrder(input("QA-TAIL-TAMPERED",{weight:1100})),/Refresh courier rates/);
  console.log("PASS: additional-weight real single/full-COD/partial-COD/prepaid and bulk booking; exact Forward/RTO snapshots, immutable tail terms, original buyer collectible, authoritative tamper rejection and one wallet debit per shipment");
  await new Promise((resolve) => setTimeout(resolve, 1000));
  console.log("PASS: actual single/draft/bulk booking service, normal AWB, funding cooldown shared across couriers/account isolation, durable IDs, same-shipment retry, concurrent calls, AWB/create timeout reconciliation, no-match/edited/legacy fail-closed, seller wallet/credit and exactly-once debits; no real courier or storage writes");
} finally {
  axios.post = originalPost; axios.get = originalGet;
  await disconnectDB().catch(() => {});
  await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => {}); await client.end();
}
