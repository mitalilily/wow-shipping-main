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
const ids = { seller: randomUUID(), other: randomUUID(), pickup: randomUUID() };
let driver,
  clearance,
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
const client = {
  rates: async () => [{ ...rawRate }],
  authenticate: async () => ({}),
  createDocket: async (payload) => {
    purchases++;
    if (failPurchase) throw new Error("Simulated uncertain carrier timeout");
    return { awb: payload.trackingNo, raw: {} };
  },
  call: async (action) => {
    if (action === "internationalRates")
      return [{ id: "rate-1", name: "QA service", total_charges: 1000 }];
    if (action === "shipper") return { shipper_id: "shipper-1" };
    if (action === "internationalPush") {
      purchases++;
      if (failPurchase) throw new Error("Simulated uncertain carrier timeout");
      return { order_id: "provider-1" };
    }
    if (action === "assign") return { awb: "QASHIPMOZO" };
    throw new Error(`Unexpected carrier call blocked: ${action}`);
  },
};
function load(filename) {
  filename = path.resolve(filename);
  if (cache.has(filename)) return cache.get(filename).exports;
  const name = path.relative(root, filename).replaceAll("\\", "/");
  if (name === "config/db.ts") return { db: driver };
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
      INTERNATIONAL_CARRIERS: ["shipmozo", "skynet"],
      validateInternationalOrder: (data) => data,
    };
  if (name === "services/internationalReadiness.ts")
    return { requireClearanceReview: async () => clearance };
  if (name === "services/shipmozoAccount.ts")
    return {
      shipmozoAccount: async () => ({ client, account: { accountId: "qa" } }),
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
      shipmozoAssignment: (r) => ({ awb: r.awb, data: r }),
    };
  if (name === "services/skynetAccount.ts")
    return {
      skynetAccount: async () => ({ client, account: { customerCode: "QA" } }),
    };
  if (name === "services/skynet.ts")
    return {
      skynetRateInput: (data) => data,
      skynetQuoteFingerprint: fingerprint,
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
    process.env.LIVE_COURIER_BOOKING_ENABLED = "true";
    const intl = load(root + "/services/international.ts");
    await intl.ensureInternationalSchema(driver);
    const pricing = load(root + "/services/internationalPricing.ts");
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
    await driver
      .insert(schema.pickupAddresses)
      .values({
        id: ids.pickup,
        userId: ids.seller,
        nickname: "QA",
        addressLine1: "QA warehouse",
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
    const profileEncrypted = intl.sealInternational("{}", ids.seller + ":kyc");
    await driver.execute(
      sql`INSERT INTO wowshipping_international_profiles(user_id,section,encrypted_data,status) VALUES(${ids.seller}::uuid,'kyc',${profileEncrypted},'approved')`,
    );
    clearance = {
      kyc: {
        contactName: "QA",
        contactPhone: "9999999999",
        registeredAddress1: "QA warehouse",
      },
      pickup,
      documents: [{ id: randomUUID(), kind: "identity", name: "QA.pdf" }],
      profile: { encrypted_data: profileEncrypted, revision: 1 },
    };
    const app = express();
    app.use(express.json());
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
      await driver
        .insert(schema.platformSettings)
        .values({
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
      const policy = await pricing.setInternationalMarkup(carrier, 13);
      const q = await quote(carrier, row);
      assert.equal((q.offers || q.rates)[0].total, 1130);
      assert.ok(!JSON.stringify(q).includes("1000"));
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
      assert.equal(purchases, carrier === "shipmozo" ? 0 : 1);
      await pricing.setInternationalMarkup(carrier, 17);
      await book(carrier, row, q, 1130, 409);
      const fresh = await quote(carrier, row);
      assert.equal((fresh.offers || fresh.rates)[0].total, 1170);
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
    await book("shipmozo", unfunded, ufq, 1170, 400);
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
    console.log(
      "PASS: explicit pricing, cost privacy, seller isolation, quote changes, concurrent booking, wallet charge, uncertain outcomes, insufficient funds, live gate, and global postcode search. Carrier purchases were mocked.",
    );
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await database.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
