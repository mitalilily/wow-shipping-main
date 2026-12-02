import assert from "node:assert/strict";
import test from "node:test";
import {
  isEmptyWeightDiscrepancyImportRow,
  parseWeightDiscrepancyImportRow,
} from "../services/weightDiscrepancyImport.js";

const dottedsRow = {
  "Transaction ID": "A923214171",
  "Order Number": "WOWO-00000290",
  "AWB Number": 77936919443,
  "Company name": "Dotteds",
  "Courier Name": "Bluedart brands 500 g Surface",
  "Courier Image 1": "https://example.test/weight.jpg",
  "Entered Weight (In KG)": 0.3,
  "Initial Amount Charged": 125,
  "Charge Weight (In KG)": 1,
  "Entered Dimension (LxBxH)": "27x2x34",
  "Charged Dimension (LxBxH)": "28.5x25.7x5.6",
  "Excess Aemount": 70,
  "Final Amount Charged": 195,
  "Weight Dispute Status": "Auto Accept",
  "Total Product": 1,
  "Product 1 Name": "Dotteds Coffee Contrast Piping Track Pant for Men",
};

test("maps the supplied courier-export column names without losing billed charges", () => {
  const imported = parseWeightDiscrepancyImportRow(dottedsRow);
  assert.equal(imported.reportedExcessCharge, 70);
  assert.equal(imported.input.awb, 77936919443);
  assert.equal(imported.input.orderNumber, "WOWO-00000290");
  assert.equal(imported.input.appliedWeight, 0.3);
  assert.equal(imported.input.courierChargedWeight, 1);
  assert.equal(imported.input.productName, "Dotteds Coffee Contrast Piping Track Pant for Men");
  assert.deepEqual(imported.input.dimensions, { length: 28.5, breadth: 25.7, height: 5.6 });
  assert.deepEqual(imported.input.metadata, {
    importSource: "courier_weight_dispute_csv",
    externalReference: "A923214171",
    courierReportedStatus: "Auto Accept",
    initialAmountCharged: 125,
    finalAmountCharged: 195,
    reportedExcessAmount: 70,
    enteredDimensions: "27x2x34",
    chargedDimensions: "28.5x25.7x5.6",
    courierImageUrls: ["https://example.test/weight.jpg"],
    reportedChargeMismatch: false,
  });
});

test("retains inconsistent courier amounts as flagged reference data instead of seller charges", () => {
  const imported = parseWeightDiscrepancyImportRow({ ...dottedsRow, "Excess Aemount": 71 });
  assert.equal((imported.input.metadata as Record<string, unknown>).reportedChargeMismatch, true);
  assert.equal(imported.reportedExcessCharge, 71);
});

test("skips empty and grand-total rows in a courier export", () => {
  assert.equal(isEmptyWeightDiscrepancyImportRow({ "AWB Number": "", "Excess Aemount": "" }), true);
  assert.equal(isEmptyWeightDiscrepancyImportRow({ "Charged Dimension (LxBxH)": "Amount", "Excess Aemount": 2872 }), true);
  assert.equal(isEmptyWeightDiscrepancyImportRow(dottedsRow), false);
});
