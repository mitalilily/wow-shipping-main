import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { generateDemoBulkDocument } from "../services/demoBulkDocuments.js";
const sample = {
  orderId: "WOW-DEMO-101",
  awb: "DEMO-DOM-101",
  courier: "Delhivery",
  status: "delivered",
  name: "Alex Demo",
  address: "24 Sample Avenue",
  city: "Mumbai",
  pincode: "400001",
  phone: "9999999999",
  email: "demo@example.invalid",
  product: "Sample shirt",
  sku: "DEMO-SKU",
  amount: 1000,
  quantity: 2,
  weight: 0.5,
  length: 20,
  breadth: 15,
  height: 10,
  createdAt: "2026-12-02T09:00:00Z",
};
test("bulk documents produce one downloadable PDF and paginate manifests", async () => {
  const labels = await generateDemoBulkDocument(
    [sample, { ...sample, orderId: "WOW-DEMO-102" }],
    "label",
  );
  assert.equal((await PDFDocument.load(labels)).getPageCount(), 2);
  const manifest = await generateDemoBulkDocument(
    Array.from({ length: 40 }, (_, i) => ({
      ...sample,
      orderId: `WOW-DEMO-${i}`,
    })),
    "manifest",
  );
  assert.ok((await PDFDocument.load(manifest)).getPageCount() > 1);
  const pod = await generateDemoBulkDocument([sample], "pod");
  assert.equal((await PDFDocument.load(pod)).getPageCount(), 1);
});
test("documents reject unbooked and undelivered sample orders where applicable", async () => {
  await assert.rejects(
    () => generateDemoBulkDocument([{ ...sample, awb: "" }], "label"),
    /Book the selected/,
  );
  await assert.rejects(
    () =>
      generateDemoBulkDocument([{ ...sample, status: "in_transit" }], "pod"),
    /only for delivered/,
  );
  await assert.rejects(() => generateDemoBulkDocument([], "manifest"), /1–500/);
});
test("saved label format controls the downloadable page size", async () => {
  const thermal = await PDFDocument.load(
    await generateDemoBulkDocument([sample], "label", { format: "4x6" }),
  );
  const a4 = await PDFDocument.load(
    await generateDemoBulkDocument([sample], "label", {
      format: "A4",
      hideConsigneePhone: true,
    }),
  );
  assert.equal(thermal.getPage(0).getWidth(), 288);
  assert.ok(a4.getPage(0).getWidth() > 590);
  assert.equal(a4.getPageCount(), 1);
});
