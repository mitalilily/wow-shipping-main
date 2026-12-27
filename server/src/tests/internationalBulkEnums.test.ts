import assert from "node:assert/strict";
import test from "node:test";
import { normalizeInternationalBulkEnums } from "../services/internationalBulk.js";

test("CSV and XLSX rows use the same shipment, purpose and customs values", () => {
  const csv = normalizeInternationalBulkEnums({ shipmentType: "NON_DOCUMENT", preferences: { purpose: "Commercial sale" }, customsRoute: "csb-v" });
  const xlsx = normalizeInternationalBulkEnums({ shipmentType: "goods", preferences: { purpose: "Commercial" }, customsRoute: "CSB-V" });
  assert.equal(csv.shipmentType, xlsx.shipmentType);
  assert.equal(csv.preferences.purpose, xlsx.preferences.purpose);
  assert.equal(csv.customsRoute, xlsx.customsRoute);
  assert.equal(normalizeInternationalBulkEnums({ shipmentType: "documents", preferences: { purpose: "SAMPLE" }, customsRoute: "Other" }).preferences.purpose, "Sample");
});

test("bulk enum errors tell the seller which field and values to fix", () => {
  assert.throws(() => normalizeInternationalBulkEnums({ shipmentType: "parcel", preferences: { purpose: "Gift" }, customsRoute: "Other" }), /shipmentType: use documents or goods/);
  assert.throws(() => normalizeInternationalBulkEnums({ shipmentType: "goods", preferences: { purpose: "sale" }, customsRoute: "Other" }), /purpose: use Gift, Sample, Commercial or Other/);
  assert.throws(() => normalizeInternationalBulkEnums({ shipmentType: "goods", preferences: { purpose: "Gift" }, customsRoute: "CSB-X" }), /customsRoute: use CSB-III, CSB-IV, CSB-V or Other/);
});
