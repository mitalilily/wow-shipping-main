/** Run only against a disposable database whose name ends in _shipmozo_test.
 * Copy schema only, never production rows. All carrier requests are intercepted.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import axios from "axios";
import { eq, sql } from "drizzle-orm";
import { connectDB, disconnectDB, db } from "../config/db.js";
import {
  users,
  orders,
  locations,
  b2cZones,
  b2cPricing,
  pickupAddresses,
  wallets,
  couriers,
  platformSettings,
} from "../db/schema.js";
import {
  saveShipmozoConfig,
  shipmozoAccount,
  importShipmozoCouriers,
} from "../services/shipmozoAccount.js";
import {
  createOrder,
  type CreateOrderInput,
} from "../services/orderCreation.js";
import {
  quoteShipmozoReturn,
  bookShipmozoReturn,
} from "../services/shipmozoReturns.js";

const target = process.env.TEST_DATABASE_URL;
if (!target || !new URL(target).pathname.endsWith("_shipmozo_test"))
  throw new Error(
    "Set TEST_DATABASE_URL to an isolated _shipmozo_test database",
  );
process.env.DATABASE_URL = target;
process.env.DATABASE_SSL = "false";
process.env.LIVE_COURIER_BOOKING_ENABLED = "true";
process.env.STORE_CREDENTIALS_KEY = "isolated-test-key-not-production";
for (const key of [
  "S3_ENDPOINT",
  "S3_ACCESS_KEY_ID",
  "S3_SECRET_ACCESS_KEY",
  "S3_BUCKET",
  "S3_KEY_PREFIX",
])
  delete process.env[key];
const original = axios.request;
const calls: Array<{ path: string; data: any }> = [];
let pushed = 0,
  assigned = 0,
  returns = 0;
let failAssignment = false;
(axios as any).request = async (request: any) => {
  if (!request.url.startsWith("https://shipping-api.com/app/api/v1/"))
    throw new Error("Unexpected external request blocked");
  const path = new URL(request.url).pathname.split("/api/v1")[1];
  const data = request.data || {};
  calls.push({ path, data });
  let payload: any;
  switch (path) {
    case "/rate-calculator":
      payload = [
        {
          id: "100",
          name: "QA Courier",
          pickups_automatically_scheduled: "NO",
          total_charges: 20,
        },
      ];
      break;
    case "/create-warehouse":
      payload = { warehouse_id: "warehouse1" };
      break;
    case "/push-order":
      payload = { order_id: `remote${++pushed}` };
      break;
    case "/push-return-order":
      payload = { order_id: `return${++returns}` };
      break;
    case "/assign-courier":
      assigned++;
      if (failAssignment)
        throw new Error("Simulated timeout after the assignment request");
      payload = { awb_number: `QAAWB${assigned}` };
      break;
    case "/get-return-reason":
      payload = [{ id: 1, name: "Customer requested return" }];
      break;
    default:
      if (path.startsWith("/get-order-label/"))
        payload = [
          {
            label:
              "data:application/pdf;base64," +
              Buffer.from("%PDF-1.7\nmock carrier label").toString("base64"),
          },
        ];
      else throw new Error(`Unexpected carrier path ${path}`);
  }
  return { data: { result: "1", message: "Success", data: payload } };
};
await connectDB();
try {
  assert.equal(
    Number((await db.execute(sql`SELECT count(*) AS n FROM users`)).rows[0].n),
    0,
    "Scratch database must have no users",
  );
  await saveShipmozoConfig({
    publicKey: "isolated-test-public",
    privateKey: "isolated-test-private",
    enabled: true,
  });
  const { account } = await shipmozoAccount();
  await importShipmozoCouriers(
    [{ id: "100", name: "QA Courier" }],
    "b2c",
    account.accountId,
  );
  await importShipmozoCouriers(
    [{ id: "100", name: "QA Courier" }],
    "b2c",
    account.accountId,
  );
  const services = await db.select().from(couriers);
  assert.equal(services.length, 1, "Catalog imports must be idempotent");
  const user = randomUUID();
  await db
    .insert(users)
    .values({
      id: user,
      name: "Test Seller",
      email: "integration@example.invalid",
      plan: "basic",
      isActive: true,
    });
  await db
    .insert(wallets)
    .values({ userId: user, balance: "500", currency: "INR" });
  await db.insert(locations).values([
    { pincode: "110001", city: "Delhi", state: "Delhi", isActive: true },
    { pincode: "110002", city: "Delhi", state: "Delhi", isActive: true },
  ]);
  const [zone] = await db
    .insert(b2cZones)
    .values({ code: "WITHIN_CITY", name: "Within City" })
    .returning();
  await db
    .insert(b2cPricing)
    .values({
      courierId: services[0].id,
      plan: "basic",
      otherCharges: "0",
      weightSlabs: [{ minWeight: 0, maxWeight: 500 }],
      zoneRates: [
        {
          zone: zone.code,
          slabRates: [{ forward: 100, rto: 80, codCharges: 20, codPercent: 0 }],
        },
      ],
    });
  const [pickup] = await db
    .insert(pickupAddresses)
    .values({
      userId: user,
      nickname: "QA warehouse",
      contactName: "Test Seller",
      phone: "9999999999",
      email: "seller@example.invalid",
      addressLine1: "Test warehouse street",
      city: "Delhi",
      state: "Delhi",
      pincode: "110001",
      country: "India",
      isActive: true,
      isSameAsRto: true,
    })
    .returning();
  const rate = {
    forward: 100,
    rto: 80,
    codCharges: 20,
    otherCharges: 0,
    freightCharge: 100,
    totalCharge: 120,
    zone: "WITHIN_CITY",
  };
  const input: CreateOrderInput = {
    userId: user,
    orderId: "TEST1",
    orderDate: new Date().toISOString().slice(0, 10),
    orderType: "B2C",
    paymentType: "cod",
    buyerName: "Test Buyer",
    buyerPhone: "9999999998",
    buyerEmail: "buyer@example.invalid",
    address: "Test buyer street",
    city: "Delhi",
    state: "Delhi",
    pincode: "110002",
    weight: 500,
    length: 10,
    breadth: 10,
    height: 10,
    chargeableWeight: 500,
    products: [
      { name: "Cotton shirt", quantity: 1, unitPrice: 200, hsn: "61091000" },
    ],
    orderAmount: 200,
    codAmount: 150,
    courierId: services[0].id,
    pickupAddressId: pickup.id,
    preferredPickupDate: new Date(Date.now() + 86400000)
      .toISOString()
      .slice(0, 10),
    preferredPickupTime: "10:00",
    rate,
  };
  const concurrent = await Promise.allSettled([
    createOrder({ ...input }),
    createOrder({ ...input }),
  ]);
  assert.equal(concurrent.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(pushed, 1);
  assert.equal(assigned, 1);
  const forward = (await db.select().from(orders))[0];
  assert.equal(forward.awb, "QAAWB1");
  assert.equal(forward.codAmount, "150.00");
  assert.equal(
    Number((await db.select().from(wallets))[0].balance),
    380,
    "Only one 120 INR booking debit",
  );
  assert.equal(
    calls.find((c) => c.path === "/push-order")!.data.cod_amount,
    150,
  );
  await db
    .update(orders)
    .set({ status: "delivered" })
    .where(eq(orders.id, forward.id));
  const returnInput = { request: "REFUND", reasonId: "1", qc: true };
  const quote = await quoteShipmozoReturn(user, forward.id, returnInput);
  assert.equal(quote.offers.length, 1);
  assert.equal(quote.offers[0].total, 100);
  const returned = await bookShipmozoReturn(user, forward.id, {
    ...returnInput,
    courierId: quote.offers[0].id,
    confirmLive: true,
  });
  assert.equal(returned.paymentMode, "prepaid");
  assert.equal(Number(returned.codAmount), 0);
  assert.equal((returned.metadata as any).sourceOrderId, forward.id);
  assert.equal(Number((await db.select().from(wallets))[0].balance), 280);
  const remoteReturn = calls.find((c) => c.path === "/push-return-order")!.data;
  assert.equal(remoteReturn.customer_request, "REFUND");
  assert.equal(remoteReturn.payment_type, "PREPAID");
  assert.equal(remoteReturn.is_qc, "YES");
  await assert.rejects(
    bookShipmozoReturn(user, forward.id, {
      ...returnInput,
      courierId: quote.offers[0].id,
      confirmLive: true,
    }),
  );
  assert.equal(
    returns,
    1,
    "Repeat return must not create a second courier order",
  );
  // A known pushed order followed by timeout cannot be purchased again.
  failAssignment = true;
  await assert.rejects(
    createOrder({
      ...input,
      orderId: "TEST2",
      paymentType: "prepaid",
      codAmount: 0,
      rate: { ...rate, codCharges: 0, totalCharge: 100 },
    }),
  );
  const afterPush = pushed;
  await assert.rejects(
    createOrder({
      ...input,
      orderId: "TEST2",
      paymentType: "prepaid",
      codAmount: 0,
      rate: { ...rate, codCharges: 0, totalCharge: 100 },
    }),
  );
  assert.equal(pushed, afterPush);
  assert.equal(
    Number((await db.select().from(wallets))[0].balance),
    280,
    "An ambiguous AWB must not debit the wallet",
  );
  const held = (
    await db.execute(
      sql`SELECT status,metadata FROM booking_attempts WHERE seller_order_id='TEST2'`,
    )
  ).rows[0] as any;
  assert.equal(held.status, "unknown");
  assert.equal(held.metadata.walletReservation.state, "held");
  // Config reads have an encrypted secret reference, not browser-visible keys.
  const stored = await db.select().from(platformSettings);
  assert.equal(JSON.stringify(stored).includes("isolated-test-private"), false);
  console.log(
    JSON.stringify({
      passed: true,
      checks: [
        "idempotent catalog",
        "concurrent booking",
        "COD/invoice separation",
        "single wallet debit",
        "prepaid customer return",
        "duplicate return protection",
        "ambiguous AWB hold",
        "encrypted credentials",
      ],
      externalPurchases: 0,
    }),
  );
} finally {
  (axios as any).request = original;
  await disconnectDB();
}
