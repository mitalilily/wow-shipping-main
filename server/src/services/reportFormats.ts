import { AppError } from "../utils/AppError.js";
import { brand } from "../config/brand.js";
import { formatIstDateTime } from "../utils/istDate.js";

export async function csvWorkbook(csv: string) {
  const XLSX = await import("xlsx");
  const workbook = XLSX.read(csv.replace(/^\uFEFF/, ""), {
    type: "string",
    raw: true,
  });
  for (const sheet of Object.values(workbook.Sheets)) {
    const range = XLSX.utils.decode_range(sheet["!ref"] ?? "A1");
    sheet["!cols"] = Array.from({ length: range.e.c + 1 }, () => ({ wch: 24 }));
    for (const key of Object.keys(sheet))
      if (!key.startsWith("!")) {
        const cell = sheet[key];
        if (cell && typeof cell.v === "string" && /^[=+@-]/.test(cell.v)) {
          cell.t = "s";
          delete cell.f;
        }
      }
  }
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
export async function csvRows(csv: string) {
  const XLSX = await import("xlsx");
  const w = XLSX.read(csv.replace(/^\uFEFF/, ""), {
    type: "string",
    raw: true,
  });
  return XLSX.utils.sheet_to_json<string[]>(w.Sheets[w.SheetNames[0]], {
    header: 1,
    defval: "",
    raw: false,
  });
}
export async function renderReportPdf(
  title: string,
  headers: string[],
  rows: string[][],
) {
  if (headers.length > 16 || rows.length > 1000)
    throw new AppError(
      400,
      "PDF supports up to 16 selected fields and 1,000 rows. Choose fewer fields or use CSV / Excel for the full report.",
    );
  if (rows.some((row) => row.some((cell) => String(cell).length > 400)))
    throw new AppError(
      400,
      "Some values are too long for the compact PDF. Use Excel or CSV to retain the complete text.",
    );
  const { default: PDFDocument } = await import("pdfkit");
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
        size: headers.length > 8 ? "A3" : "A4",
        layout: "landscape",
        margin: 30,
        bufferPages: true,
        info: { Title: `${brand.name} - ${title}`, Author: brand.name },
      }),
      chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("error", reject);
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    const width = doc.page.width - 60,
      cellWidth = width / Math.max(headers.length, 1),
      bottom = doc.page.height - 45;
    let y = 30;
    const heading = () => {
      doc
        .fillColor("#1E3A6E")
        .font("Helvetica-Bold")
        .fontSize(17)
        .text(brand.name, 30, 26);
      doc.fontSize(12).text(title, 30, 50);
      doc
        .font("Helvetica")
        .fontSize(8)
        .fillColor("#51607A")
        .text(
          `Generated ${formatIstDateTime(new Date())} IST | ${rows.length} records`,
          30,
          69,
        );
      y = 92;
      const h = Math.max(
        30,
        ...headers.map(
          (label) =>
            doc.fontSize(8).heightOfString(label, { width: cellWidth - 12 }) +
            12,
        ),
      );
      doc.rect(30, y, width, h).fill("#1E3A6E");
      headers.forEach((label, i) =>
        doc
          .fillColor("white")
          .font("Helvetica-Bold")
          .fontSize(8)
          .text(label, 36 + i * cellWidth, y + 6, { width: cellWidth - 12 }),
      );
      y += h;
    };
    heading();
    rows.forEach((row, index) => {
      doc.font("Helvetica").fontSize(8);
      const height = Math.max(
        25,
        ...headers.map(
          (_, i) =>
            doc.heightOfString(String(row[i] ?? ""), {
              width: cellWidth - 12,
            }) + 14,
        ),
      );
      if (y + height > bottom) {
        doc.addPage();
        heading();
      }
      doc.rect(30, y, width, height).fill(index % 2 ? "#F1F5F9" : "#FFFFFF");
      headers.forEach((_, i) =>
        doc
          .fillColor("#0F1B2D")
          .font("Helvetica")
          .fontSize(8)
          .text(String(row[i] ?? ""), 36 + i * cellWidth, y + 7, {
            width: cellWidth - 12,
          }),
      );
      doc
        .moveTo(30, y + height)
        .lineTo(30 + width, y + height)
        .strokeColor("#E2E8F2")
        .stroke();
      y += height;
    });
    const pages = doc.bufferedPageRange();
    for (let i = 0; i < pages.count; i++) {
      doc.switchToPage(i);
      const savedBottomMargin = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc
        .font("Helvetica")
        .fontSize(8)
        .fillColor("#51607A")
        .text(
          `WOW Shipping | ${i + 1} / ${pages.count}`,
          30,
          doc.page.height - 28,
          { width, align: "right", lineBreak: false },
        );
      doc.page.margins.bottom = savedBottomMargin;
    }
    doc.end();
  });
}
