import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  SkynetClient,
  SKYNET_PATHS,
  normalizeSkynetRates,
  skynetRateInput,
  skynetQuoteFingerprint,
  buildSkynetDocket,
  skynetLabel,
  skynetTrackingView,
} from "../services/skynet.js";
import { validateSkynetAccount } from "../services/skynetAccount.js";
import { skynetBookingData, skynetSubmissionReference } from "../services/internationalBookingDefaults.js";
import {
  skynetDocumentUrl,
  verifySkynetDocument,
} from "../services/skynetDocuments.js";
import { validateInternationalOrder } from "../services/internationalValidation.js";
const credentials = () => ({
  email: `${randomUUID()}@example.com`,
  password: "test-password",
  customerCode: "QA100",
});
const rate = {
  id: "24",
  code: "SKYNET PREMIUM DDU",
  internal_api_service_code: "SKYNET PREMIUM DDU",
  vendor_name: "Premium",
  weight: "1",
  rate: 100,
  fsc: 10,
  other_charges: 0,
  igst: "",
  cgst: 9.9,
  sgst: 9.9,
  total: 129.8,
};
const json = (data: any) =>
  new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
function fixture(response: any) {
  const calls: { url: string; init: RequestInit }[] = [];
  const c = credentials();
  const transport: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), init: init! });
    return json(
      String(url) === SKYNET_PATHS.token
        ? {
            success: true,
            data: { success: true, customer_id: "178", token: "qa-token" },
          }
        : response,
    );
  };
  return { client: new SkynetClient(c, transport), calls, c };
}
const order = (): any => ({
  complianceVersion: 2,
  carrier: "skynet",
  shipmentType: "goods",
  customsRoute: "CSB-IV",
  serviceCode: rate.internal_api_service_code,
  pickupAddressId: "11111111-1111-4111-8111-111111111111",
  country: "GB",
  postalCode: "SW1A 1AA",
  state: "London",
  city: "London",
  address1: "10 Test Road",
  address2: "Unit 2",
  phone: "+442079460000",
  name: "QA Buyer",
  email: "qa@example.com",
  orderDate: "2026-12-15",
  invoiceNumber: "QA-1",
  invoiceDate: "2026-12-14",
  invoiceType: "proforma",
  dutyPayer: "recipient",
  nonSaleDeclaration: true,
  customsDeclaration: true,
  exporterConfirmed: true,
  preferences: { purpose: "Gift", currency: "INR", incoterm: "DAP", igst: "A" },
  packages: [{ weight: 1, length: 10, breadth: 20, height: 30 }],
  products: [
    {
      name: "Book",
      description: "Printed book",
      hsn: "49019900",
      price: 100,
      quantity: 1,
      unit: "PCS",
      originCountry: "IN",
      box: 1,
      unitWeight: 0.5,
      igstPaid: 0,
    },
  ],
  skynet: {
    originCode: "DEL",
    trackingNo: "QA10001",
    termsOfTrade: "DDU",
    invoiceTypeId: 1,
    rateId: "24",
  },
  documentIds: [],
});
test("SkyNet authentication uses JSON, trusted customer ID and short-lived token reuse", async () => {
  const f = fixture({ success: true, data: { tracking_no: "QA10001" } });
  await f.client.authenticate();
  await f.client.createDocket({
    tracking_no: "QA10001",
    customer_id: "injected",
  });
  assert.equal(f.calls.filter((c) => c.url === SKYNET_PATHS.token).length, 1);
  assert.deepEqual(JSON.parse(f.calls[0].init.body as string), {
    company_id: 3,
    email: f.c.email,
    password: f.c.password,
  });
  assert.equal(
    (f.calls[1].init.headers as any).Authorization,
    "Bearer qa-token",
  );
  assert.equal(JSON.parse(f.calls[1].init.body as string).customer_id, 178);
  assert.ok(f.calls.every((c) => c.init.redirect === "error"));
});
test("SkyNet rate request is multipart with base64 credentials and trusted customer code", async () => {
  const f = fixture({ success: true, data: [rate] });
  const rates = await f.client.rates(skynetRateInput(order()));
  assert.equal(rates[0].total, 129.8);
  const request = f.calls[0];
  assert.equal(new URL(request.url).searchParams.get("api_company_id"), "3");
  const form = request.init.body as FormData;
  assert.equal(form.get("username"), Buffer.from(f.c.email).toString("base64"));
  assert.equal(
    form.get("password"),
    Buffer.from(f.c.password).toString("base64"),
  );
  assert.equal(form.get("customer_code"), "QA100");
  assert.equal(form.get("product_code"), "NONDOX");
  assert.equal(form.get("actual_weight"), "1");
});
test("SkyNet rate normalization preserves charge breakdown and disables offers without API service code", () => {
  const rates = normalizeSkynetRates({
    success: true,
    data: [rate, { ...rate, id: "25", internal_api_service_code: "" }],
  });
  assert.equal(rates[0].bookable, true);
  assert.equal(rates[1].bookable, false);
  assert.equal(rates[0].igst, 0);
  assert.deepEqual(
    normalizeSkynetRates({ success: false, error: ["No Rate Found"] }),
    [],
  );
  assert.throws(
    () =>
      normalizeSkynetRates({
        success: true,
        data: [{ ...rate, total: "bad" }],
      }),
    /invalid rate/,
  );
});
test("SkyNet credentials remain required and blank password retains only the same login", () => {
  const previous = { ...credentials(), enabled: true };
  assert.equal(
    validateSkynetAccount({ ...previous, password: "" }, previous).password,
    previous.password,
  );
  assert.throws(
    () =>
      validateSkynetAccount(
        { ...previous, email: "other@example.com", password: "" },
        previous,
      ),
    /required/,
  );
  assert.throws(
    () =>
      validateSkynetAccount(
        { ...previous, customerCode: "https://evil.test" },
        previous,
      ),
    /required/,
  );
});
test("SkyNet failures redact provider data and never auto-retry booking", async () => {
  let submitted = 0;
  const c = new SkynetClient(credentials(), async (url) => {
    if (String(url) === SKYNET_PATHS.token)
      return json({
        success: true,
        data: { success: true, customer_id: 178, token: "qa" },
      });
    submitted++;
    throw new Error("secret payload");
  });
  await assert.rejects(
    c.createDocket({ tracking_no: "QA10001" }),
    (e) =>
      String(e).includes("uncertain") && !String(e).includes("secret payload"),
  );
  assert.equal(submitted, 1);
  await assert.rejects(
    fixture({ success: false, error: ["private detail"] }).client.createDocket({
      tracking_no: "QA10001",
    }),
    (e) =>
      String(e).includes("did not confirm") &&
      !String(e).includes("private detail"),
  );
});
test("SkyNet does not accept false booking success, missing or mismatched tracking numbers", async () => {
  await assert.rejects(
    fixture({ success: true, data: {} }).client.createDocket({
      tracking_no: "QA10001",
    }),
    /uncertain/,
  );
  await assert.rejects(
    fixture({
      success: true,
      data: { tracking_no: "OTHER" },
    }).client.createDocket({ tracking_no: "QA10001" }),
    /different tracking/,
  );
});
test("SkyNet tracking query is bound to the configured account", async () => {
  const f = fixture({
    data: {
      current_status: "In transit",
      events: [
        { status: "Picked up", location: "DEL", date: "2026-12-15 10:00:00" },
      ],
    },
  });
  const raw = await f.client.tracking("QA10001");
  const u = new URL(f.calls[0].url);
  assert.equal(u.searchParams.get("customer_code"), "QA100");
  assert.equal(u.searchParams.get("tracking_no"), "QA10001");
  assert.equal(skynetTrackingView(raw).events[0].title, "Picked up");
  await assert.rejects(f.client.tracking("../other"), /valid/);
});
test("SkyNet real tracking envelope maps docket events and status without exposing customer details", () => {
  const view = skynetTrackingView([
    {
      errors: false,
      docket_info: [
        ["Customer Name", "Private account"],
        ["Status", "In Transit"],
      ],
      docket_events: [
        {
          event_at: "2026-12-13 03:42:27",
          event_description: "Departed to London",
          event_location: "Delhi - INDIA",
          event_state: "in_transit",
          event_remark: "",
        },
      ],
    },
  ]);
  assert.equal(view.status, "In Transit");
  assert.deepEqual(view.events, [
    {
      title: "Departed to London",
      description: "Delhi - INDIA",
      occurred_at: "2026-12-13 03:42:27",
    },
  ]);
  assert.ok(!JSON.stringify(view).includes("Private account"));
});
test("SkyNet order validation preserves provider fields, line weight and explicit tax", () => {
  const d = validateInternationalOrder(order());
  assert.equal(d.products[0].unitWeight, 0.5);
  assert.equal(d.products[0].igstPaid, 0);
  assert.equal(d.skynet.invoiceTypeId, 1);
  assert.equal(d.serviceCode, rate.internal_api_service_code);
  assert.throws(
    () => validateInternationalOrder({ ...order(), skynet: {} }),
    /Complete SkyNet/,
  );
});
test("SkyNet quote fingerprints invalidate account, dimensions, pickup and rating changes", () => {
  const d = order(),
    c = credentials();
  const hash = skynetQuoteFingerprint(d, c);
  assert.equal(
    hash,
    skynetQuoteFingerprint({ ...d, serviceCode: "Another" }, c),
  );
  assert.notEqual(
    hash,
    skynetQuoteFingerprint(
      { ...d, packages: [{ ...d.packages[0], height: 40 }] },
      c,
    ),
  );
  assert.notEqual(
    hash,
    skynetQuoteFingerprint({ ...d, pickupAddressId: randomUUID() }, c),
  );
  assert.notEqual(
    hash,
    skynetQuoteFingerprint(d, { ...c, password: "rotated" }),
  );
  assert.throws(
    () => skynetRateInput({ ...d, packages: [{ weight: -1 }] }),
    /Complete/,
  );
});
const kyc = {
  contactName: "QA Exporter",
  companyName: "QA Company",
  contactEmail: "exporter@example.com",
  documentType: "Passport",
  documentNumber: "QA123456",
};
const pickup = {
  contactName: "Pickup",
  phone: "9999999999",
  addressLine1: "1 Test Street",
  addressLine2: "Unit 1",
  city: "Delhi",
  state: "Delhi",
  pincode: "110037",
};
test("SkyNet docket maps physical boxes, goods invoice and approved exporter without guessed fields", () => {
  const d = validateInternationalOrder(order());
  const payload = buildSkynetDocket(d, kyc, pickup, "QA-REF", [
    { file_path: "https://example.com/signed" },
  ]);
  assert.equal(payload.shipper_company_name, "QA Company");
  assert.equal(payload.shipper_gstin_type, "Passport Number");
  assert.equal(payload.docket_items[0].width, 20);
  assert.equal(payload.free_form_line_items[0].unit_weight, 0.5);
  assert.equal(payload.free_form_note_master_code, "GIFT");
  assert.equal(payload.new_docket_free_form_invoice, "1");
  assert.equal(payload.origin_code, "IN");
  assert.equal(payload.tracking_no, "QA10001");
  assert.equal((payload as any).customer_id, undefined);
});
test("normal seller booking uses its invoice and generated reference without internal invoice IDs or line weights", () => {
  const source = order();
  delete (source.products[0] as any).unitWeight;
  delete (source.products[0] as any).igstPaid;
  const data = validateInternationalOrder(skynetBookingData(source, { originCode: "DEL" }, "owned-order-1"));
  const payload = buildSkynetDocket(data, kyc, pickup, "QA-REF", [{ file_path: "https://example.com/signed" }]);
  assert.equal(payload.new_docket_free_form_invoice, "0");
  assert.equal((payload as any).free_form_invoice_type_id, undefined);
  assert.deepEqual(payload.free_form_line_items, []);
  assert.equal(payload.shipment_value, 100);
  assert.equal(payload.tracking_no, skynetSubmissionReference("owned-order-1"));
  assert.notEqual(payload.tracking_no, skynetSubmissionReference("owned-order-2"));
  assert.match(payload.tracking_no, /^[A-Z0-9]{1,40}$/);
  assert.equal(skynetBookingData(source, { originCode: "BOM" }).skynet.originCode, "BOM");
});
test("SkyNet docket requires carrier invoice type, allocated AWB, line weights, identity and second address lines", () => {
  const d = validateInternationalOrder(order());
  for (const patch of [
    { skynet: { ...d.skynet, invoiceTypeId: 0 } },
    { skynet: { ...d.skynet, trackingNo: "" } },
    { address2: "" },
    { products: [{ ...d.products[0], unitWeight: undefined }] },
  ])
    assert.throws(() =>
      buildSkynetDocket({ ...d, ...patch }, kyc, pickup, "REF", [{}]),
    );
  assert.throws(
    () => buildSkynetDocket(d, kyc, pickup, "REF", []),
    /identity document/,
  );
});
test("SkyNet document booking omits goods invoice lines and uses explicit document value", () => {
  const d = {
    ...order(),
    shipmentType: "documents",
    documentDescription: "Personal letters",
    products: [],
    skynet: { ...order().skynet, documentValue: 0 },
  };
  const p = buildSkynetDocket(d, kyc, pickup, "REF", [{}]);
  assert.equal(p.product_code, "DOX");
  assert.equal(p.new_docket_free_form_invoice, "0");
  assert.equal(p.shipment_value, 0);
  assert.deepEqual(p.free_form_line_items, []);
});
test("SkyNet labels accept only PDF and approved HTTPS hosts, never follow redirects", async () => {
  assert.equal(
    (
      await skynetLabel({
        data: { pdf: Buffer.from("%PDF-1.4 QA").toString("base64") },
      })
    )
      .subarray(0, 5)
      .toString(),
    "%PDF-",
  );
  await assert.rejects(
    skynetLabel({ data: { label_url: "https://evil.test/document" } }),
    /untrusted/,
  );
  await assert.rejects(
    skynetLabel({ data: { pdf: Buffer.from("<html>").toString("base64") } }),
    /valid PDF/,
  );
  await assert.rejects(skynetLabel({ data: {} }), /did not return/);
});
test("SkyNet document links expire and are bound to document, seller and order", () => {
  const previous = process.env.STORE_CREDENTIALS_KEY;
  process.env.STORE_CREDENTIALS_KEY = "qa-signing-key";
  try {
    const document = randomUUID(),
      user = randomUUID(),
      order = randomUUID();
    const u = new URL(skynetDocumentUrl(document, user, order));
    const q = Object.fromEntries(u.searchParams);
    assert.deepEqual(verifySkynetDocument(document, q), { user, order });
    assert.throws(() => verifySkynetDocument(randomUUID(), q), /invalid/);
    assert.throws(
      () => verifySkynetDocument(document, { ...q, user: randomUUID() }),
      /invalid/,
    );
    assert.throws(
      () => verifySkynetDocument(document, q, Number(q.expires) + 1),
      /expired/,
    );
  } finally {
    if (previous === undefined) delete process.env.STORE_CREDENTIALS_KEY;
    else process.env.STORE_CREDENTIALS_KEY = previous;
  }
});
