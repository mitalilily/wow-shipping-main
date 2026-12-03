import PDFDocument from "pdfkit";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateBarcodePng } from "./documents/barcode.js";

export type DemoDocumentKind = "label" | "invoice" | "packing-list";
const names: Record<string, string> = {
  aramex: "Aramex",
  dhl: "DHL Express",
  fedex: "FedEx",
};
export async function generateInternationalDemoDocument(
  order: any,
  pickup: any,
  kind: DemoDocumentKind,
): Promise<Buffer> {
  const data = order.data;
  const label = kind === "label";
  const labelSettings = data.labelSettings;
  const invoiceSettings = data.invoiceSettings;
  const doc = new PDFDocument({
    size: label ? (labelSettings?.format === "A4" ? "A4" : [288, 432]) : "A4",
    margin: label ? 20 : 40,
    bufferPages: true,
    autoFirstPage: true,
  });
  const chunks: Buffer[] = [];
  const result = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (b) => chunks.push(b));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const font = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "../assets/Manrope-Medium.ttf",
  );
  if (existsSync(font)) {
    doc.registerFont("Brand", font);
    doc.font("Brand");
  } else doc.font("Helvetica");
  const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const header = () => {
    doc
      .fillColor("#0875C8")
      .fontSize(label ? 15 : 20)
      .text("WOW SHIPPINGS");
    doc
      .fillColor("#C24E19")
      .fontSize(label ? 8 : 10)
      .text("DEMO ONLY - NOT VALID FOR SHIPPING");
    doc.moveDown(0.7);
    doc
      .fillColor("#17191F")
      .fontSize(label ? 12 : 17)
      .text(
        kind === "invoice"
          ? "Commercial Invoice"
          : kind === "packing-list"
            ? "Packing List"
            : "Sample Shipping Label",
      );
    doc.moveDown(0.6);
  };
  header();
  const line = (text: string, size = 9) => {
    doc
      .fillColor("#344354")
      .fontSize(size)
      .text(text, doc.page.margins.left, doc.y, {
        width,
        ...(label ? { height: size * 2.6, ellipsis: true } : {}),
      });
  };
  if (label) {
    line(names[order.carrier] || order.carrier, 12);
    line(order.awb, 10);
    doc.moveDown(0.3);
    const barcode = await generateBarcodePng(order.awb);
    doc.image(barcode, doc.x, doc.y, { fit: [width, 45] });
    doc.y += 52;
    line("DELIVER TO", 8);
    line(data.name, 12);
    line([data.address1, data.address2].filter(Boolean).join(", "));
    line(`${data.city}, ${data.state} ${data.postalCode}`);
    line(data.country, 11);
    if (!labelSettings?.hideConsigneePhone) line(`Phone: ${data.phone}`);
    doc.moveDown(0.6);
    line("FROM", 8);
    line(pickup.contactName || pickup.nickname || "Demo Warehouse");
    if (labelSettings?.showShipperAddress !== false)
      line(`${pickup.addressLine1}, ${pickup.city} ${pickup.pincode}`);
    if (labelSettings?.showShipperPhone)
      line(`Dispatch: ${pickup.phone || "9999999999"}`);
    if (labelSettings?.format === "4x6-full") {
      if (!labelSettings.hideProduct)
        line(
          data.products.map((p: any) => `${p.name} x ${p.quantity}`).join(", "),
        );
      if (!labelSettings.hideSku)
        line(data.products.map((p: any) => p.sku).join(", "));
    }
    if (labelSettings?.showPrice)
      line(
        `Order value: ${data.preferences.currency} ${data.products.reduce((sum: number, p: any) => sum + p.price * p.quantity, 0).toFixed(2)}`,
      );
    if (labelSettings?.showSupport) line("Support: support@example.invalid", 7);
    doc.moveDown(0.4);
    line(
      `Package: ${data.weight} kg | ${data.length} x ${data.breadth} x ${data.height} cm`,
    );
    line(`Reference: ${order.reference}`, 7);
    doc.moveDown(0.5);
    line("DEMO ONLY. No pickup, shipment or charge.", 7);
  } else {
    line(`Reference: ${order.reference}`);
    line(
      `Invoice: ${data.invoiceNumber || (invoiceSettings?.prefix ? `${invoiceSettings.prefix}${String(invoiceSettings.series || 1).padStart(5, "0")}` : order.reference)}`,
    );
    line(
      `Order date: ${data.orderDate}   |   Currency: ${data.preferences.currency}`,
    );
    if (invoiceSettings?.fields?.["AWB No."] !== false)
      line(`Demo AWB: ${order.awb || "Not booked"}`);
    doc.moveDown();
    line("EXPORTER / SHIPPER", 10);
    line(pickup.contactName || pickup.nickname || "Demo Warehouse");
    line(
      [
        pickup.addressLine1,
        pickup.addressLine2,
        pickup.city,
        pickup.state,
        pickup.pincode,
        pickup.country,
      ]
        .filter(Boolean)
        .join(", "),
    );
    doc.moveDown();
    line("CONSIGNEE", 10);
    line(data.name);
    line(
      [
        data.address1,
        data.address2,
        data.city,
        data.state,
        data.postalCode,
        data.country,
      ]
        .filter(Boolean)
        .join(", "),
    );
    line(
      [
        invoiceSettings?.fields?.["Customer Email"] !== false ? data.email : "",
        invoiceSettings?.fields?.["Customer Phone"] !== false ? data.phone : "",
      ]
        .filter(Boolean)
        .join(" | "),
    );
    doc.moveDown();
    line(
      `Shipment purpose: ${data.preferences.purpose} | Incoterm: ${data.preferences.incoterm || "Not specified"} | Payment: Prepaid`,
    );
    doc.moveDown();
    const left = doc.page.margins.left;
    const columns =
      kind === "invoice"
        ? [left, left + 260, left + 350, left + 410]
        : [left, left + 300, left + 390];
    const tableHeader = () => {
      const y = doc.y;
      doc.rect(left, y, width, 23).fill("#EAF4FC");
      doc.fillColor("#17324E").fontSize(9);
      doc.text("Product / HSN", columns[0] + 6, y + 7, { width: 250 });
      doc.text("Quantity", columns[1], y + 7, { width: 70 });
      if (kind === "invoice") {
        doc.text("Unit Price", columns[2], y + 7, { width: 70 });
        doc.text("Amount", columns[3], y + 7, { width: 90 });
      } else doc.text("SKU", columns[2], y + 7, { width: 100 });
      doc.y = y + 30;
    };
    tableHeader();
    for (const product of data.products) {
      const description = `${product.name}\nHSN: ${product.hsn}${product.description ? " | " + product.description : ""}`;
      doc.fontSize(9);
      const height = Math.max(
        35,
        doc.heightOfString(description, {
          width: kind === "invoice" ? 245 : 285,
        }) + 14,
      );
      if (doc.y + height > doc.page.height - 85) {
        doc.addPage();
        header();
        tableHeader();
      }
      const y = doc.y;
      doc.fillColor("#344354").text(description, columns[0] + 6, y, {
        width: kind === "invoice" ? 245 : 285,
      });
      doc.text(String(product.quantity), columns[1], y, { width: 65 });
      if (kind === "invoice") {
        doc.text(Number(product.price).toFixed(2), columns[2], y, {
          width: 65,
        });
        doc.text(
          (Number(product.price) * Number(product.quantity)).toFixed(2),
          columns[3],
          y,
          { width: 90 },
        );
      } else doc.text(product.sku || "-", columns[2], y, { width: 100 });
      doc
        .moveTo(left, y + height - 5)
        .lineTo(left + width, y + height - 5)
        .strokeColor("#E7EBF0")
        .stroke();
      doc.y = y + height;
    }
    if (doc.y > doc.page.height - 170) {
      doc.addPage();
      header();
    }
    doc.moveDown();
    line(
      `Package: ${data.weight} kg | ${data.length} x ${data.breadth} x ${data.height} cm`,
    );
    if (kind === "invoice") {
      const subtotal = data.products.reduce(
        (total: number, p: any) => total + Number(p.price) * Number(p.quantity),
        0,
      );
      const extras =
        Number(data.shippingCharges || 0) +
        Number(data.giftWrap || 0) +
        Number(data.transactionFee || 0) -
        Number(data.discount || 0);
      line(
        `Product subtotal: ${data.preferences.currency} ${subtotal.toFixed(2)}`,
      );
      line(
        `Other charges / discounts: ${data.preferences.currency} ${extras.toFixed(2)}`,
      );
      line(
        `Declared total: ${data.preferences.currency} ${(subtotal + extras).toFixed(2)}`,
        12,
      );
    }
    doc.moveDown();
    line(
      "SAMPLE DOCUMENT - FOR DEMONSTRATION ONLY. This document is not a tax invoice, customs declaration, proof of identity or valid carrier document. No goods have been shipped and no amount has been charged.",
      8,
    );
  }
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    // Footers sit outside the content margin; suppress PDFKit's automatic
    // page creation while drawing them into the already buffered page.
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc
      .fillColor("#8893A0")
      .fontSize(7)
      .text(
        `WOW Shippings Demo | ${i + 1} / ${range.count}`,
        doc.page.margins.left,
        doc.page.height - 24,
        { width, align: "center", lineBreak: false },
      );
    doc.page.margins.bottom = bottom;
  }
  doc.end();
  return result;
}
