import test from "node:test";
import assert from "node:assert/strict";
import { internationalFormIssues } from "../src/pages/international/bookingValidation.ts";

const goods = (): any => ({
  shipmentType: "goods", customsRoute: "CSB-IV", pickupAddressId: "pickup", country: "GB",
  postalCode: "SW1A 1AA", state: "London", city: "London", address1: "1 QA Street",
  phone: "+441234567890", name: "QA Recipient", email: "qa@example.invalid", orderDate: "2026-12-15",
  invoiceNumber: "INV-1", invoiceDate: "2026-12-15", invoiceType: "proforma", dutyPayer: "recipient",
  preferences: { purpose: "Gift", igst: "A" }, nonSaleDeclaration: true, customsDeclaration: true, exporterConfirmed: true,
  products: [{ name: "Book", description: "Printed book", hsn: "49019900", price: 100, quantity: 1, originCountry: "IN", unit: "PCS" }],
  packages: [{ weight: 1, length: 20, breadth: 10, height: 10 }],
});
test("complete gift form passes while all missing fields are reported together", () => {
  assert.deepEqual(internationalFormIssues(goods()), []);
  const form = goods();
  form.name = ""; form.email = "invalid"; form.packages[0].weight = ""; form.products[0].hsn = "123";
  const errors = internationalFormIssues(form);
  assert.ok(errors.some(e => e.label === "Full Name"));
  assert.ok(errors.some(e => e.label === "Email Id"));
  assert.ok(errors.some(e => e.label === "Weight (kg)" && e.index === 0));
  assert.ok(errors.some(e => e.label === "HSN Code" && e.index === 0));
});
test("document form avoids irrelevant goods fields, while commercial exports require correct route and tax treatment", () => {
  const form = goods(); Object.assign(form, { shipmentType: "documents", customsRoute: "CSB-III", documentDescription: "Signed papers", noCommercialValue: true, invoiceNumber: "", invoiceDate: "", invoiceType: "", products: [], preferences: { purpose: "Other" }, otherPurpose: "Personal correspondence" });
  assert.deepEqual(internationalFormIssues(form), []);
  const commercial = goods(); commercial.preferences.purpose = "Commercial";
  assert.ok(internationalFormIssues(commercial).some(e => e.label === "How will customs clear it?"));
  assert.ok(internationalFormIssues(commercial).some(e => e.label === "Invoice type"));
  assert.ok(internationalFormIssues(commercial).some(e => e.label === "Export tax treatment"));
});
test("multiple packages and products identify the failing row and third-party data is conditional", () => {
  const form = goods(); form.products.push({ ...form.products[0], hsn: "bad" });
  form.packages.push({ weight: 1, length: 0, breadth: 10, height: 10 });
  form.dutyPayer = "thirdParty";
  const errors = internationalFormIssues(form);
  assert.ok(errors.some(e => e.label === "HSN Code" && e.index === 1));
  assert.ok(errors.some(e => e.label === "length (cm)" && e.index === 1));
  assert.ok(errors.some(e => e.label === "Importer / third-party legal name"));
});
test("Shipmozo needs the product name, value, quantity and destination HSN without duplicate product metadata", () => {
  const form = goods(); form.carrier = "shipmozo";
  delete form.products[0].description;
  delete form.products[0].unit;
  delete form.products[0].originCountry;
  form.products[0].hsn = "4901990000";
  assert.deepEqual(internationalFormIssues(form), []);
});
