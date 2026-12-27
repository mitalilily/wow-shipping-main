import PDFDocument from "pdfkit";

/**
 * ──────────────────────────────────────────────────────────────────────────
 *  PICKUP MANIFEST — brand-wise handover sheet
 * ──────────────────────────────────────────────────────────────────────────
 *  One *section* per courier brand, each starting on a fresh page and each
 *  carrying its own manifest number, shipment count and executive sign-off
 *  block — that is what a pickup executive signs against, and an executive
 *  from Blue Dart must never be handed a sheet listing Delhivery shipments.
 *
 *  Branding rules (deliberate, see the seller white-label convention):
 *    • the logo is always the *platform's* (ours) — never the aggregator's
 *    • the "Courier" line is the real courier BRAND (Blue Dart, Delhivery …),
 *      never the aggregator / service-provider slug the order was booked on
 *
 *  This file is pure layout: everything it renders is resolved by the caller
 *  (see documents/index.ts) so the sheet can be composed and tested without a
 *  database.
 */

// ── Page geometry (A4 portrait: 595.28 × 841.89pt) ──

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const M = 30; // outer margin (border box)
const PAD = 16; // padding inside the border box
const L = M + PAD; // content left
const R = PAGE_W - M - PAD; // content right
const CW = R - L; // content width
const TOP = M + PAD;
const BOTTOM = PAGE_H - M - PAD - 20; // lowest y content may occupy
/**
 * Lowest baseline for the "page x of y" label (it otherwise sits just under
 * the border box). It must stay above PDFKit's own bottom margin — text placed
 * below it silently spawns a blank page, which is how a 3-page manifest turns
 * into a 6-page one.
 */
const FOOT_LABEL_Y = BOTTOM + PAD + 10;

// ── Palette ──

const INK = "#111827";
const MUTED = "#6b7280";
const HAIR = "#d1d5db";
const FAINT = "#e9ecef";
const HEAD = "#f3f4f6";

// ── Table columns ──

const COL = {
  sno: { x: L, w: 30 },
  order: { x: L + 30, w: 88 },
  check: { x: L + 118, w: 26 },
  awb: { x: L + 144, w: 104 },
  contents: { x: L + 248, w: 132 },
  barcode: { x: L + 380, w: CW - 380 },
} as const;

const ROW_MIN_H = 26;
const LINE_H = 8.5;
const TABLE_HEAD_H = 18;
const MAX_CONTENT_LINES = 4;

/**
 * Masthead and sign-off blocks occupy a FIXED height. Pagination is planned
 * before a single glyph is drawn, so any block whose height depended on how a
 * seller's name wrapped would let rows spill past the page bottom.
 */
const MASTHEAD_H = 74;
const CONT_HEAD_H = 18;
const FOOTER_H = 186;
const MAX_ADDRESS_LINES = 3;

// ── Public types ──

export interface ManifestLine {
  /** Seller's own order number (orders.order_id). */
  orderNo: string;
  awb: string;
  /** One entry per product — rendered one per line in the Contents column. */
  contents: string[];
  /** CODE128 PNG of the AWB (bars only). Null when the AWB is missing/unscannable. */
  barcodePng: Buffer | null;
}

export interface ManifestGroup {
  /** Sequential, human-quotable id — e.g. "MANIFEST-0293". */
  manifestId: string;
  /** Courier BRAND name (Blue Dart, Delhivery …) — never the aggregator slug. */
  courierName: string;
  businessFreight?: boolean;
  lines: ManifestLine[];
  /** Pickup details for this brand's shipments, when they differ per group. */
  seller?: ManifestSeller;
}

export interface ManifestSeller {
  name: string;
  /** Pickup location, pre-split into printable lines. */
  addressLines: string[];
  contact?: string | null;
}

export interface ManifestDocInput {
  /** Platform display name — heads every sheet ("WOW Shipping Manifest"). */
  platformName: string;
  /** Platform logo PNG. Always ours; never a courier's. */
  logo: Buffer | null;
  generatedAt: Date;
  seller: ManifestSeller;
  groups: ManifestGroup[];
}

// ── Helpers ──

function formatStamp(d: Date): string {
  const date = d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
  const time = d
    .toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
      timeZone: "Asia/Kolkata",
    })
    .toLowerCase();
  return `${date}, ${time}`;
}

/** Contents trimmed to a printable number of lines, with an overflow marker. */
function contentLines(contents: string[]): string[] {
  const clean = contents.map((c) => c.trim()).filter(Boolean);
  if (clean.length === 0) return ["—"];
  if (clean.length <= MAX_CONTENT_LINES) return clean;
  return [...clean.slice(0, MAX_CONTENT_LINES - 1), `+${clean.length - MAX_CONTENT_LINES + 1} more item(s)`];
}

function rowHeight(lines: string[]): number {
  return Math.max(ROW_MIN_H, 10 + lines.length * LINE_H);
}

type Doc = InstanceType<typeof PDFDocument>;

/**
 * A rendered page: which group it belongs to, which rows it carries and
 * whether the sign-off block closes out here. Computed up-front so every sheet
 * can print an honest "page 2 of 3".
 */
interface PlannedPage {
  groupIndex: number;
  /** Full masthead (logo + seller + manifest id) — first page of a group only. */
  masthead: boolean;
  rows: number[];
  footer: boolean;
}

export function drawDashedRule(doc: Doc, y: number) {
  doc
    .save()
    .strokeColor(HAIR)
    .lineWidth(0.7)
    .dash(3, { space: 2.5 })
    .moveTo(L, y)
    .lineTo(R, y)
    .stroke()
    .undash()
    .restore();
}

/**
 * Masthead: platform logo + title, seller/courier on the left, ids on the
 * right. Fixed height ({@link MASTHEAD_H}) — long names are ellipsised rather
 * than wrapped so the planned pagination always matches what is drawn.
 */
function drawMasthead(doc: Doc, input: ManifestDocInput, group: ManifestGroup): number {
  const y0 = TOP;

  if (input.logo) {
    try {
      doc.image(input.logo, L, y0, { fit: [96, 26] });
    } catch {
      /* a broken logo must never break the manifest */
    }
  }

  doc.fillColor(INK).font("Helvetica-Bold").fontSize(13);
  doc.text(`${input.platformName} ${group.businessFreight ? "B2B Manifest" : "Manifest"}`, L, y0 + 2, { width: CW, align: "center", lineBreak: false });
  doc.fillColor(MUTED).font("Helvetica").fontSize(7);
  doc.text(`Generated on: ${formatStamp(input.generatedAt)}`, L, y0 + 19, {
    width: CW,
    align: "center",
    lineBreak: false,
  });

  // Left column — who is handing over, and to which brand.
  const leftW = CW * 0.55;
  const rightX = L + leftW;
  const rightW = CW - leftW;

  const pair = (label: string, value: string, y: number) => {
    doc.fillColor(INK).font("Helvetica").fontSize(8.5);
    doc.text(label, L, y, { width: leftW, continued: true, lineBreak: false });
    doc.font("Helvetica-Bold").text(value, { width: leftW, ellipsis: true, lineBreak: false });
  };
  const seller = group.seller ?? input.seller;
  pair("Seller: ", seller.name, y0 + 36);
  pair("Courier: ", group.courierName, y0 + 48);

  // Right column — manifest identity.
  doc.font("Helvetica").fontSize(8.5).fillColor(INK);
  doc.text(`Manifest ID : ${group.manifestId}`, rightX, y0 + 36, {
    width: rightW,
    align: "right",
    lineBreak: false,
  });
  doc.text(`Total shipments to dispatch : ${group.lines.length}`, rightX, y0 + 48, {
    width: rightW,
    align: "right",
    lineBreak: false,
  });

  doc.save().strokeColor(HAIR).lineWidth(0.8)
    .moveTo(L, y0 + 64).lineTo(R, y0 + 64).stroke().restore();

  return TOP + MASTHEAD_H;
}

/**
 * Slim running header for continuation pages. Sheets get separated on a
 * warehouse floor, so every page must still name its manifest and its brand.
 */
function drawContinuationHeader(doc: Doc, input: ManifestDocInput, group: ManifestGroup): number {
  const seller = group.seller ?? input.seller;
  doc.fillColor(MUTED).font("Helvetica").fontSize(7.5);
  doc.text(`${group.manifestId}  ·  ${group.courierName}  (contd.)`, L, TOP, {
    width: CW * 0.6,
    lineBreak: false,
    ellipsis: true,
  });
  doc.text(`Seller: ${seller.name}`, L + CW * 0.6, TOP, {
    width: CW * 0.4,
    align: "right",
    lineBreak: false,
    ellipsis: true,
  });
  doc.save().strokeColor(FAINT).lineWidth(0.6)
    .moveTo(L, TOP + 12).lineTo(R, TOP + 12).stroke().restore();
  return TOP + CONT_HEAD_H;
}

function drawTableHead(doc: Doc, y: number): number {
  doc.save().rect(L, y, CW, TABLE_HEAD_H).fill(HEAD).restore();

  doc.fillColor(MUTED).font("Helvetica-Bold").fontSize(7);
  const ty = y + 6;
  doc.text("S.no", COL.sno.x, ty, { width: COL.sno.w, align: "center" });
  doc.text("Order no", COL.order.x, ty, { width: COL.order.w });
  doc.text("Awb no", COL.awb.x, ty, { width: COL.awb.w });
  doc.text("Contents", COL.contents.x, ty, { width: COL.contents.w });
  doc.text("Barcode", COL.barcode.x, ty, { width: COL.barcode.w, align: "center" });

  doc.save().strokeColor(HAIR).lineWidth(0.6).moveTo(L, y + TABLE_HEAD_H).lineTo(R, y + TABLE_HEAD_H).stroke().restore();
  return y + TABLE_HEAD_H;
}

function drawRow(doc: Doc, line: ManifestLine, index: number, y: number, lines: string[]): number {
  const h = rowHeight(lines);
  const mid = y + h / 2;

  doc.fillColor(INK).font("Helvetica").fontSize(7);
  doc.text(String(index + 1), COL.sno.x, mid - 3.5, { width: COL.sno.w, align: "center" });
  doc.font("Helvetica-Bold").fontSize(7.5);
  doc.text(line.orderNo, COL.order.x, mid - 4, { width: COL.order.w, ellipsis: true, lineBreak: false });

  // Tick box the executive marks off while loading the shipment.
  doc.save().strokeColor("#9ca3af").lineWidth(0.8)
    .rect(COL.check.x + COL.check.w / 2 - 5, mid - 5, 10, 10).stroke().restore();

  doc.fillColor(INK).font("Courier").fontSize(7.5);
  doc.text(line.awb || "—", COL.awb.x, mid - 4, { width: COL.awb.w, ellipsis: true, lineBreak: false });

  doc.font("Helvetica").fontSize(6.5).fillColor("#374151");
  let cy = y + (h - lines.length * LINE_H) / 2;
  for (const l of lines) {
    doc.text(l, COL.contents.x, cy, { width: COL.contents.w, ellipsis: true, lineBreak: false });
    cy += LINE_H;
  }

  if (line.barcodePng) {
    try {
      doc.image(line.barcodePng, COL.barcode.x + 4, mid - 8, {
        fit: [COL.barcode.w - 8, 17],
        align: "center",
        valign: "center",
      });
    } catch {
      /* ignore an unrenderable barcode — the AWB is still printed above */
    }
  }

  y += h;
  doc.save().strokeColor(FAINT).lineWidth(0.5).moveTo(L, y).lineTo(R, y).stroke().restore();
  return y;
}

/** Blank-line helper for the hand-over block. */
function fillLine(doc: Doc, label: string, x: number, y: number, labelW: number, lineW: number, value?: string) {
  doc.fillColor(INK).font("Helvetica").fontSize(8);
  doc.text(label, x, y, { width: labelW, lineBreak: false });
  if (value) {
    doc.font("Helvetica-Bold").fontSize(8);
    doc.text(value, x + labelW + 4, y, { width: lineW - 4, ellipsis: true, lineBreak: false });
  }
  doc.save().strokeColor("#9ca3af").lineWidth(0.6)
    .moveTo(x + labelW, y + 10).lineTo(x + labelW + lineW, y + 10).stroke().restore();
}

/** Executive sign-off block that closes a brand's section. */
function drawFooter(doc: Doc, input: ManifestDocInput, group: ManifestGroup, y: number): number {
  const seller = group.seller ?? input.seller;
  drawDashedRule(doc, y);
  y += 8;

  doc.fillColor(INK).font("Helvetica-Bold").fontSize(9);
  // "Ekart Logistics Logistics Executive" reads like a bug to whoever signs it.
  const role = /logistics$/i.test(group.courierName.trim()) ? "Executive" : "Logistics Executive";
  doc.text(`To Be Filled By ${group.courierName} ${role}`, L, y, {
    width: CW,
    align: "center",
  });
  y += 12;
  drawDashedRule(doc, y);
  y += 14;

  const colX = L + 40;
  const rightX = L + CW / 2 + 20;
  const labelW = 70;
  const lineW = 110;

  fillLine(doc, "Pick up time :", colX, y, labelW, lineW);
  fillLine(doc, "Total items picked:", rightX, y, 90, lineW);
  y += 22;
  fillLine(doc, "FE Name:", colX, y, labelW, lineW);
  fillLine(doc, "Seller Name:", rightX, y, 90, lineW, seller.name);
  y += 22;
  fillLine(doc, "FE Signature:", colX, y, labelW, lineW);
  fillLine(doc, "Seller Signature:", rightX, y, 90, lineW);
  y += 22;
  fillLine(doc, "FE Phone:", colX, y, labelW, lineW);
  y += 26;

  doc.fillColor(MUTED).font("Helvetica").fontSize(6.5);
  for (const l of seller.addressLines.slice(0, MAX_ADDRESS_LINES)) {
    doc.text(l, L, y, { width: CW, align: "center", lineBreak: false, ellipsis: true });
    y += 9;
  }
  if (seller.contact) {
    doc.font("Helvetica-Bold").fontSize(6.5).fillColor(INK);
    doc.text(`Contact : ${seller.contact}`, L, y, { width: CW, align: "center", lineBreak: false });
    y += 10;
  }

  doc.fillColor(MUTED).font("Helvetica").fontSize(6.5);
  doc.text("This is a system generated document", L, y + 3, { width: CW, align: "center", lineBreak: false });
  return y + 14;
}

/**
 * Plan pagination for every group before rendering, so each page can print an
 * accurate "page x of y" and no sign-off block is ever split across a break.
 */
function planPages(input: ManifestDocInput, rowHeights: number[][]): PlannedPage[] {
  const pages: PlannedPage[] = [];

  input.groups.forEach((group, gi) => {
    let i = 0;
    let masthead = true;
    while (i < group.lines.length || masthead) {
      let y = TOP + (masthead ? MASTHEAD_H : CONT_HEAD_H) + TABLE_HEAD_H;
      const rows: number[] = [];
      while (i < group.lines.length && y + rowHeights[gi][i] <= BOTTOM) {
        y += rowHeights[gi][i];
        rows.push(i);
        i++;
      }
      // A single row taller than a whole page would otherwise loop forever;
      // take it anyway and let it be the only row on the sheet.
      if (rows.length === 0 && i < group.lines.length) {
        y += rowHeights[gi][i];
        rows.push(i);
        i++;
      }
      const done = i >= group.lines.length;
      const footerFits = done && y + 6 + FOOTER_H <= BOTTOM;
      pages.push({ groupIndex: gi, masthead, rows, footer: footerFits });
      masthead = false;
      if (done) {
        if (!footerFits) pages.push({ groupIndex: gi, masthead: false, rows: [], footer: true });
        break;
      }
    }
  });

  return pages;
}

/**
 * Render the manifest PDF: one section per courier brand, each on its own page.
 */
export async function generateManifest(input: ManifestDocInput): Promise<Buffer> {
  const groups = input.groups.filter((g) => g.lines.length > 0);
  if (groups.length === 0) throw new Error("Manifest requires at least one shipment");
  const data: ManifestDocInput = { ...input, groups };

  const perGroupLines = groups.map((g) => g.lines.map((l) => contentLines(l.contents)));
  const rowHeights = perGroupLines.map((g) => g.map((lines) => rowHeight(lines)));
  const pages = planPages(data, rowHeights);

  // Page numbers restart per brand — each section is its own hand-over sheet.
  const pageTotals = new Map<number, number>();
  for (const p of pages) pageTotals.set(p.groupIndex, (pageTotals.get(p.groupIndex) ?? 0) + 1);

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: M, bottom: M, left: M, right: M },
      autoFirstPage: false,
      info: { Title: "Pickup Manifest", Author: data.platformName },
    });

    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const seen = new Map<number, number>();

    pages.forEach((page) => {
      const group = groups[page.groupIndex];
      const lines = perGroupLines[page.groupIndex];
      doc.addPage();

      let y = page.masthead
        ? drawMasthead(doc, data, group)
        : drawContinuationHeader(doc, data, group);

      if (page.rows.length > 0) {
        y = drawTableHead(doc, y);
        for (const idx of page.rows) {
          y = drawRow(doc, group.lines[idx], idx, y, lines[idx]);
        }
        y += 6;
      }

      if (page.footer) {
        y = drawFooter(doc, data, group, page.rows.length === 0 ? y + 8 : y);
      }

      // Border box around the sheet, drawn last so nothing paints over it.
      const boxBottom = Math.min(BOTTOM + PAD, y + PAD);
      doc.save().strokeColor(HAIR).lineWidth(0.8)
        .rect(M, M, PAGE_W - M * 2, boxBottom - M)
        .stroke().restore();

      const n = (seen.get(page.groupIndex) ?? 0) + 1;
      seen.set(page.groupIndex, n);
      doc.fillColor(MUTED).font("Helvetica").fontSize(7);
      doc.text(`page ${n} of ${pageTotals.get(page.groupIndex)}`, L, Math.min(boxBottom + 10, FOOT_LABEL_Y), {
        width: CW,
        align: "center",
        lineBreak: false,
      });
    });

    doc.end();
  });
}
