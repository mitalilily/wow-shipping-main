import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanProfile,
  internationalWeight,
  validateInternationalFile,
  validateInternationalOrder,
} from "../services/internationalValidation.js";
import {
  openInternational,
  sealInternational,
} from "../services/international.js";

const order = () => ({
  carrier: "aramex",
  pickupAddressId: "4f410dbd-a40e-42fd-a3a0-45aa9a2075f7",
  country: "US",
  postalCode: "10001",
  state: "NY",
  city: "New York",
  address1: "Test delivery address",
  phone: "+12125550100",
  name: "Test Buyer",
  email: "buyer@example.com",
  orderDate: "2026-12-02",
  weight: 0.2,
  length: 20,
  breadth: 15,
  height: 10,
  products: [
    {
      name: "Cotton shirt",
      hsn: "610910",
      description: "Cotton knitted shirt",
      price: 10,
      quantity: 2,
    },
  ],
  preferences: {
    purpose: "Commercial",
    currency: "USD",
    igst: "B",
    incoterm: "FOB",
  },
});
test("international order validation protects status and payment fields and rejects invalid customs data", () => {
  const result = validateInternationalOrder({
    ...order(),
    status: "shipped",
    awb: "fake",
    paymentType: "cod",
    userId: "other",
  });
  assert.equal(result.status, undefined);
  assert.equal(result.awb, undefined);
  assert.equal(result.userId, undefined);
  assert.equal(result.paymentType, "prepaid");
  assert.throws(
    () => validateInternationalOrder({ ...order(), country: "IN" }),
    /outside India/,
  );
  assert.throws(
    () => validateInternationalOrder({ ...order(), carrier: "unknown" }),
    /courier/,
  );
  assert.throws(
    () =>
      validateInternationalOrder({
        ...order(),
        products: [{ ...order().products[0], hsn: "bad" }],
      }),
    /HSN/,
  );
  assert.throws(
    () =>
      validateInternationalOrder({
        ...order(),
        products: [{ ...order().products[0], quantity: 1.5 }],
      }),
    /whole number/,
  );
  assert.throws(
    () => validateInternationalOrder({ ...order(), discount: -100 }),
    /discount/,
  );
  assert.throws(
    () => validateInternationalOrder({ ...order(), weight: Infinity }),
    /weight/,
  );
  assert.equal(
    validateInternationalOrder({ carrier: "fedex" }, false).carrier,
    "fedex",
  );
});
test("carrier-specific volumetric weight uses assigned divisors", () => {
  assert.deepEqual(internationalWeight("aramex", 0.5, 30, 20, 10), {
    volumetric: 1,
    chargeable: 1,
  });
  assert.deepEqual(internationalWeight("dhl", 2, 30, 20, 10), {
    volumetric: 1.2,
    chargeable: 2,
  });
});
test("compliance profiles allow only explicit fields and valid identifiers", () => {
  assert.deepEqual(
    cleanProfile("taxes", {
      eori: " GB123 ",
      status: "approved",
      userId: "other",
    }),
    { eori: "GB123" },
  );
  assert.throws(() => cleanProfile("kyc", { pan: "123" }), /pan/);
  assert.throws(
    () => cleanProfile("preferences", { commodity3c: "false" }),
    /boolean/,
  );
  assert.throws(() => cleanProfile("unknown", {}), /section/);
});
test("document validation checks content, declared MIME and size", () => {
  validateInternationalFile(Buffer.from("%PDF-1.7\nTest"), "application/pdf");
  assert.throws(
    () =>
      validateInternationalFile(
        Buffer.from("<script>alert(1)</script>"),
        "application/pdf",
      ),
    /valid/,
  );
  assert.throws(
    () =>
      validateInternationalFile(Buffer.alloc(3 * 1024 * 1024 + 1), "image/png"),
    /3 MB/,
  );
  assert.throws(
    () => validateInternationalFile(Buffer.from("%PDF-1.7"), "text/html"),
    /valid/,
  );
});
test("international encryption is authenticated and bound to seller and resource", () => {
  const old = process.env.STORE_CREDENTIALS_KEY;
  process.env.STORE_CREDENTIALS_KEY = "test-only-encryption-secret";
  try {
    const encrypted = sealInternational(
      "private KYC document",
      "seller-one:document:one",
    );
    assert.equal(
      openInternational(encrypted, "seller-one:document:one"),
      "private KYC document",
    );
    assert.throws(() =>
      openInternational(encrypted, "seller-two:document:one"),
    );
    const parts = encrypted.split(".");
    parts[2] = Buffer.from("tampered").toString("base64");
    assert.throws(() =>
      openInternational(parts.join("."), "seller-one:document:one"),
    );
  } finally {
    if (old === undefined) delete process.env.STORE_CREDENTIALS_KEY;
    else process.env.STORE_CREDENTIALS_KEY = old;
  }
});
