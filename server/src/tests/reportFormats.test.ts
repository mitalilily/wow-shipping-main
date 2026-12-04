import test from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import {
  csvWorkbook,
  csvRows,
  renderReportPdf,
} from "../services/reportFormats.js";
test("Excel and PDF exports preserve report headers and paginate without hidden columns", async () => {
  const csv = '\uFEFFCompany,Amount\n"WOW, Store",100\n';
  const buffer = await csvWorkbook(csv);
  assert.equal(buffer.subarray(0, 2).toString(), "PK");
  assert.deepEqual(await csvRows(csv), [
    ["Company", "Amount"],
    ["WOW, Store", "100"],
  ]);
  const pdf = await renderReportPdf(
    "Shipping Charge Report",
    ["Order", "Seller", "AWB", "Shipping Charge"],
    Array.from({ length: 50 }, (_, i) => [
      `WOW-${i}`,
      "Sample Seller",
      "QA-ONLY-AWB",
      "INR 125.00",
    ]),
  );
  assert.ok((await PDFDocument.load(pdf)).getPageCount() > 1);
  assert.equal((await PDFDocument.load(await renderReportPdf('One page',['Order'],[['WOW-1']]))).getPageCount(),1,'A footer must not generate an empty page');
  await assert.rejects(
    renderReportPdf("Too wide", Array(17).fill("Field"), []),
    /16 selected fields/,
  );
});
