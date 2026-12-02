/** Synthetic local PDF QA only. No database, provider HTTP, S3 or seller data. */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { renderLabelPdf } from "../services/documents/labelGenerator.js";
import { generateBarcodePng } from "../services/documents/barcode.js";

const output = path.resolve(process.argv[2] ?? "tmp/pdfs/collectable-cod");
await mkdir(output, { recursive: true });
for (const [name, total, cod] of [["partial",899,850],["decimal",1228.48,1126.72],["full-cod",899,899],["prepaid",899,0]] as const) {
  const awb = "QA00004090";
  const buffer = await renderLabelPdf({ settings: { showLogo: false } as any, orderId: "QA-LABEL", awb,
    serviceProvider: "Delhivery DS 500gm", orderDate: "2026-11-26", paymentMode: name === "prepaid" ? "prepaid" : "cod",
    orderAmount: total, codAmount: cod, weightGrams: 240, dimensions: { length: 10, breadth: 10, height: 10 },
    deliveryAddress: { contactName: "QA Buyer", addressLine1: "QA Test Address", city: "Delhi", state: "Delhi", pincode: "110001", phone: "9999999998" },
    products: [{ name: "QA Shirt", sku: "QA-SKU", quantity: 1, unitPrice: total }],
    pickupAddr: { contactName: "QA Seller", addressLine1: "QA Pickup", city: "Surat", state: "Gujarat", pincode: "394101" }, rto: null,
    awbBarcodePng: await generateBarcodePng(awb, { height: 16, scale: 4, includetext: false }), orderBarcodePng: null, logoBuffer: null });
  const target = path.join(output, `${name}.pdf`); await writeFile(target, buffer);
  console.log(JSON.stringify({ target, total, cod, bytes: buffer.length }));
}
