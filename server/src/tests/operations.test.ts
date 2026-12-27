import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { sql } from "drizzle-orm";
import * as schema from "../db/schema.js";
import { ensureOperationsSchema } from "../services/operationsSchema.js";
import {
  saveRecipient,
  listOperations,
  submitEnquiry,
  reviewEnquiry,
  submitRecharge,
  reviewRecharge,
  cancelRecharge,
  rechargeReceipt,
  createPickup,
  updatePickup,
} from "../services/operations.js";
import {
  rechargeInput,
  recipientInput,
  pickupInput,
} from "../services/operationsValidation.js";
import { businessReportRows } from "../services/businessReports.js";
import { portalDashboard } from '../services/portalDashboard.js';
import { saveOperationalSetting,readOperationalSetting,packageDefaults,labelDefaults } from '../services/operationalSettings.js';
import { saveWhatsAppSettings,sendWhatsAppNotification,whatsAppSettings } from '../services/whatsapp.js';

const { generateDrizzleJson, generateMigration } = createRequire(
  import.meta.url,
)("drizzle-kit/api") as typeof import("drizzle-kit/api");
const address = {
  addressLine1: "24 Test Road",
  city: "Delhi",
  state: "Delhi",
  pincode: "110001",
  country: "India",
};
const proof = {
  buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV2sAAAAASUVORK5CYII=", "base64"),
  mimetype: "image/png",
} as Express.Multer.File;
test("operations persist, stay seller scoped, and credit each bank reference exactly once", async () => {
  const pg = new PGlite();
  const database = drizzle(pg, { schema }) as any;
  try {
    const chosen = {
      users: schema.users,
      wallets: schema.wallets,
      walletTransactions: schema.walletTransactions,
      creditAccounts: schema.creditAccounts,
      creditTransactions: schema.creditTransactions,
      pickupAddresses: schema.pickupAddresses,
      couriers: schema.couriers,
      serviceProviders: schema.serviceProviders,
      courierBrands: schema.courierBrands,
      orders: schema.orders,
      providerShipmentCosts: schema.providerShipmentCosts,
      kycDocuments: schema.kycDocuments,
      supportTickets: schema.supportTickets,
      ndrEvents: schema.ndrEvents,
      codRemittances: schema.codRemittances,
      codRemittanceBatches: schema.codRemittanceBatches,
    };
    Object.assign(chosen,{platformSettings:schema.platformSettings});
    const statements = await generateMigration(
      generateDrizzleJson({}),
      generateDrizzleJson({ ...chosen, userRoleEnum: schema.userRoleEnum, kycStatusEnum:schema.kycStatusEnum, remittanceStatusEnum:schema.remittanceStatusEnum, codRemittanceBatchStatusEnum:schema.codRemittanceBatchStatusEnum }),
    );
    for (const statement of statements) await pg.exec(statement);
    await ensureOperationsSchema(database);
    await ensureOperationsSchema(database);
    const admin = randomUUID(),
      seller = randomUUID(),
      other = randomUUID();
    await database.insert(schema.users).values([
      { id: admin, role: "superadmin" },
      { id: seller, role: "user", name: "Seller A" },
      { id: other, role: "user", name: "Seller B" },
    ]);
    const scope = { actorId: admin, sellerIds: null },
      staff = { actorId: admin, sellerIds: [seller] };
    await saveOperationalSetting('dimensions',{rows:[{weight:500,length:10,breadth:20,height:5,isActive:true}]},admin,database);
    assert.equal((await packageDefaults(seller,database))[0].breadth,20);
    assert.equal((await labelDefaults(database)).showLogo,true);
    await saveOperationalSetting('general',{companyName:'WOW QA'},admin,database);
    assert.equal((await readOperationalSetting('general',database)).companyName,'WOW QA');
    process.env.STORE_CREDENTIALS_KEY??='1'.repeat(64);
    const wa={enabled:true,phoneNumberId:'123456789',apiVersion:'v27.0',accessToken:'qa-not-real',templates:[{event:'order.delivered',name:'qa_template',language:'en_US',variables:'orderId',enabled:true}]};
    await saveWhatsAppSettings(wa,admin,database);
    const safe=await whatsAppSettings(database);assert.equal(safe.hasToken,true);assert.equal('encryptedToken' in safe,false);assert.equal('accessToken' in safe,false);
    let sends=0;const mock=(async()=>{sends++;return new Response(JSON.stringify({messages:[{id:'wamid.QA'}]}),{status:200})}) as typeof fetch;
    assert.equal(await sendWhatsAppNotification(seller,'order.delivered','9999999999',{orderId:'QA-WA-1'},database,mock),true);
    assert.equal(await sendWhatsAppNotification(seller,'order.delivered','9999999999',{orderId:'QA-WA-1'},database,mock),false);
    assert.equal(sends,1);
    await database
      .insert(schema.wallets)
      .values({ userId: seller, balance: "-50" });
    await database
      .insert(schema.creditAccounts)
      .values({ userId: seller, creditLimit: "100", usedCredit: "50" });
    const r = await saveRecipient(
      scope,
      seller,
      { firstName: "Test", phone: "9999999999", addresses: [address] },
      undefined,
      database,
    );
    await saveRecipient(
      scope,
      other,
      { firstName: "Other", phone: "8888888888", addresses: [address] },
      undefined,
      database,
    );
    assert.equal(
      (await listOperations("recipients", staff, {}, database)).rows.length,
      1,
    );
    assert.equal(
      (
        await listOperations(
          "recipients",
          { ...staff, sellerIds: [] },
          {},
          database,
        )
      ).rows.length,
      0,
    );
    await assert.rejects(
      saveRecipient(
        staff,
        other,
        { firstName: "X", phone: "9999999999", addresses: [address] },
        undefined,
        database,
      ),
      /access/,
    );
    await assert.rejects(
      saveRecipient(
        staff,
        seller,
        { firstName: "X", phone: "9999999999", addresses: [address] },
        randomUUID(),
        database,
      ),
      /not found/,
    );
    await saveRecipient(
      staff,
      seller,
      {
        firstName: "Updated",
        phone: "9999999999",
        addresses: [address],
        isActive: false,
      },
      String(r.id),
      database,
    );
    const recharge = await submitRecharge(
      scope,
      seller,
      { amount: 100, reference: "qa-bank-01", paymentMethod: "upi" },
      proof,
      database,
      1,
    );
    assert.equal(recharge.has_receipt, true);
    assert.equal((await rechargeReceipt(staff, String(recharge.id), database)).mime, "image/png");
    assert.deepEqual((await rechargeReceipt(staff, String(recharge.id), database)).bytes, proof.buffer);
    await assert.rejects(rechargeReceipt({ ...staff, sellerIds: [other] }, String(recharge.id), database), /not found/);
    const replay = await submitRecharge(scope, seller, { amount: 100, reference: "QA BANK 01", paymentMethod: "upi" }, proof, database, 1);
    assert.equal(replay.id, recharge.id);
    await assert.rejects(submitRecharge(scope, seller, { amount: 5, reference: "QA-NO-PROOF", paymentMethod: "bank" }, undefined, database, 1), /receipt/);
    await assert.rejects(submitRecharge(scope, seller, { amount: 5, reference: "QA-BAD-PROOF", paymentMethod: "bank" }, { ...proof, buffer: Buffer.from("<html>invalid</html>") }, database, 1), /JPG/);
    await assert.rejects(
      submitRecharge(
        scope,
        other,
        { amount: 100, reference: "QA BANK 01", paymentMethod: "bank" },
        proof,
        database,
        1,
      ),
      /already/,
    );
    await assert.rejects(reviewRecharge(scope, String(recharge.id), { status: "paid" }, database), /Confirm/);
    assert.equal(Number((await database.select().from(schema.wallets))[0].balance), -50);
    assert.equal((await database.select().from(schema.walletTransactions)).length, 0);
    await assert.rejects(
      reviewRecharge(
        { ...staff, sellerIds: [other] },
        String(recharge.id),
        { status: "paid" },
        database,
      ),
      /not found/,
    );
    // Concurrent retries serialize on the request lock and produce one wallet entry.
    await Promise.all(
      [1, 2, 3].map(() =>
        reviewRecharge(
          scope,
          String(recharge.id),
          { status: "paid", verified: true },
          database,
        ),
      ),
    );
    const wallet = (await database.select().from(schema.wallets))[0];
    assert.equal(Number(wallet.balance), 50);
    const credits = await database.select().from(schema.walletTransactions);
    assert.equal(credits.length, 1);
    assert.equal(credits[0].reason, "Wallet recharge via UPI");
    assert.equal(credits[0].ref, recharge.id);
    await assert.rejects(cancelRecharge(staff, String(recharge.id), database), /pending/);
    assert.equal(
      Number(
        (await database.select().from(schema.creditAccounts))[0].usedCredit,
      ),
      0,
    );
    await assert.rejects(
      reviewRecharge(
        scope,
        String(recharge.id),
        { status: "rejected", reviewNote: "No" },
        database,
      ),
      /already/,
    );
    const draftRecharge = await submitRecharge(
      scope,
      seller,
      { amount: 5, reference: "QA-BANK-02", paymentMethod: "bank" },
      proof,
      database,
      1,
    );
    await assert.rejects(cancelRecharge({ ...staff, sellerIds: [other] }, String(draftRecharge.id), database), /not found/);
    const cancelled = await cancelRecharge(staff, String(draftRecharge.id), database);
    assert.equal(cancelled.status, "cancelled");
    assert.equal((await cancelRecharge(staff, String(draftRecharge.id), database)).status, "cancelled");
    await assert.rejects(reviewRecharge(scope, String(draftRecharge.id), { status: "paid", verified: true }, database), /already/);
    const rejected = await submitRecharge(scope, seller, { amount: 5, reference: "QA-BANK-02", paymentMethod: "bank" }, proof, database, 1);
    assert.notEqual(rejected.id, draftRecharge.id);
    await reviewRecharge(
      scope,
      String(rejected.id),
      { status: "rejected", reviewNote: "Reference mismatch" },
      database,
    );
    assert.equal(
      (await database.select().from(schema.walletTransactions)).length,
      1,
    );
    const enquiry = await submitEnquiry(
      {
        name: "Test",
        email: "qa@example.invalid",
        subject: "Shipping",
        message: "Test enquiry",
      },
      database,
    );
    const phoneEnquiry = await submitEnquiry(
      { name: "Website visitor", phone: "+91 98765 43210", email: "", subject: "International shipping", message: "From Delhi to London" },
      database,
    );
    const phoneSearch = await listOperations("enquiries", scope, { search: "98765 43210" }, database);
    assert.equal(phoneSearch.rows.some((row: any) => row.id === phoneEnquiry.id), true);
    await assert.rejects(
      reviewEnquiry(
        staff,
        String(enquiry.id),
        { status: "accepted" },
        database,
      ),
      /superadmin/,
    );
    await reviewEnquiry(
      scope,
      String(enquiry.id),
      { status: "accepted" },
      database,
    );
    assert.equal(
      (
        await listOperations(
          "enquiries",
          scope,
          { status: "accepted" },
          database,
        )
      ).rows.length,
      1,
    );
    const warehouse = randomUUID(),
      courier = randomUUID(),
      order = randomUUID();
    await database
      .insert(schema.pickupAddresses)
      .values({
        id: warehouse,
        userId: seller,
        nickname: "QA Warehouse",
        ...address,
      });
    await database
      .insert(schema.couriers)
      .values({ id: courier, name: "QA Courier", serviceProvider: "manual" });
    await database
      .insert(schema.orders)
      .values({
        id: order,
        userId: seller,
        orderId: "QA-1",
        status: "booked",
        awb: "QA-AWB",
        pickupAddressId: warehouse,
        courierId: courier,
        rateSnapshot: { totalCharge: 100 },
      });
    const pickup = {
      warehouseId: warehouse,
      courierId: courier,
      orderIds: [order],
      packageCount: 1,
      pickupDate: "2099-01-01",
      pickupTime: "12:00",
    };
    const saved = await createPickup(scope, seller, pickup, database);
    await assert.rejects(
      createPickup(scope, seller, pickup, database),
      /active pickup/,
    );
    await assert.rejects(
      createPickup(scope, other, pickup, database),
      /warehouse/,
    );
    await updatePickup(
      scope,
      String(saved.id),
      { status: "cancelled" },
      database,
    );
    const secondPickup = await createPickup(scope, seller, pickup, database);
    await database.execute(sql`UPDATE wowshipping_pickup_requests SET status='partial' WHERE id=${secondPickup.id}`);
    await assert.rejects(updatePickup(scope, String(secondPickup.id), { status: 'completed' }, database), /review note/i);
    const resolved = await updatePickup(scope, String(secondPickup.id), { status: 'completed', reviewNote: 'Carrier confirmed every package collected' }, database);
    assert.equal(resolved.status, 'completed');
    assert.equal((resolved.result as any).reviewNote, 'Carrier confirmed every package collected');
    const report = await businessReportRows(
      "shipping_charges",
      { scopedSellerIds: [seller] },
      database,
    );
    assert.equal(report.length, 1);
    assert.equal(report[0].courier, 'QA Courier');
    const dashboard = await portalDashboard(staff, {from:'2000-01-01',to:'2099-12-31'},database);
    assert.equal(dashboard.total,1);
    assert.equal(dashboard.stages.pickup,1);
    assert.equal(dashboard.pipeline[0].id,seller);
    assert.equal((await portalDashboard({...staff,sellerIds:[other]},{from:'2000-01-01',to:'2099-12-31'},database)).total,0);
    await assert.rejects(portalDashboard(staff,{userId:other},database),/outside your access/);
    assert.equal((await businessReportRows('shipping_charges',{search:'QA Courier'},database)).length,1);
    assert.equal((await businessReportRows('shipping_charges',{search:'not present'},database)).length,0);
    assert.equal(report[0].providerCost, null);
    assert.equal(report[0].netProfit, null);
    assert.equal(
      (
        await businessReportRows(
          "shipping_charges",
          { scopedSellerIds: [other] },
          database,
        )
      ).length,
      0,
    );
    assert.equal(
      (
        await businessReportRows(
          "recharge_history",
          { scopedSellerIds: [seller] },
          database,
        )
      ).length,
      3,
    );
    assert.equal(
      (await businessReportRows("user_wise", {}, database)).length,
      1,
    );
    assert.equal(
      (await businessReportRows("shipping_summary", {}, database))[0]
        .totalOrders,
      1,
    );
    // A ledger failure must roll back the approval and wallet together.
    const failing = await submitRecharge(
      scope,
      seller,
      { amount: 25, reference: "QA-BANK-03", paymentMethod: "bank" },
      proof,
      database,
      1,
    );
    await database.execute(
      sql`CREATE FUNCTION qa_fail_ledger() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'QA forced ledger failure'; END $$`,
    );
    await database.execute(
      sql`CREATE TRIGGER qa_fail BEFORE INSERT ON wallet_transactions FOR EACH ROW EXECUTE FUNCTION qa_fail_ledger()`,
    );
    await assert.rejects(
      reviewRecharge(scope, String(failing.id), { status: "paid", verified: true }, database),
    );
    assert.equal(
      Number((await database.select().from(schema.wallets))[0].balance),
      50,
    );
    assert.equal(
      (
        await listOperations(
          "recharges",
          scope,
          { status: "pending" },
          database,
        )
      ).rows.length,
      1,
    );
  } finally {
    await pg.close();
  }
});
test("invalid form input never becomes an operation", () => {
  assert.throws(
    () => rechargeInput({ amount: 1.001, reference: "a" }),
    /Amount/,
  );
  assert.throws(
    () =>
      recipientInput({ firstName: "Test", phone: "123", addresses: [address] }),
    /Mobile/,
  );
  assert.throws(
    () =>
      recipientInput({ firstName: "Test", phone: "9999999999", addresses: [] }),
    /addresses/,
  );
  assert.throws(
    () =>
      pickupInput({
        pickupDate: "2099-02-31",
        pickupTime: "12:00",
        packageCount: 1,
        orderIds: [randomUUID()],
        warehouseId: randomUUID(),
        courierId: randomUUID(),
      }),
    /date/,
  );
});
