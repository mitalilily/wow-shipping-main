import PDFDocument from "pdfkit";
import { PDFDocument as MergedPDF } from "pdf-lib";
import { AppError } from "../utils/AppError.js";
import { generateInternationalDemoDocument } from "./internationalDocuments.js";
export type DemoBulkDocumentKind = "label" | "invoice" | "manifest" | "pod";
export async function generateDemoBulkDocument(
  orders: any[],
  kind: DemoBulkDocumentKind,
  preferences?: any,
): Promise<Buffer> {
  if (!orders.length || orders.length > 500)
    throw new AppError(400, "Choose 1–500 sample orders");
  if (kind !== "invoice" && orders.some((o) => !o.awb))
    throw new AppError(
      409,
      "Book the selected sample orders before downloading this document",
    );
  if (kind === "pod" && orders.some((o) => o.status !== "delivered"))
    throw new AppError(
      409,
      "Sample proof of delivery is available only for delivered orders",
    );
  if (kind === "label" || kind === "invoice") {
    const merged = await MergedPDF.create();
    for (const order of orders) {
      const bytes = await generateInternationalDemoDocument(
        {
          carrier: order.courier,
          awb: order.awb,
          reference: order.orderId,
          data: {
            name: order.name,
            labelSettings: preferences,
            invoiceSettings: preferences?.invoice,
            address1: order.address,
            city: order.city,
            state: "India",
            postalCode: order.pincode,
            country: "IN",
            phone: order.phone,
            email: order.email,
            weight: order.weight,
            length: order.length,
            breadth: order.breadth,
            height: order.height,
            orderDate: order.createdAt.slice(0, 10),
            preferences: { currency: "INR", purpose: "Commercial" },
            products: [
              {
                name: order.product,
                sku: order.sku,
                hsn: "610910",
                quantity: order.quantity,
                price: order.amount / order.quantity,
              },
            ],
          },
        },
        order.pickup || {
          contactName: "WOW Demo Studio",
          addressLine1: "Sample Business Park",
          city: "New Delhi",
          pincode: "110001",
        },
        kind,
      );
      const source = await MergedPDF.load(bytes);
      const pages = await merged.copyPages(source, source.getPageIndices());
      for (const page of pages) merged.addPage(page);
    }
    return Buffer.from(await merged.save());
  }
  const doc = new PDFDocument({ size: "A4", margin: 40, bufferPages: true }),
    chunks: Buffer[] = [];
  const result = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (b) => chunks.push(b));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  const header = () => {
    doc.fillColor("#1E3A6E").fontSize(21).text("WOW SHIPPINGS");
    doc
      .fillColor("#B45309")
      .fontSize(10)
      .text("DEMONSTRATION ONLY - NO PHYSICAL SHIPMENT");
    doc.moveDown();
    doc
      .fillColor("#17191F")
      .fontSize(17)
      .text(
        kind === "pod" ? "Sample Proof of Delivery" : "Sample Pickup Manifest",
      );
    doc.moveDown();
  };
  header();
  if (kind === "pod")
    orders.forEach((order, i) => {
      if (i) {
        doc.addPage();
        header();
      }
      doc
        .fontSize(11)
        .fillColor("#344354")
        .text(`Order: ${order.orderId}`)
        .text(`AWB: ${order.awb}`)
        .text(`Courier: ${order.courier}`)
        .moveDown()
        .text(`Recipient: ${order.name}`)
        .text(`Address: ${order.address}, ${order.city} ${order.pincode}`)
        .moveDown()
        .text("Status: Delivered in the sample tracking journey")
        .moveDown(2)
        .text("Signature: Sample placeholder - no real signature captured")
        .moveDown(2)
        .fillColor("#B45309")
        .text("NOT VALID AS DELIVERY EVIDENCE");
    });
  else {
    let y = doc.y;
    const tableHeader = () => {
      doc
        .fontSize(10)
        .fillColor("#1E3A6E")
        .text("Order ID", 40, y, { width: 150 })
        .text("AWB", 195, y, { width: 160 })
        .text("Courier", 360, y, { width: 120 })
        .text("Weight", 485, y, { width: 65 });
      y += 25;
    };
    tableHeader();
    for (const o of orders) {
      if (y > 745) {
        doc.addPage();
        header();
        y = doc.y;
        tableHeader();
      }
      doc
        .fillColor("#344354")
        .fontSize(9)
        .text(o.orderId, 40, y, { width: 150, height: 24, ellipsis: true })
        .text(o.awb, 195, y, { width: 160, height: 24, ellipsis: true })
        .text(o.courier, 360, y, { width: 120, height: 24, ellipsis: true })
        .text(`${o.weight} kg`, 485, y, { width: 65 });
      y += 34;
    }
    doc
      .fontSize(10)
      .fillColor("#B45309")
      .text(
        "No courier pickup or handover is requested by this document.",
        40,
        Math.min(y + 15, 780),
        { width: 510 },
      );
  }
  doc.end();
  return result;
}
