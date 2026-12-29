import test from "node:test";
import assert from "node:assert/strict";
import { validateInternationalOrder } from "../services/internationalValidation.js";
import {
  requiredOrderDocuments,
  validateKycSubmission,
} from "../services/internationalCompliance.js";
import { clearanceFingerprint } from "../services/internationalReadiness.js";
const base = (): any => ({
  complianceVersion: 2,
  carrier: "m5c",
  serviceCode: "S195",
  shipmentType: "goods",
  customsRoute: "CSB-IV",
  pickupAddressId: "11111111-1111-4111-8111-111111111111",
  country: "US",
  postalCode: "10001",
  state: "NY",
  city: "New York",
  address1: "1 Test Road",
  phone: "+12125550100",
  name: "QA Recipient",
  email: "qa@example.com",
  orderDate: "2026-12-15",
  invoiceNumber: "P-1",
  invoiceDate: "2026-12-14",
  invoiceType: "proforma",
  dutyPayer: "recipient",
  nonSaleDeclaration: true,
  customsDeclaration: true,
  exporterConfirmed: true,
  packages: [
    { weight: 1, length: 10, breadth: 20, height: 30 },
    { weight: 2, length: 20, breadth: 20, height: 20 },
  ],
  documentIds: [],
  preferences: { purpose: "Gift", currency: "INR", igst: "A", incoterm: "DAP" },
  products: [
    {
      name: "Book",
      description: "Printed book",
      hsn: "49019900",
      quantity: 1,
      price: 100,
      originCountry: "IN",
      unit: "PCS",
      box: 2,
    },
  ],
});
test("gift preserves origin, unit, box, invoice date and total package weight", () => {
  const d = validateInternationalOrder(base());
  assert.equal(d.weight, 3);
  assert.equal(d.invoiceDate, "2026-12-14");
  assert.equal(d.products[0].originCountry, "IN");
  assert.equal(d.products[0].box, 2);
  assert.equal(d.packages.length, 2);
  assert.deepEqual(requiredOrderDocuments(d), [
    "invoice",
    "packingList",
    "giftDeclaration",
  ]);
});
test("literal CSB choices survive a saved draft without changing the customs route", () => {
  const draft = validateInternationalOrder({ ...base(), classificationChoice: "CSB-V",
    customsRoute: "CSB-V", preferences: { purpose: "Commercial", currency: "INR", igst: "C" } }, false);
  assert.equal(draft.classificationChoice, "CSB-V");
  assert.equal(draft.customsRoute, "CSB-V");
  assert.equal(draft.preferences.purpose, "Commercial");
});
test("document route accepts no products and requires no-value declaration", () => {
  const d = {
    ...base(),
    shipmentType: "documents",
    customsRoute: "CSB-III",
    preferences: { purpose: "Other", currency: "INR" },
    otherPurpose: "Personal correspondence",
    documentDescription: "Signed personal letters",
    noCommercialValue: true,
    products: [],
  };
  assert.deepEqual(validateInternationalOrder(d).products, []);
  d.noCommercialValue = false;
  assert.throws(() => validateInternationalOrder(d), /no commercial value/);
  d.noCommercialValue = true;
  d.customsRoute = "CSB-V";
  assert.throws(() => validateInternationalOrder(d), /CSB-III/);
});
test("commercial classification and each line tax are enforced", () => {
  const d = base();
  d.preferences.purpose = "Commercial";
  assert.throws(() => validateInternationalOrder(d), /Commercial sale/);
  d.customsRoute = "CSB-V";
  d.invoiceType = "commercial";
  d.preferences.igst = "C";
  d.products[0].igstPaid = 0;
  d.products[0].cess = 0;
  assert.equal(validateInternationalOrder(d).csbv, true);
  delete d.products[0].cess;
  assert.throws(() => validateInternationalOrder(d), /each CSB-V product/);
});
test("missing origins, invalid box, zero goods value and missing declarations are blocked", () => {
  for (const mutate of [
    (d: any) => {
      d.products[0].originCountry = "";
    },
    (d: any) => {
      d.products[0].box = 3;
    },
    (d: any) => {
      d.products[0].price = 0;
    },
    (d: any) => {
      d.customsDeclaration = false;
    },
    (d: any) => {
      d.preferences.igst = "B";
      d.lutReference = "LUT";
      d.lutExpiry = "2000-01-01";
    },
  ]) {
    const d = base();
    mutate(d);
    assert.throws(() => validateInternationalOrder(d));
  }
});
test("draft retains incomplete fields but rejects invalid document identifiers", () => {
  const d = base();
  d.customsRoute = "";
  d.invoiceNumber = "";
  assert.equal(validateInternationalOrder(d, false).customsRoute, "");
  d.documentIds = ["bad"];
  assert.throws(
    () => validateInternationalOrder(d, false),
    /document selection/,
  );
});
const personal = (): any => ({
  organisationType: "Individual",
  companyName: "QA Exporter",
  registeredAddress1: "1 Test Road",
  registeredCity: "Delhi",
  registeredState: "Delhi",
  registeredPostcode: "110001",
  contactName: "QA",
  contactEmail: "qa@example.com",
  contactPhone: "+919999999999",
  documentType: "Passport",
  documentNumber: "QA123456",
  termsAccepted: true,
});
test("individual KYC uses domestic identity evidence without requiring an international duplicate", () => {
  const docs = ["identity", "addressProof"].map((kind) => ({
    kind,
  }));
  assert.doesNotThrow(() => validateKycSubmission(personal(), docs));
  assert.doesNotThrow(() => validateKycSubmission(personal(), [], true));
  assert.throws(
    () =>
      validateKycSubmission(
        personal(),
        docs.filter((d) => d.kind !== "addressProof"),
      ),
    /addressProof/,
  );
});
test("business KYC reuses approved domestic registration but still needs basic exporter identity", () => {
  const d = {
    ...personal(),
    organisationType: "Company",
    pan: "ABCDE1234F",
    gstStatus: "registered",
    gstin: "07ABCDE1234F1Z5",
    iecStatus: "registered",
    iec: "ABCDE1234F",
  };
  const docs = [
    "identity",
    "addressProof",
    "authorisation",
    "businessRegistration",
    "pan",
    "gstCertificate",
    "iec",
  ].map((kind) => ({ kind }));
  assert.doesNotThrow(() => validateKycSubmission(d, docs));
  assert.doesNotThrow(() => validateKycSubmission(d, [], true));
  assert.throws(() => validateKycSubmission(d, []), /addressProof/);
});
test("clearance fingerprint invalidates after order or KYC changes", () => {
  const a = clearanceFingerprint(
    { encrypted_data: "order" },
    { encrypted_data: "kyc", revision: 1 },
  );
  assert.notEqual(
    a,
    clearanceFingerprint(
      { encrypted_data: "changed" },
      { encrypted_data: "kyc", revision: 1 },
    ),
  );
  assert.notEqual(
    a,
    clearanceFingerprint(
      { encrypted_data: "order" },
      { encrypted_data: "kyc", revision: 2 },
    ),
  );
});

test("pickup changes invalidate the clearance approval", () => {
  assert.notEqual(
    clearanceFingerprint(
      { encrypted_data: "order" },
      { encrypted_data: "kyc", revision: 1 },
      { addressLine1: "Old" },
    ),
    clearanceFingerprint(
      { encrypted_data: "order" },
      { encrypted_data: "kyc", revision: 1 },
      { addressLine1: "New" },
    ),
  );
});

test("ordinary invoice overrides may be omitted and derive from the order, while restricted goods remain checked",()=>{
 const d=base();d.orderId="WOW-EXAMPLE";delete d.invoiceNumber;delete d.invoiceDate;delete d.invoiceType;
 const saved=validateInternationalOrder(d);
 assert.equal(saved.invoiceNumber,"WOW-EXAMPLE");assert.equal(saved.invoiceDate,d.orderDate);assert.equal(saved.invoiceType,"proforma");
 d.containsBattery=true;assert.ok(requiredOrderDocuments(d).includes("msds"));
});

test("courier-free drafts cannot bypass live courier selection",()=>{
 const d=base();d.carrier="unassigned";
 assert.equal(validateInternationalOrder(d,false).carrier,"unassigned");
 assert.throws(()=>validateInternationalOrder(d,true),/Select an assigned courier/);
});

test("explicit CSB-IV and documents do not require a purpose explanation", () => {
  const d = { ...base(), classificationChoice: "CSB-IV", otherPurpose: "",
    preferences: { purpose: "Other", currency: "INR", igst: "A", incoterm: "DAP" } };
  assert.doesNotThrow(() => validateInternationalOrder(d));
  const documents = { ...d, classificationChoice: "", shipmentType: "documents",
    customsRoute: "CSB-III", documentDescription: "Letters", noCommercialValue: true, products: [] };
  assert.doesNotThrow(() => validateInternationalOrder(documents));
  assert.throws(() => validateInternationalOrder({ ...d, classificationChoice: "" }), /purpose/i);
});
