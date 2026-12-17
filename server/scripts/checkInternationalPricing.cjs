/* Disposable in-memory PostgreSQL; every carrier call is replaced. No production access. */
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const ts = require("typescript");
const express = require("express");
const { PGlite } = require("@electric-sql/pglite");
const { drizzle } = require("drizzle-orm/pglite");
const { sql, is, getTableName, eq } = require("drizzle-orm");
const { PgTable } = require("drizzle-orm/pg-core");
const root = path.resolve(__dirname, "..", "src");
const cache = new Map();
const ids = {
  seller: randomUUID(),
  other: randomUUID(),
  pickup: randomUUID(),
  ship: randomUUID(),
  sky: randomUUID(),
  shipAccount: randomUUID(),
};
let driver,
  clearance,
  useRealReadiness = false,
  purchases = 0,
  failPurchase = false;
const fingerprint = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const rawRate = {
  id: "rate-1",
  code: "QA",
  serviceCode: "QA",
  name: "QA service",
  bookable: true,
  total: 1000,
  rate: 800,
  fuel: 100,
  other: 50,
  igst: 50,
  cgst: 0,
  sgst: 0,
  note: "PRIVATE account cost 1000",
};
let shipRateTotal = 1000;
const client = {
  rates: async () => [
    { ...rawRate },
    { ...rawRate, id: "not-added", serviceCode: "NOTADDED", total: 2000 },
  ],
  authenticate: async () => ({}),
  createDocket: async (payload) => {
    purchases++;
    if (failPurchase) throw new Error("Simulated uncertain carrier timeout");
    return { awb: payload.trackingNo, raw: {} };
  },
  call: async (action) => {
    if (action === "countries") return [{ id: 1, iso_code: "GB" }];
    if (action === "services")
      return [{ code: "QA", name: "QA M5C service", sector: "QA" }];
    if (["shipment", "csbv"].includes(action)) {
      purchases++;
      if (failPurchase) throw new Error("Simulated uncertain carrier timeout");
      return { shipmentDetails: [{ AwbNo: "QAM5C", Amount: 1000 }] };
    }
    if (action === "internationalRates")
      return [
        { id: "rate-1", name: "QA service", total_charges: shipRateTotal },
        { id: "not-added", name: "Not on the plan", total_charges: 2000 },
      ];
    if (action === "shipper") return { shipper_id: "shipper-1" };
    if (action === "internationalPush") {
      purchases++;
      if (failPurchase) throw new Error("Simulated uncertain carrier timeout");
      return { order_id: "provider-1" };
    }
    if (action === "assign") {
      await client.responseObserver?.({
        operation: "assign",
        httpStatus: 200,
        body: { result: "1", data: { order_id: "provider-1" } },
      });
      return { order_id: "provider-1" };
    }
    if (action === "detail") return [
      { order_id: "unrelated", awb_number: "WRONGAWB" },
      { order_id: "provider-1", shipping_details: { awb_number: "QASHIPMOZO" } },
    ];
    throw new Error(`Unexpected carrier call blocked: ${action}`);
  },
};
function load(filename) {
  filename = path.resolve(filename);
  if (cache.has(filename)) return cache.get(filename).exports;
  const name = path.relative(root, filename).replaceAll("\\", "/");
  if (name === "config/db.ts") return { db: driver };
  if (name === "services/mailer.ts") return { sendOtpEmail: async () => true };
  if (name === "services/configuredProviders.ts")
    return { configuredProviderAccounts: async () =>
      (await driver.select().from(load(root + "/db/schema.ts").serviceProviders)).map(a => ({ ...a, saved: true })) };
  if (name === "config/logger.ts")
    return {
      __esModule: true,
      default: {
        warn() {},
        info() {},
        error(message, error) {
          if (
            !error.status &&
            !String(error.message).startsWith("Simulated uncertain")
          )
            console.error(message, error);
        },
      },
    };
  if (name === "middleware/auth.ts")
    return {
      requireAuth: (req, res, next) => {
        const token = req.headers.authorization?.replace("Bearer ", "");
        if (!ids[token] || token === "pickup")
          return res.status(401).json({ error: "Authentication required" });
        req.userId = req.actorId = ids[token];
        next();
      },
    };
  if (name === "services/internationalValidation.ts")
    return {
      INTERNATIONAL_CARRIERS: ["shipmozo", "skynet", "m5c"],
      validateInternationalOrder: (data) => data,
      positiveNumber: (value, name, min = 0, max = 1e7) => { const n = Number(value); if (!Number.isFinite(n) || n < min || n > max) throw new Error(name); return n; },
    };
  if (name === "services/internationalReadiness.ts" && !useRealReadiness)
    return { requireClearanceReview: async () => clearance };
  if (name === "services/shipmozoAccount.ts")
    return {
      shipmozoAccount: async () => ({
        client,
        account: { accountId: ids.shipAccount },
      }),
      shipmozoWarehouse: async () => "warehouse",
      shipmozoFingerprint: fingerprint,
      importShipmozoCouriers: async () => {},
    };
  if (name === "services/shipmozoInternational.ts")
    return {
      shipmozoDestination: async () => ({}),
      shipmozoInternationalPayload: () => ({}),
      shipmozoInternationalRatePayload: () => ({}),
    };
  if (name === "services/shipmozo.ts")
    return {
      shipmozoArray: (r) => r,
      shipmozoAssignment: (r) => ({ awb: r.shipping_details?.awb_number, data: r }),
      shipmozoOrderDetail: (r, id) => r.find(order => order.order_id === id),
    };
  if (name === "services/m5cAccounts.ts")
    return {
      m5cAccount: async () => ({
        client,
        account: {
          accountCode: "QA",
          username: "synthetic",
          password: "synthetic",
          accessKey: "synthetic",
        },
      }),
    };
  if (name === "services/skynetAccount.ts")
    return {
      skynetAccount: async () => ({ client, account: { customerCode: "QA", originCode: "DEL" } }),
    };
  if (name === "services/skynet.ts")
    return {
      skynetRateInput: (data) => data,
      skynetQuoteFingerprint: (data, account) => fingerprint({ ...data, skynet: { ...data.skynet, trackingNo: undefined, freeFormInvoice: undefined, termsOfTrade: undefined }, account }),
      skynetIdentity: () => ({
        type: "Passport",
        number: "QA",
        kinds: ["identity"],
      }),
      buildSkynetDocket: (data) => ({ trackingNo: data.skynet.trackingNo }),
    };
  if (name === "services/skynetDocuments.ts")
    return { skynetDocumentUrl: () => "https://example.invalid/qa" };
  const module = { exports: {} };
  cache.set(filename, module);
  const code = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
  }).outputText;
  const scopedRequire = (spec) =>
    spec.startsWith(".")
      ? load(path.resolve(path.dirname(filename), spec.replace(/\.js$/, ".ts")))
      : require(spec);
  new Function("require", "exports", "module", code)(
    scopedRequire,
    module.exports,
    module,
  );
  return module.exports;
}
(async () => {
  const database = new PGlite();
  let server;
  try {
    const schema = load(root + "/db/schema.ts");
    driver = drizzle(database, { schema });
    const { pushSchema } = require("drizzle-kit/api");
    await (
      await pushSchema(
        schema,
        driver,
        ["public"],
        Object.values(schema)
          .filter((v) => is(v, PgTable))
          .map(getTableName),
      )
    ).apply();
    process.env.STORE_CREDENTIALS_KEY = "disposable-international-price-check";
    process.env.JWT_SECRET = "disposable-auth-workflow-test";
    process.env.LIVE_COURIER_BOOKING_ENABLED = "true";
    const intl = load(root + "/services/international.ts");
    await intl.ensureInternationalSchema(driver);
    const pricing = load(root + "/services/internationalPricing.ts");
    await driver.insert(schema.plans).values([
      { name: "Basic", slug: "basic", isDefault: true },
      { name: "Gold", slug: "gold" },
    ]);
    await driver.insert(schema.users).values([
      {
        id: ids.seller,
        email: "seller@example.invalid",
        name: "QA",
        isActive: true,
      },
      {
        id: ids.other,
        email: "other@example.invalid",
        name: "Other",
        isActive: true,
      },
    ]);
    await driver.insert(schema.pickupAddresses).values({
      id: ids.pickup,
      userId: ids.seller,
      nickname: "QA",
      addressLine1: "QA warehouse",
      contactName: "QA Sender",
      phone: "9999999999",
      city: "Delhi",
      state: "Delhi",
      pincode: "110001",
      isActive: true,
    });
    await driver
      .insert(schema.wallets)
      .values({ userId: ids.seller, balance: "10000", currency: "INR" });
    const pickup = await driver.query.pickupAddresses.findFirst({
      where: eq(schema.pickupAddresses.id, ids.pickup),
    });
    const profileEncrypted = intl.sealInternational(
      JSON.stringify({ pan: "ABCDE1234F", companyName: "QA Sender" }),
      ids.seller + ":kyc",
    );
    await driver.execute(
      sql`INSERT INTO wowshipping_international_profiles(user_id,section,encrypted_data,status) VALUES(${ids.seller}::uuid,'kyc',${profileEncrypted},'approved')`,
    );
    clearance = {
      kyc: {
        contactName: "QA",
        companyName: "QA Sender",
        contactPhone: "9999999999",
        registeredAddress1: "QA warehouse",
      },
      pickup,
      documents: [{ id: randomUUID(), kind: "identity", name: "QA.pdf" }],
      profile: { encrypted_data: profileEncrypted, revision: 1 },
    };
    const providerId = randomUUID(),
      courierId = randomUUID();
    await driver
      .insert(schema.serviceProviders)
      .values({ id: providerId, slug: "m5c", name: "M5C QA" });
    await driver.insert(schema.couriers).values({
      id: courierId,
      name: "QA M5C service",
      serviceProvider: "m5c",
      businessType: ["international"],
      isEnabled: true,
      metaData: {
        serviceProviderId: providerId,
        accountCode: "QA",
        serviceCode: "QA",
      },
    });
    await driver.insert(schema.couriers).values([
      {
        id: ids.ship,
        name: "QA service",
        serviceProvider: "shipmozo",
        businessType: ["international"],
        isEnabled: true,
        metaData: { serviceProviderId: ids.shipAccount, courierId: "rate-1" },
      },
      {
        id: ids.sky,
        name: "QA service",
        serviceProvider: "skynet",
        businessType: ["international"],
        isEnabled: true,
        metaData: { customerCode: "QA", serviceCode: "QA" },
      },
    ]);
    // Full OTP service round trip, including new-account and replay protection.
    // Email delivery is mocked; no message or real account is created.
    const authService=load(root+"/services/auth.ts");
    const otpEmail="new-otp-workflow@example.invalid";
    assert.equal((await authService.sendOtp(otpEmail)).isNewUser,true);
    const firstOtp=(await driver.select().from(schema.otps).where(eq(schema.otps.identifier,otpEmail)))[0];
    await authService.sendOtp(otpEmail);
    const resentOtp=(await driver.select().from(schema.otps).where(eq(schema.otps.identifier,otpEmail)))[0];
    assert.equal(firstOtp.code,resentOtp.code,"resends must not invalidate delayed mail");
    await assert.rejects(()=>authService.verifyOtp(otpEmail,"000000"),/Invalid OTP/);
    const verified=await authService.verifyOtp(otpEmail,resentOtp.code);
    assert.equal(verified.user.email,otpEmail);assert.equal(verified.user.isVerified,true);assert.ok(verified.accessToken);assert.ok(verified.refreshToken);
    await assert.rejects(()=>authService.verifyOtp(otpEmail,resentOtp.code),/No OTP found|already been used/);
    const restored=await authService.rotateRefreshToken(verified.refreshToken);
    assert.ok(restored.accessToken);
    const sellerCatalogue = await load(root + "/services/sellerRateCard.ts")
      .sellerRateCardCouriers(ids.seller, "basic", []);
    assert.equal(sellerCatalogue.length, 1);
    assert.equal(sellerCatalogue[0].id, courierId);
    assert.equal(sellerCatalogue[0].pricingStatus, "pricing_pending");
    assert.equal(sellerCatalogue[0].serviceProvider, undefined);
    assert.equal(sellerCatalogue[0].accountName, undefined);
    assert.equal((await driver.execute(sql`SELECT * FROM wowshipping_international_plan_couriers`)).rows.length, 0);
    const bulk = load(root + "/services/internationalBulk.ts");
    const bulkData = { carrier: "m5c", pickupAddressId: ids.pickup, orderId: "IMPORT-1", shipmentType: "documents", country: "GB", name: "QA Import", products: [], packages: [], preferences: { purpose: "Other", currency: "INR", incoterm: "DAP" } };
    const preview = await bulk.previewInternationalBulk(ids.seller, [bulkData, { ...bulkData }], courierId);
    assert.equal(preview[0].error, null);
    assert.match(preview[1].error, /Duplicate/);
    assert.match((await bulk.previewInternationalBulk(ids.other, [bulkData], courierId))[0].error, /pickup/);
    await assert.rejects(() => bulk.previewInternationalBulk(ids.seller, Array(101).fill(bulkData), courierId), /100/);
    const unassignedPreview=await bulk.previewInternationalBulk(ids.seller,[bulkData],"");
    assert.equal(unassignedPreview[0].data.carrier,"unassigned");
    assert.equal(unassignedPreview[0].error,null);
    const batch = randomUUID();
    const imported = await bulk.importInternationalBulk(ids.seller, ids.seller, batch, [bulkData], courierId);
    assert.equal(imported.orders.length, 1);
    assert.equal(imported.orders[0].status, "draft");
    assert.equal((await bulk.importInternationalBulk(ids.seller, ids.seller, batch, [bulkData], courierId)).orders[0].id, imported.orders[0].id);
    await assert.rejects(() => bulk.importInternationalBulk(ids.seller, ids.seller, batch, [{ ...bulkData, orderId: "changed" }], courierId), /another upload/);
    assert.equal(purchases, 0);
    const app = express();
    app.use(express.json());
    app.use("/m5c", load(root + "/routes/m5cSeller.ts").m5cSellerRouter);
    app.use(
      "/shipmozo",
      load(root + "/routes/shipmozoInternational.ts")
        .shipmozoInternationalRouter,
    );
    app.use(
      "/skynet",
      load(root + "/routes/skynetSeller.ts").skynetSellerRouter,
    );
    app.use((error, req, res, next) =>
      res.status(error.status || 500).json({ error: error.message }),
    );
    server = await new Promise((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = async (route, body, expected = 200, actor = "seller") => {
      const response = await fetch(base + route, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${actor}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body || {}),
      });
      const result = await response.json();
      assert.equal(
        response.status,
        expected,
        `${route} ${JSON.stringify(result)}`,
      );
      return result;
    };
    async function order(carrier) {
      const id = randomUUID();
      const data = {
        carrier,
        shipmentType: "goods",
        products: [],
        preferences: { currency: "INR", incoterm: "FOB" },
        name: "QA Recipient",
        address1: "1 Test Road",
        address2: "QA Unit",
        city: "New York",
        state: "NY",
        phone: "9999999999",
        email: "qa@example.invalid",
        documentDescription: "QA Goods",
        pickupAddressId: ids.pickup,
        country: "US",
        postalCode: "10001",
        packages: [{ weight: 1, length: 10, breadth: 10, height: 10 }],
        skynet: { trackingNo: "QA" + id.replaceAll("-", ""), rateId: "rate-1" },
        serviceCode: "QA",
      };
      const encrypted = intl.sealInternational(
        JSON.stringify(data),
        `${ids.seller}:order:${id}`,
      );
      await driver.execute(
        sql`INSERT INTO wowshipping_international_orders(id,user_id,reference,carrier,encrypted_data) VALUES(${id}::uuid,${ids.seller}::uuid,${id},${carrier},${encrypted})`,
      );
      await driver.insert(schema.platformSettings).values({
        key: `international.clearance.${id}`,
        value: { status: "approved" },
      });
      return { id, data };
    }
    async function quote(carrier, row, expected = 200) {
      return call(
        `/${carrier}/orders/${row.id}/${carrier === "skynet" ? "rates" : "quote"}`,
        { expectedData: row.data },
        expected,
      );
    }
    async function book(carrier, row, q, total, expected = 200) {
      return call(
        `/${carrier}/orders/${row.id}/book`,
        {
          expectedData: row.data,
          quoteId: q.quoteId || q.id,
          courierId: "rate-1",
          confirmLive: true,
          confirmKycSharing: true,
          acceptedTotal: total,
        },
        expected,
      );
    }
    for (const carrier of ["shipmozo", "skynet"]) {
      const row = await order(carrier);
      await quote(carrier, row, 409); // no default markup
      const local = carrier === "shipmozo" ? ids.ship : ids.sky;
      await assert.rejects(
        () => pricing.setInternationalMarkup(carrier, 13, "basic", local),
        /Add this courier/,
      );
      await pricing.addInternationalPlanCourier("basic", local, driver);
      await quote(carrier, row, 409); // Added without a rate is still unavailable.
      await pricing.setInternationalMarkup(carrier, 13, "basic", local);
      await pricing.addInternationalPlanCourier("basic", local, driver); // Idempotent add preserves rate.

      const q = await quote(carrier, row);
      assert.equal((q.offers || q.rates).length, 1);
      assert.equal(q.total ?? (q.offers || q.rates)[0].total, 1130);
      assert.ok(!JSON.stringify(q.offers || q.rates).includes("1000"));
      assert.ok(!JSON.stringify(q).includes("wowPrice"));
      if (carrier === "skynet") {
        const tool = await call("/skynet/rates", {
          packages: [],
          country: "US",
        });
        assert.equal(tool.rates[0].total, 1130);
        assert.equal(tool.rates[0].rate, undefined);
      }
      await call(
        `/${carrier}/orders/${row.id}/${carrier === "skynet" ? "rates" : "quote"}`,
        { expectedData: row.data },
        404,
        "other",
      );
      await book(carrier, row, q, 1000, 409);
      assert.equal(
        purchases,
        carrier === "shipmozo" ? 0 : carrier === "skynet" ? 1 : 2,
      );
      await pricing.setInternationalMarkup(carrier, 17, "basic", local);
      await book(carrier, row, q, 1130, 409);
      let fresh = await quote(carrier, row);
      assert.equal(fresh.total ?? (fresh.offers || fresh.rates)[0].total, 1170);
      const attempt = () => book(carrier, row, fresh, 1170);
      const concurrent = await Promise.allSettled([attempt(), attempt()]);
      assert.equal(
        concurrent.filter((r) => r.status === "fulfilled").length,
        1,
        "only one purchase permitted: " +
          concurrent
            .map((r) => (r.status === "rejected" ? r.reason.message : "ok"))
            .join(" | "),
      );
      const charges = await driver.execute(
        sql`SELECT * FROM wowshipping_international_charges WHERE order_id=${row.id}::uuid`,
      );
      assert.equal(charges.rows.length, 1);
      assert.equal(Number(charges.rows[0].provider_cost), 1000);
      assert.equal(Number(charges.rows[0].selling_price), 1170);
      assert.equal(charges.rows[0].status, "confirmed");
      assert.equal(
        (await pricing.internationalOrderPricing(row.id, carrier)).accepted
          .markup_percent,
        "17",
      );
      const txs = await driver
        .select()
        .from(schema.walletTransactions)
        .where(eq(schema.walletTransactions.ref, row.id));
      assert.equal(txs.length, 1);
      assert.ok(!JSON.stringify(txs).includes("providerCost"));
    }
    assert.equal(purchases, 2);
    // A seller's chosen plan is authoritative; browser-supplied plan overrides cannot select it.
    await pricing.addInternationalPlanCourier("gold", ids.ship, driver);
    await pricing.setInternationalMarkup("shipmozo", 5, "gold", ids.ship);
    const basicPolicy = await pricing.internationalMarkup(
      "shipmozo",
      ids.seller,
      ids.ship,
    );
    assert.equal(basicPolicy.plan, "basic");
    assert.equal(basicPolicy.percent, 17);
    await driver
      .update(schema.users)
      .set({ plan: "gold" })
      .where(eq(schema.users.id, ids.seller));
    assert.equal(
      (await pricing.internationalMarkup("shipmozo", ids.seller, ids.ship))
        .percent,
      5,
    );
    await assert.rejects(
      () => pricing.internationalMarkup("skynet", ids.seller, ids.sky),
      /no configured/,
    );
    await driver
      .update(schema.users)
      .set({ plan: "basic" })
      .where(eq(schema.users.id, ids.seller));

    // A configured margin for a provider without quotes cannot enable an unpriced purchase.
    await pricing.addInternationalPlanCourier("basic", courierId, driver);
    await pricing.setInternationalMarkup("m5c", 15, "basic", courierId);
    assert.equal(
      await pricing.hasInternationalPlanPricing("m5c", ids.seller),
      false,
    );
    const blocked = await order("m5c");
    await quote("m5c", blocked, 409);
    assert.equal(purchases, 2);
    // Removing one plan's courier invalidates that plan's quotes without affecting Gold.
    const removed = await order("shipmozo"),
      oldQuote = await quote("shipmozo", removed);
    await pricing.removeInternationalPlanCourier("basic", ids.ship, driver);
    await book("shipmozo", removed, oldQuote, 1170, 409);
    await quote("shipmozo", removed, 409);
    await pricing.addInternationalPlanCourier("basic", ids.ship, driver);
    await pricing.setInternationalMarkup("shipmozo", 17, "basic", ids.ship);
    await book("shipmozo", removed, oldQuote, 1170, 409);
    const pending = await order("shipmozo");
    const pendingQuote = await quote("shipmozo", pending);
    failPurchase = true;
    await book("shipmozo", pending, pendingQuote, 1170, 500);
    await book("shipmozo", pending, pendingQuote, 1170, 409);
    assert.equal(purchases, 3);
    const pendingCharge = (
      await driver.execute(
        sql`SELECT status FROM wowshipping_international_charges WHERE order_id=${pending.id}::uuid`,
      )
    ).rows[0];
    assert.equal(pendingCharge.status, "reserved");
    failPurchase = false;
    await driver
      .update(schema.wallets)
      .set({ balance: "0" })
      .where(eq(schema.wallets.userId, ids.seller));
    const unfunded = await order("shipmozo");
    const ufq = await quote("shipmozo", unfunded);
    assert.equal(ufq.walletBalance, 0);
    const insufficient = await book("shipmozo", unfunded, ufq, 1170, 400);
    assert.match(insufficient.error, /Insufficient wallet balance/);
    assert.equal(purchases, 3);
    assert.equal(
      (
        await driver.execute(
          sql`SELECT count(*)::int AS n FROM wowshipping_international_charges WHERE order_id=${unfunded.id}::uuid`,
        )
      ).rows[0].n,
      0,
    );
    process.env.LIVE_COURIER_BOOKING_ENABLED = "false";
    await book("shipmozo", unfunded, ufq, 1170, 403);
    assert.equal(purchases, 3);
    // A complete account and shipment can book without a WOW manual approval.
    // Missing account verification or required attachments still fail closed.
    useRealReadiness = true;
    const readiness = load(root + "/services/internationalReadiness.ts");
    const kycData = { organisationType: "Individual", companyName: "QA Exporter", registeredAddress1: "1 QA Street", registeredCity: "Delhi", registeredState: "Delhi", registeredPostcode: "110001", contactName: "QA", contactEmail: "qa@example.invalid", contactPhone: "9999999999", termsAccepted: true, documentType: "Passport", documentNumber: "QA123456" };
    const encryptedKyc = intl.sealInternational(JSON.stringify(kycData), `${ids.seller}:kyc`);
    await driver.execute(sql`UPDATE wowshipping_international_profiles SET encrypted_data=${encryptedKyc},status='approved' WHERE user_id=${ids.seller}::uuid AND section='kyc'`);
    const documentIds = [];
    for (const kind of ["authorisation", "addressProof", "identity"]) {
      const docId = randomUUID(); documentIds.push(docId);
      await driver.execute(sql`INSERT INTO wowshipping_international_documents(id,user_id,kind,name,mime,size,encrypted_data) VALUES(${docId}::uuid,${ids.seller}::uuid,${kind},'QA.pdf','application/pdf',10,'synthetic')`);
    }
    const bookingData = { complianceVersion: 2, shipmentType: "documents", customsRoute: "CSB-III", pickupAddressId: ids.pickup, preferences: { purpose: "Other" }, documentIds };
    const ready = await readiness.requireClearanceReview(ids.seller, { id: randomUUID() }, bookingData);
    assert.equal(ready.kyc.contactName, "QA");
    const reused = await readiness.requireClearanceReview(ids.seller, {}, { ...bookingData, documentIds: [] });
    assert.ok(reused.documents.some(d => d.kind === "authorisation"));
    await assert.rejects(() => readiness.requireClearanceReview(ids.seller, {}, { ...bookingData, containsBattery: true, documentIds: [] }), /required shipment documents/);
    await driver.execute(sql`UPDATE wowshipping_international_profiles SET status='pending' WHERE user_id=${ids.seller}::uuid AND section='kyc'`);
    await assert.rejects(() => readiness.requireClearanceReview(ids.seller, {}, bookingData), /KYC must be approved/);
    useRealReadiness = false;
    const calculator = load(root + "/services/internationalRateCalculator.ts");
    const estimate = await calculator.calculateInternationalRates(ids.seller, { country: "GB", originPostalCode: "110001", postalCode: "SW1A 1AA", shipmentType: "goods", purpose: "Commercial", orderValue: 1000, packages: [{ weight: 1, length: 20, breadth: 10, height: 10 }] });
    assert.equal(estimate.quotes.length, 2);
    assert.deepEqual(estimate.warnings, []);
    assert.equal(estimate.quotes.find(q => q.carrier === "shipmozo").total, 1170);
    assert.ok(estimate.quotes.some(q => q.carrier === "skynet"));
    for (const quote of estimate.quotes) {
      assert.equal(quote.providerCostMinor, undefined);
      assert.equal(quote.markupPercent, undefined);
    }
    for (const [amount, expected] of [[3532.6400000000003, 4133.19], [3093.8999999999996, 3619.86]]) {
      shipRateTotal = amount;
      const fractional = await calculator.calculateInternationalRates(ids.seller, { country: "GB", originPostalCode: "110001", postalCode: "SW1A 1AA", shipmentType: "goods", purpose: "Commercial", orderValue: 1000, packages: [{ weight: 1, length: 20, breadth: 10, height: 10 }] });
      assert.equal(fractional.quotes.find(q=>q.carrier==="shipmozo").total,expected);
      assert.deepEqual(fractional.warnings,[]);
    }
    shipRateTotal=1000;
    const postal = load(root + "/services/globalPostcodes.ts");
    await postal.ensureGlobalPostcodeSchema(driver);
    await driver.execute(
      sql`INSERT INTO wowshipping_global_postcodes(country_code,postal_code,normalized_code,locality,region,precision,source) VALUES('GB','SW1A 1AA','SW1A1AA','London','England','postcode','GeoNames')`,
    );
    assert.equal(
      (
        await postal.searchGlobalPostcodes(
          { country: "GB", search: "sw1a" },
          driver,
        )
      ).records[0].postcode,
      "SW1A 1AA",
    );
    assert.equal(
      (
        await postal.searchGlobalPostcodes(
          { country: "GB", search: "%" },
          driver,
        )
      ).records.length,
      0,
    );
    assert.equal(
      (
        await postal.searchGlobalPostcodes(
          { country: "US", search: "missing" },
          driver,
        )
      ).serviceability,
      "not_checked",
    );
    assert.ok((await postal.globalPostcodeCountries(driver)).length >= 240);
    const manualEntry = {
      country: "GB",
      postcode: "QA0 001",
      locality: "QA Locality",
      region: "QA Region",
    };
    assert.equal(
      (await postal.addManualPostcode(manualEntry, ids.seller, driver)).created,
      true,
    );
    assert.equal(
      (
        await postal.addManualPostcode(
          { ...manualEntry, postcode: "QA0001" },
          ids.seller,
          driver,
        )
      ).created,
      false,
    );
    const manualSearch = await postal.searchGlobalPostcodes(
      { country: "GB", search: "QA0" },
      driver,
    );
    assert.equal(manualSearch.records.length, 1);
    assert.equal(manualSearch.records[0].source, "Manual");
    // A refresh can replace imported rows without touching administrator additions.
    await driver.execute(
      sql`DELETE FROM wowshipping_global_postcodes WHERE country_code='GB'`,
    );
    assert.equal(
      (
        await postal.searchGlobalPostcodes(
          { country: "GB", search: "QA0" },
          driver,
        )
      ).records.length,
      1,
    );
    console.log(
      "PASS: OTP signup/verification/resend/replay/session, explicit pricing, cost privacy, seller isolation, quote changes, concurrent booking, wallet charge, uncertain outcomes, insufficient funds, live gate, and global postcode search. Carrier purchases were mocked.",
    );
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await database.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
