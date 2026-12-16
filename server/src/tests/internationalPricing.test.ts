import { originalShipmentDocument } from "../services/internationalOriginals.js";
import test from "node:test";
import assert from "node:assert/strict";
import {
  internationalPrice,
  assertAcceptedPrice,
  sellerShipmozoOffer,
  sellerSkynetRate,
  validateMarkup,
} from "../services/internationalPricing.js";
import {
  parseGeonamesPostcode,
  normalizePostcode,
  postcodeSearchInput,
  validateManualPostcode,
} from "../services/globalPostcodes.js";
import { manualInternationalQuote } from "../services/internationalManualRates.js";

test("international markup is explicit, rounded in minor units, and never defaults to 10%", () => {
  const policy = {
    plan: "basic",
    courierId: "11111111-1111-4111-8111-111111111111",
    id: "admin-choice",
    percent: 12.5,
  };
  const price = internationalPrice("1000.05", policy);
  assert.equal(price.sellingTotalMinor, 112506);
  assert.equal(price.markupMinor, 12501);
  assert.equal(
    internationalPrice(1000, {
      plan: "basic",
      courierId: "11111111-1111-4111-8111-111111111111",
      id: "at-cost",
      percent: 0,
    }).sellingTotalMinor,
    100000,
  );
  for (const value of [undefined, null, "10", -1, 1.001, NaN, Infinity])
    assert.throws(() => validateMarkup(value));
  for (const value of [0, -1, NaN, Infinity, "1,000", "1e3", ""])
    assert.throws(() => internationalPrice(value, policy));
  assert.throws(() => internationalPrice(100, policy, "USD"));
  assert.throws(() =>
    internationalPrice(100, {
      plan: "basic",
      courierId: "11111111-1111-4111-8111-111111111111",
      id: "",
      percent: 0,
    }),
  );
});

test("booking rejects stale policy, legacy quotes, tampered totals, and unaccepted prices", () => {
  const policy = {
    plan: "basic",
    courierId: "11111111-1111-4111-8111-111111111111",
    id: "policy-1",
    percent: 7,
  };
  const price = internationalPrice(1000, policy);
  assert.equal(assertAcceptedPrice(price, 1070, policy), price);
  assert.throws(() => assertAcceptedPrice(undefined, 1070, policy));
  assert.throws(() =>
    assertAcceptedPrice(price, 1070, { ...policy, id: "policy-2" }),
  );
  assert.throws(() => assertAcceptedPrice(price, "1070", policy));
  assert.throws(() => assertAcceptedPrice(price, 1000, policy));
  assert.throws(() =>
    assertAcceptedPrice(price, 1070, { ...policy, plan: "gold" }),
  );
  assert.throws(() =>
    assertAcceptedPrice({ ...price, sellingTotalMinor: 1 }, 0.01, policy),
  );
});

test("courier numeric addition tails round to paise without losing valid live offers", () => {
  const policy = { plan: "basic", courierId: "qa", id: "saved-plan", percent: 12.5 };
  for (const [numeric, decimal, minor] of [
    [3532.6400000000003, "3532.64", 353264],
    [3093.8999999999996, "3093.90", 309390],
    [0.1 + 0.2, "0.30", 30],
    [1.005, "1.005", 101],
  ] as const) {
    const price = internationalPrice(numeric, policy);
    assert.equal(price.providerCostMinor, minor);
    assert.deepEqual(price, internationalPrice(decimal, policy));
    assert.equal(assertAcceptedPrice(price, price.sellingTotalMinor / 100, policy), price);
  }
  for (const value of [true, {}, 1e20, 0.0000001, "3532.6400000000003"])
    assert.throws(() => internationalPrice(value, policy));
});

test("M5C cannot invent a verified purchase quote", async () => {
  await assert.rejects(
    () => manualInternationalQuote("user", {}, "account"),
    /verified courier cost quote/,
  );
});

test("manual postcode entry preserves international text codes and rejects invalid address records", () => {
  assert.equal(
    validateManualPostcode({
      country: "gb",
      postcode: " SW1A 1AA ",
      locality: "London",
    }).postcode,
    "SW1A 1AA",
  );
  assert.equal(
    validateManualPostcode({
      country: "US",
      postcode: "00501",
      locality: "Holtsville",
    }).postcode,
    "00501",
  );
  assert.throws(() =>
    validateManualPostcode({
      country: "IN",
      postcode: "110001",
      locality: "Delhi",
    }),
  );
  assert.throws(() =>
    validateManualPostcode({ country: "US", postcode: "12345", locality: "" }),
  );
  assert.throws(() =>
    validateManualPostcode({
      country: "US",
      postcode: "<script>",
      locality: "Test",
    }),
  );
  assert.throws(() =>
    validateManualPostcode({
      country: "US",
      postcode: "12345",
      locality: "bad\nline",
    }),
  );
});

test("seller quote projections never leak raw rates, costs, tax breakdowns or provider notes", () => {
  const price = internationalPrice(1000, {
    plan: "basic",
    courierId: "11111111-1111-4111-8111-111111111111",
    id: "policy",
    percent: 17,
  });
  const raw = {
    id: "a",
    code: "x",
    serviceCode: "TEST",
    name: "Service",
    bookable: true,
    total: 1000,
    total_charges: 1000,
    rate: 800,
    fuel: 100,
    other: 50,
    igst: 50,
    note: "Internal account price 1000",
    credentials: "secret",
    wowPrice: price,
  };
  for (const result of [
    sellerSkynetRate(raw, price),
    sellerShipmozoOffer(raw, price),
  ]) {
    assert.equal(result.total, 1170);
    const serialized = JSON.stringify(result);
    for (const key of [
      "wowPrice",
      "providerCost",
      "total_charges",
      "credentials",
      "fuel",
      "igst",
      "note",
      "markup",
    ])
      assert.ok(!serialized.includes(key), key);
    assert.ok(!serialized.includes("1000"));
  }
});

test("global postcode master preserves text codes and marks source prefixes without implying coverage", () => {
  const row = parseGeonamesPostcode(
    "GB\tSW1A 1AA\tLondon\tEngland\tENG\tLondon\t\t\t\t51.5\t0\t6",
    "GB",
  );
  assert.equal(row?.postcode, "SW1A 1AA");
  assert.equal(row?.precision, "postcode");
  assert.equal(normalizePostcode(" 00-123 "), "00123");
  assert.equal(
    parseGeonamesPostcode("IE\tD02\tDublin\tLeinster")?.precision,
    "prefix",
  );
  assert.equal(
    parseGeonamesPostcode("CA\tT0A\tAbee\tAlberta")?.precision,
    "prefix",
  );
  assert.equal(parseGeonamesPostcode("IN\t110001\tDelhi\tDelhi"), null);
  assert.equal(parseGeonamesPostcode("bad line"), null);
  assert.throws(() => postcodeSearchInput({ country: "IN" }));
  assert.throws(() => postcodeSearchInput({ country: "US", limit: 100000 }));
  assert.throws(() => postcodeSearchInput({ country: "US", page: 1.5 }));
  assert.deepEqual(
    postcodeSearchInput({ country: "gb", search: " SW1A ", page: "2" }),
    { country: "GB", search: "SW1A", page: 2, limit: 50 },
  );
});

test("original invoice downloads select only the owner's attached PDF and preserve its source", () => {
  const original = {
    id: "invoice",
    user_id: "seller",
    kind: "invoice",
    mime: "application/pdf",
    encrypted_data: "original-bytes-reference",
  };
  assert.equal(
    originalShipmentDocument(
      { documentIds: ["invoice"] },
      [original],
      "seller",
      "invoice",
    ),
    original,
  );
  assert.throws(() =>
    originalShipmentDocument(
      { documentIds: ["invoice"] },
      [original],
      "other",
      "invoice",
    ),
  );
  assert.throws(() =>
    originalShipmentDocument(
      { documentIds: [] },
      [original],
      "seller",
      "invoice",
    ),
  );
  assert.throws(() =>
    originalShipmentDocument(
      { documentIds: ["invoice"] },
      [{ ...original, mime: "image/png" }],
      "seller",
      "invoice",
    ),
  );
  assert.throws(() =>
    originalShipmentDocument(
      { documentIds: ["invoice"] },
      [original, original],
      "seller",
      "invoice",
    ),
  );
});
