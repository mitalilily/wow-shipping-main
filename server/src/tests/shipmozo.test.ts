import test from "node:test";
import assert from "node:assert/strict";
import {
  ShipmozoClient,
  SHIPMOZO_BASE,
  SHIPMOZO_ENDPOINTS,
  shipmozoAssignment,
  shipmozoPdf,
} from "../services/shipmozo.js";
import {
  shipmozoDomesticPayload,
  shipmozoRatePayload,
} from "../services/providers/ShipmozoProvider.js";
import {
  shipmozoInternationalPayload,
  shipmozoBookingReference,
  shipmozoInternationalRatePayload,
  validateShipmozoInternational,
} from "../services/shipmozoInternational.js";
import { shipmozoReturnInput } from "../services/shipmozoReturns.js";
import {
  normalizeShipmozoTracking,
  shipmozoScanTime,
} from "../services/shipmozoTracking.js";
import { resolveOrderStatus } from "../config/courierStatusMap.js";
import { validateInternationalOrder } from "../services/internationalValidation.js";
import type { OrderCreationParams } from "../types/provider.js";

const keys = {
  publicKey: "test-only-public-key",
  privateKey: "test-only-private-key",
};
const params = (): OrderCreationParams => ({
  orderId: "WOWO-00000001",
  orderDate: "2026-12-15",
  orderType: "B2C",
  paymentType: "cod",
  pickup: {
    contactName: "Test Seller",
    phone: "9999999999",
    pincode: "122001",
    addressLine1: "Test pickup",
    city: "Gurugram",
    state: "Haryana",
    country: "India",
  },
  delivery: {
    name: "Test Buyer",
    phone: "9999999998",
    pincode: "110001",
    addressLine1: "Test delivery",
    city: "Delhi",
    state: "Delhi",
    country: "India",
  },
  weight: 500,
  length: 22,
  breadth: 10,
  height: 10,
  products: [
    { name: "Cotton shirt", quantity: 2, unitPrice: 100, hsn: "61091000" },
  ],
  orderAmount: 200,
  codAmount: 150,
  shippingCharges: 0,
  metaData: { courierId: "12" },
});
const international = () => ({
  carrier: "shipmozo",
  country: "GB",
  postalCode: "SW1A1AA",
  state: "London",
  city: "London",
  name: "Test Buyer",
  phone: "+441234567890",
  email: "qa@example.invalid",
  address1: "Test address",
  orderDate: "2026-12-15",
  shipmentType: "goods",
  customsRoute: "CSB-V",
  preferences: { purpose: "Commercial", currency: "GBP", meis: "NO" },
  weight: 0.5,
  length: 22,
  breadth: 10,
  height: 10,
  packages: [{ weight: 0.5, length: 22, breadth: 10, height: 10 }],
  products: [
    {
      name: "Cotton shirt",
      price: 10,
      quantity: 2,
      hsn: "61091000",
      igstPaid: 0,
    },
  ],
  invoiceNumber: "INV1",
  invoiceDate: "2026-12-15",
  ecommerce: true,
  shipmozo: {
    stateId: "12",
    shipmentPurpose: "CSB5",
    invoiceTerms: "FOB",
    incoterms: "DDP",
    exportType: "NA",
  },
});
test("all documented operations use fixed HTTPS routes, correct methods and private server headers", async () => {
  for (const [operation, [method, path]] of Object.entries(
    SHIPMOZO_ENDPOINTS,
  )) {
    let sent: any;
    const client = new ShipmozoClient(keys, async (request) => {
      sent = request;
      return {
        data: { result: "1", message: "Success", data: { accepted: true } },
      };
    });
    await client.call(
      operation as keyof typeof SHIPMOZO_ENDPOINTS,
      { example: 1 },
      "ABC123",
    );
    assert.equal(sent.method, method);
    assert.equal(sent.url, SHIPMOZO_BASE + path.replace(":id", "ABC123"));
    assert.equal(sent.maxRedirects, 0);
    assert.deepEqual(method === "GET" ? sent.params : sent.data, {
      example: 1,
    });
    assert.equal(
      sent.headers["private-key"],
      ["info", "login"].includes(operation) ? undefined : keys.privateKey,
    );
    assert.equal(
      sent.headers["public-key"],
      ["info", "login"].includes(operation) ? undefined : keys.publicKey,
    );
  }
});
test("business errors with HTTP 200 fail; network ambiguity is retained and never retried", async () => {
  await assert.rejects(
    new ShipmozoClient(keys, async () => ({
      data: { result: "0", message: "Invalid API credentials", data: [] },
    })).call("warehouses"),
    /Invalid API credentials/,
  );
  let calls = 0;
  const client = new ShipmozoClient(keys, async () => {
    calls++;
    throw new Error("timeout");
  });
  await assert.rejects(
    client.call("push", { order_id: "unique" }),
    (error: any) => error.ambiguous === true,
  );
  assert.equal(calls, 1);
  await assert.rejects(
    new ShipmozoClient(keys, async () => ({ data: "<html>Error</html>" })).call(
      "assign",
      {},
    ),
    (e: any) => e.ambiguous === true,
  );
  await assert.rejects(
    new ShipmozoClient(keys, async () => {
      throw Object.assign(new Error("rate limited"), {
        response: { status: 429 },
      });
    }).call("rates", {}),
    (e: any) => e.status === 429,
  );
});
test("domestic forward payload keeps COD due separate from invoice and uses grams and centimetres", () => {
  const payload = shipmozoDomesticPayload(params(), "warehouse-1");
  assert.equal(payload.order_id, "WOWO00000001");
  assert.equal(payload.weight, 500);
  assert.equal(payload.weight_unit, "gm");
  assert.equal(payload.cod_amount, 150);
  assert.equal(payload.shipping_charges, 0);
  assert.equal(payload.type_of_package, "SPS");
  assert.equal(payload.product_detail[0].unit_price, 100);
  const prepaid = shipmozoDomesticPayload(
    { ...params(), paymentType: "prepaid", codAmount: 0 },
    "w",
  );
  assert.equal("cod_amount" in prepaid, false);
  assert.equal("consignee_email" in prepaid, false);
  const p = params();
  p.orderType = "B2B";
  p.weight = 20000;
  p.packages = [
    { boxId: "one", weight: 10, length: 30, breadth: 20, height: 10 },
    { boxId: "two", weight: 10, length: 30, breadth: 20, height: 10 },
  ];
  const b2b = shipmozoDomesticPayload(p, "w");
  assert.equal(b2b.type_of_package, "B2B");
  assert.equal(b2b.dimensions?.[0].weight, 10000);
  assert.throws(
    () => shipmozoDomesticPayload({ ...params(), weight: 70001 }, "w"),
    /limit/,
  );
  assert.throws(
    () => shipmozoDomesticPayload({ ...params(), orderAmount: 60000 }, "w"),
    /e-waybill/,
  );
});
test("rating supports B2B boxes and explicit COD amount", () => {
  const result = shipmozoRatePayload({
    origin: "122001",
    destination: "110001",
    paymentType: "cod",
    orderAmount: 200,
    codAmount: 150,
    weight: 20000,
    orderType: "B2B",
    packages: [
      { weight: 10, length: 30, breadth: 20, height: 10 },
      { weight: 10, length: 30, breadth: 20, height: 10 },
    ],
  });
  assert.equal(result.type_of_package, "B2B");
  assert.equal(result.dimensions.length, 2);
  assert.equal(result.weight, 20000);
  assert.equal(result.cod_amount, 150);
});
test("domestic parcel with multiple boxes is MPS in both quote and booking payloads", () => {
  const p = params();
  p.orderType = "B2C";
  p.packages = [
    { boxId: "BOX-1", quantity: 2, weight: 0.5, length: 22, breadth: 10, height: 10 },
  ];
  p.weight = 1000;
  const quote = shipmozoRatePayload({
    origin: "122001", destination: "110001", weight: 1000,
    paymentType: "prepaid", orderType: "B2C",
    packages: Array.from({ length: 2 }, () => ({ weight: 0.5, length: 22, breadth: 10, height: 10 })),
  });
  const booking = shipmozoDomesticPayload(p, "warehouse-1");
  assert.equal(quote.type_of_package, "MPS");
  assert.equal(quote.dimensions.length, 2);
  assert.equal(booking.type_of_package, "MPS");
  assert.equal(booking.dimensions?.length, 2);
  assert.equal(booking.dimensions?.[0].weight, 500);
});
test("high-value parcel carries the supplied e-way bill number", () => {
  const p = params();
  p.orderAmount = 60000;
  assert.throws(() => shipmozoDomesticPayload(p, "warehouse-1"), /e-waybill/);
  p.invoices = [{ invoiceNumber: "INV-1", invoiceDate: "2026-12-15", invoiceValue: 60000, ebn: "123456789012" }];
  assert.equal(shipmozoDomesticPayload(p, "warehouse-1").gst_ewaybill_number, "123456789012");
});
test("assignment requires a confirmed AWB and rejects ambiguous envelopes", () => {
  assert.equal(shipmozoAssignment({ awb_number: "ABC123" }).awb, "ABC123");
  assert.equal(shipmozoAssignment([{ awb_number: 123456 }]).awb, "123456");
  assert.throws(() => shipmozoAssignment({ order_id: 123 }), /reconcile/);
  assert.throws(
    () => shipmozoAssignment({ awb_number: "https://evil" }),
    /Invalid AWB/,
  );
});
test("international booking is kilograms but quotes are grams; CSB5 carries tax and invoice details", () => {
  const d = international(),
    kyc = { iec: "IEC123", adCode: "12345678901234", gstin: "07ABCDE1234F1Z5" };
  const payload = shipmozoInternationalPayload(
    d,
    kyc,
    "w",
    "s",
    { countryId: 233, stateId: 12 },
    "WOWINT1",
  );
  assert.equal(payload.weight, 0.5);
  assert.equal(payload.weight_unit, "kg");
  assert.equal(payload.shipment_purpose, "CSB5");
  assert.equal(payload.terms_of_invoice, "FOB");
  assert.equal(payload.incoterms, "DDP");
  assert.equal(payload.ecomm, "YES");
  assert.equal(payload.ad_code, kyc.adCode);
  assert.equal(payload.invoice_date, d.invoiceDate);
  assert.equal(
    shipmozoInternationalRatePayload(d, { pincode: "122001" }, 233).weight,
    500,
  );
  assert.throws(
    () =>
      shipmozoInternationalPayload(
        d,
        {},
        "w",
        "s",
        { countryId: 233, stateId: 12 },
        "W",
      ),
    /IEC/,
  );
  const bond = {
    ...d,
    lutReference: "LUT123",
    lutExpiry: "2027-03-31",
    shipmozo: { ...d.shipmozo, exportType: "UT", lutIssueDate: "2026-04-01" },
  };
  assert.equal(
    shipmozoInternationalPayload(
      bond,
      kyc,
      "w",
      "s",
      { countryId: 233, stateId: 12 },
      "W",
    ).lut_issue_date,
    "2026-04-01",
  );
  assert.throws(
    () =>
      validateShipmozoInternational(
        { ...d, shipmozo: { ...d.shipmozo, shipmentPurpose: "SCSB4" } },
        true,
      ),
    /CSB5/,
  );
});
test("provider booking reference is short, stable, unique for distinct internal orders and alphanumeric", () => {
  const first = "d89a41b3-c327-4da9-88b5-19f7eea3013b";
  const second = "ca6ad5a4-4641-406a-891d-8c86b669ed5e";
  const a = shipmozoBookingReference(first);
  assert.match(a, /^W[A-Z0-9]{16}$/);
  assert.equal(a, shipmozoBookingReference(first.toUpperCase()));
  assert.notEqual(a, shipmozoBookingReference(second));
  assert.equal(shipmozoInternationalPayload(international(), { iec: "IEC123", adCode: "12345678901234", gstin: "07ABCDE1234F1Z5" }, "w", "s", { countryId: 233, stateId: 12 }, a).order_id, a);
});
test("documents cannot silently use goods declarations and do not need a commodity HSN", () => {
  const d: any = {
    ...international(),
    shipmentType: "documents",
    customsRoute: "CSB-III",
    documentDescription: "Legal documents",
    preferences: { purpose: "Other", currency: "GBP" },
    products: [],
    shipmozo: {
      stateId: "12",
      shipmentPurpose: "DCSB4",
      incoterms: "DDU",
      documentValue: "0",
    },
  };
  const payload = shipmozoInternationalPayload(
    d,
    {},
    "w",
    "s",
    { countryId: 233, stateId: 12 },
    "DOC1",
  );
  assert.equal(payload.row_content[0].name, "Legal documents");
  assert.equal(payload.row_content[0].unit_price, 0);
  assert.equal("hsn" in payload.row_content[0], false);
  assert.throws(
    () =>
      validateShipmozoInternational(
        { ...d, shipmozo: { ...d.shipmozo, documentValue: "" } },
        true,
      ),
    /declaration value/,
  );
  const draft = validateInternationalOrder(
    { ...d, shipmozo: { ...d.shipmozo, privateKey: "must-not-persist" } },
    false,
  );
  assert.equal(draft.shipmozo.privateKey, undefined);
  assert.equal(draft.shipmozo.shipmentPurpose, "DCSB4");
});
test("return input retains original products, validates identity and never permits COD", () => {
  const source = {
    deliveryAddress: {
      contactName: "Test Buyer",
      phone: "9999999998",
      addressLine1: "Test street",
      city: "Delhi",
      state: "Delhi",
      pincode: "110001",
    },
    weight: 500,
    dimensions: { length: 22, width: 10, height: 10 },
    items: [{ name: "Cotton shirt", quantity: 1, unitPrice: 100 }],
  };
  const result = shipmozoReturnInput(source, {
    request: "REFUND",
    reasonId: "1",
    payment_type: "COD",
  });
  assert.equal(result.weight, 500);
  assert.equal(result.breadth, 10);
  assert.equal(result.request, "REFUND");
  assert.equal(result.payment_type, undefined);
  assert.deepEqual(result.products, source.items);
  assert.throws(
    () => shipmozoReturnInput(source, { request: 1, reasonId: "1" }),
    /refund/,
  );
  assert.throws(
    () =>
      shipmozoReturnInput(
        { ...source, items: [] },
        { request: "EXCHANGE", reasonId: "1" },
      ),
    /products/,
  );
});
test("tracking timestamps are UTC and must match the requested AWB", () => {
  const p = normalizeShipmozoTracking("ABC", {
    awb_number: "ABC",
    current_status: "In Transit",
    scan_detail: [
      { date: "2026-12-15 08:30:00", status: "In Transit", location: "Delhi" },
    ],
  })!;
  assert.equal(p.eventTimestamp, "2026-12-15T08:30:00.000Z");
  assert.equal(p.location, "Delhi");
  assert.equal(resolveOrderStatus("shipmozo", p.courierStatus), "in_transit");
  assert.equal(normalizeShipmozoTracking("OTHER", p.rawPayload), null);
  assert.equal(shipmozoScanTime("bad"), undefined);
  assert.equal(
    normalizeShipmozoTracking("A", {
      awb_number: "A",
      current_status: "Pickup Pending",
      scan_detail: [],
    })?.eventTimestamp,
    undefined,
  );
});
test("carrier PDF retrieval refuses redirects, credentials, external hosts and local network URLs", async () => {
  for (const url of [
    "http://shipping-api.com/f.pdf",
    "https://shipping-api.com.evil.test/f.pdf",
    "https://127.0.0.1/f.pdf",
    "https://user:secret@shipping-api.com/f.pdf",
    "https://shipping-api.com:8443/f.pdf",
    "file:///etc/passwd",
  ])
    await assert.rejects(shipmozoPdf(url));
  const client = new ShipmozoClient(keys, async () => ({
    data: {
      result: "1",
      data: [
        {
          label:
            "data:application/pdf;base64," +
            Buffer.from("%PDF-1.7\ncarrier").toString("base64"),
        },
      ],
    },
  }));
  assert.equal((await client.label("ABC")).subarray(0, 5).toString(), "%PDF-");
});
