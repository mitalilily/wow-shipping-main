import assert from "node:assert/strict";
import test from "node:test";
import { parseShiprocketCommercialAmounts } from "../services/providerCostReconciliation.js";

test("Shiprocket commercial payload maps provider freight, RTO and COD without seller-rate fallbacks", () => {
  const result = parseShiprocketCommercialAmounts({
    invoice_no: "Retail03189",
    charges: {
      freight_charges: "87.91",
      applied_weight_amount: "87.91",
      charged_weight_amount_rto: "N/A",
      applied_weight_amount_rto: "0.00",
      cod_charges: 0,
    },
  });

  assert.deepEqual(result, {
    forwardCost: 87.91,
    rtoCost: 0,
    codCost: 0,
    totalCost: 87.91,
    available: true,
  });
});

test("missing provider commercial amounts remains unavailable instead of copying the seller rate", () => {
  assert.deepEqual(parseShiprocketCommercialAmounts({ charges: {} }), {
    forwardCost: 0,
    rtoCost: 0,
    codCost: 0,
    totalCost: 0,
    available: false,
  });
});
