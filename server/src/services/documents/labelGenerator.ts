import PDFDocument from "pdfkit";
import fs from "fs";
import path from "path";
import { eq } from "drizzle-orm";
import { db } from "../../config/db.js";
import { orders, pickupAddresses, labelSettings, couriers } from "../../db/schema.js";
import { labelDefaults } from "../operationalSettings.js";
import { generateBarcodePng } from "./barcode.js";
import { downloadDocument } from "../storage.js";
import { courierDisplayName } from "../courier.js";
import { courierPdfIcon } from "./courierIcon.js";
import { drawBlock, drawStack, measureBlock, cityStateLine } from "./pdfText.js";
import logger from "../../config/logger.js";
import { formatIstDate } from "../../utils/istDate.js";

const DEFAULT_LOGO_PATH = path.resolve(process.cwd(), "src/assets/logo.png");

type OrderRow = typeof orders.$inferSelect;
type LabelSettingsRow = typeof labelSettings.$inferSelect;

interface OrderAddress {
  contactName?: string;
  phone?: string;
  email?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  country?: string;
  pincode?: string;
  gstNumber?: string;
}

interface OrderProduct {
  name: string;
  unitPrice: number;
  quantity: number;
  hsn?: string;
  sku?: string;
  size?: string;
  color?: string;
}

interface OrderDimensions {
  length?: number;
  breadth?: number;
  height?: number;
}

type LabelDefaults = Pick<
  LabelSettingsRow,
  | "showLogo"
  | "hideCustomerMobile"
  | "hideCustomerOrderBar"
  | "hideGstNumber"
  | "hidePickupAddress"
  | "hideRtoAddress"
  | "hideRtoName"
  | "hidePickupMobile"
  | "hideRtoMobile"
  | "hidePickupName"
  | "hideHsn"
  | "hideSku"
  | "hideQty"
  | "hideTotalAmount"
  | "hideOrderAmount"
  | "hideProduct"
> & { logoUrl?: string | null };

/**
 * Default label settings used when user has no saved settings.
 */
const DEFAULTS: LabelDefaults = {
  showLogo: false,
  hideCustomerMobile: false,
  hideCustomerOrderBar: false,
  hideGstNumber: false,
  hidePickupAddress: false,
  hideRtoAddress: false,
  hideRtoName: false,
  hidePickupMobile: false,
  hideRtoMobile: false,
  hidePickupName: false,
  hideHsn: false,
  hideSku: false,
  hideQty: false,
  hideTotalAmount: false,
  hideOrderAmount: false,
  hideProduct: false,
};

/**
 * Try to fetch the logo image buffer from storage.
 * Returns null if logo is not available.
 */
export async function fetchLogoBuffer(logoUrl: string | undefined | null): Promise<Buffer | null> {
  // If user uploaded a custom logo, fetch from S3
  if (logoUrl) {
    try {
      // logoUrl is like "/api/label-settings/logo/{userId}/label-logo.png?v=…"
      // The actual S3 key is "logos/{userId}/label-logo.{ext}" — the cache-
      // busting query stamp is part of the URL only and must not reach the key,
      // or every download 404s and the label silently falls back to the
      // platform logo.
      const match = logoUrl.split("?")[0].match(/\/logo\/(.+)/);
      if (!match) {
        logger.warn(`[LabelGen] Could not parse logoUrl: ${logoUrl}`);
      } else {
        const key = `logos/${match[1]}`;
        const { buffer } = await downloadDocument(key);
        logger.info(`[LabelGen] Custom logo fetched (${buffer.length} bytes)`);
        return buffer;
      }
    } catch (err) {
      logger.warn(`[LabelGen] Could not fetch custom logo, falling back to default`, err);
    }
  }

  // Fall back to default platform logo
  try {
    const buffer = fs.readFileSync(DEFAULT_LOGO_PATH);
    logger.info(`[LabelGen] Using default platform logo (${buffer.length} bytes)`);
    return buffer;
  } catch {
    logger.warn("[LabelGen] Default logo file not found at " + DEFAULT_LOGO_PATH);
    return null;
  }
}

/**
 * Everything the renderer needs, already resolved.
 * Kept separate from DB access so the layout can be unit/visually tested.
 */
export interface LabelRenderData {
  settings: LabelDefaults;
  orderId: string;
  awb: string;
  serviceProvider: string;
  orderDate: string;
  paymentMode: string;
  orderAmount: number;
  /** Amount the carrier should collect for COD (the outstanding balance). */
  codAmount?: number;
  weightGrams: number;
  dimensions: OrderDimensions;
  deliveryAddress: OrderAddress;
  products: OrderProduct[];
  pickupAddr: {
    contactName?: string | null;
    phone?: string | null;
    addressLine1?: string | null;
    addressLine2?: string | null;
    city?: string | null;
    state?: string | null;
    pincode?: string | null;
    gstNumber?: string | null;
  } | null;
  rto: OrderAddress | null;
  // Pre-rendered assets
  awbBarcodePng: Buffer | null;
  orderBarcodePng: Buffer | null;
  logoBuffer: Buffer | null;
  courierIconBuffer?: Buffer | null;
}

const INK = "#0f172a"; // near-black, slightly warm
const MUTED = "#64748b";
const HAIR = "#cbd5e1";
const FAINT = "#e2e8f0";
export const labelMoney = (value: number) => value.toFixed(Number.isInteger(value) ? 0 : 2);

/**
 * Pure renderer — draws a 4×6 inch (288×432pt) thermal shipping label.
 *
 * Design goals (per client brief): clean, professional, "big courier" look,
 * with an AWB barcode large enough to scan from a distance — it spans the
 * full label width with a tall bar height and a large monospace AWB number.
 */
export function renderLabelPdf(data: LabelRenderData): Promise<Buffer> {
  const {
    settings: s,
    orderId,
    awb,
    serviceProvider,
    orderDate,
    paymentMode,
    orderAmount,
    codAmount,
    weightGrams,
    dimensions,
    deliveryAddress: da,
    products,
    pickupAddr,
    rto,
    awbBarcodePng,
    orderBarcodePng,
    logoBuffer,
    courierIconBuffer,
  } = data;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: [288, 432],
      margins: { top: 12, bottom: 12, left: 12, right: 12 },
    });

    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const W = 288;
    const H = 432;
    const L = 12;
    const R = W - 12;
    const CW = R - L;
    const MID = L + CW / 2;
    /** Last y a block may occupy; past this PDFKit would start a second page. */
    const BOTTOM = H - 12;
    let y = 12;

    const FOOTER_TEXT = "This is a computer-generated document and does not require a signature.";

    // ── Helpers ─────────────────────────────────────────────
    const divider = (gapBefore = 6, gapAfter = 6) => {
      y += gapBefore;
      doc.strokeColor(HAIR).lineWidth(0.8).moveTo(L, y).lineTo(R, y).stroke();
      doc.strokeColor(INK);
      y += gapAfter;
    };
    const thinDivider = (gapBefore = 4, gapAfter = 4) => {
      y += gapBefore;
      doc.strokeColor(FAINT).lineWidth(0.4).moveTo(L, y).lineTo(R, y).stroke();
      doc.strokeColor(INK);
      y += gapAfter;
    };

    // ── Header: logo (left) + payment badge (right) ─────────
    const headerTop = y;
    const hasLogo = logoBuffer !== null;
    if (hasLogo) {
      try {
        doc.image(logoBuffer as Buffer, L, headerTop, { fit: [96, 30] });
      } catch (err) {
        logger.warn(`[LabelGen] Logo embed failed: ${err}`);
      }
    }

    const mode = (paymentMode || "").toUpperCase();
    const isCod = mode.includes("COD");
    const collectionAmount = isCod && Number.isFinite(codAmount) ? Number(codAmount) : orderAmount;
    const badgeText = isCod ? `COD  Rs.${labelMoney(collectionAmount)}` : mode || "PREPAID";
    doc.fontSize(11).font("Helvetica-Bold");
    const badgeW = Math.max(64, doc.widthOfString(badgeText) + 20);
    const badgeH = 20;
    const badgeX = R - badgeW;
    if (isCod) {
      doc.roundedRect(badgeX, headerTop, badgeW, badgeH, 4).fill(INK);
      doc.fillColor("#ffffff").text(badgeText, badgeX, headerTop + 5.5, { width: badgeW, align: "center" });
    } else {
      doc.lineWidth(1.2).roundedRect(badgeX, headerTop, badgeW, badgeH, 4).stroke(INK);
      doc.fillColor(INK).text(badgeText, badgeX, headerTop + 5.5, { width: badgeW, align: "center" });
    }
    doc.fillColor(INK);

    y = headerTop + Math.max(hasLogo ? 30 : 0, badgeH);

    // Courier / service line
    const courier = (serviceProvider || "").toUpperCase();
    if (courier) {
      y += 3;
      const iconTop = y;
      doc.fontSize(8.5).font("Helvetica-Bold").fillColor(MUTED);
      if (courierIconBuffer) {
        try { doc.image(courierIconBuffer, L, y, { fit: [14, 14] }); } catch { /* invalid image: keep courier name */ }
      }
      // Two lines max: some courier service names ("… 500 G SURFACE PREMIUM
      // EXPRESS") wrap, and a fixed advance printed them through the divider.
      y = drawStack(doc, [courier], L + (courierIconBuffer ? 19 : 0), y,
        { width: CW - (courierIconBuffer ? 19 : 0), maxBottom: y + doc.currentLineHeight() * 2 });
      if (courierIconBuffer) y = Math.max(y, iconTop + 14);
    }
    divider(4, 7);

    // ── Ship To (left) + Destination pincode box (right) ────
    const shipToY = y;
    const pinBoxW = 78;
    const pinBoxH = 38;
    const pinBoxX = R - pinBoxW;
    doc.lineWidth(1).strokeColor(INK).rect(pinBoxX, shipToY, pinBoxW, pinBoxH).stroke();
    doc.fontSize(6).font("Helvetica-Bold").fillColor(MUTED)
      .text("DESTINATION", pinBoxX, shipToY + 4, { width: pinBoxW, align: "center" });
    doc.fontSize(17).font("Helvetica-Bold").fillColor(INK)
      .text(da.pincode || "—", pinBoxX, shipToY + 13, { width: pinBoxW, align: "center" });

    // Every line advances by the height PDFKit actually drew: a long consignee
    // name or street wraps to two or three lines and must push the rest of the
    // block down, not get written over. The whole block is also capped, so a
    // pasted-in essay of a landmark can't shove the barcode off the label —
    // the street lines absorb the clamp, never the city/pincode/phone, which is
    // what the courier actually routes on.
    const toW = CW - pinBoxW - 12;
    const SHIP_TO_MAX = 116;
    const shipToBottom = shipToY + SHIP_TO_MAX;
    doc.fontSize(7.5).font("Helvetica-Bold").fillColor(MUTED).text("SHIP TO", L, shipToY, { width: toW });
    let ty = shipToY + 11;

    doc.fontSize(10).font("Helvetica-Bold").fillColor(INK);
    ty = drawStack(doc, [da.contactName || ""], L, ty, {
      width: toW,
      maxBottom: Math.min(shipToBottom, ty + doc.currentLineHeight() * 2),
      gap: 2,
    });

    doc.fontSize(8).font("Helvetica").fillColor(INK);
    const tailLines = [
      cityStateLine(da),
      !s.hideCustomerMobile && da.phone ? `Mobile: ${da.phone}` : "",
    ].filter(Boolean);
    const tailH = measureBlock(doc, tailLines, toW);
    ty = drawStack(doc, [da.addressLine1 || "", da.addressLine2 || ""], L, ty, {
      width: toW,
      maxBottom: shipToBottom - tailH,
    });
    ty = drawStack(doc, tailLines, L, ty, { width: toW, maxBottom: shipToBottom });

    y = Math.max(ty, shipToY + pinBoxH);
    divider(5, 8);

    // ── AWB barcode — the hero element, full width & tall ───
    const awbY = y;
    const BC_H = 50;
    if (awbBarcodePng) {
      try {
        doc.image(awbBarcodePng, L, awbY, { fit: [CW, BC_H], align: "center" });
        y = awbY + BC_H + 1;
      } catch {
        y = awbY;
      }
    }
    // The human-readable AWB must stay on one line — it is what a hub agent
    // keys in when the barcode won't scan. Shrink to fit rather than wrap.
    doc.font("Courier-Bold").fillColor(INK);
    let awbSize = 15;
    while (awbSize > 7 && doc.fontSize(awbSize).widthOfString(awb || "", { characterSpacing: 1.5 }) > CW) {
      awbSize -= 0.5;
    }
    doc.fontSize(awbSize).text(awb || "", L, y, {
      width: CW,
      align: "center",
      characterSpacing: 1.5,
      lineBreak: false,
    });
    y += 19;
    divider(3, 7);

    // ── Order info grid (left) + customer order barcode (right) ──
    const infoY = y;
    const infoW = MID - L - 4;
    // Fixed 10pt rows — every value is clamped to one line (a long order number
    // is ellipsised) so the grid keeps the height the budget below assumes.
    const infoRow = (text: string, ry: number) =>
      doc.text(text, L, ry, { width: infoW, lineBreak: false, ellipsis: true });
    doc.fontSize(7.5).font("Helvetica-Bold").fillColor(INK);
    infoRow(`Order Date: ${orderDate}`, infoY);
    infoRow(`Invoice No: ${orderId}`, infoY + 10);
    doc.font("Helvetica").fillColor(INK);
    infoRow(`Weight: ${(weightGrams / 1000).toFixed(2)} kg`, infoY + 20);
    infoRow(
      `Dimensions: ${dimensions.length ?? 0}x${dimensions.breadth ?? 0}x${dimensions.height ?? 0} cm`,
      infoY + 30,
    );
    let infoBottom = infoY + 40;
    if (!s.hideGstNumber && pickupAddr?.gstNumber) {
      infoRow(`GSTIN: ${pickupAddr.gstNumber}`, infoBottom);
      infoBottom += 10;
    }

    if (!s.hideCustomerOrderBar && orderBarcodePng) {
      const obX = MID + 8;
      const obW = R - obX;
      try {
        doc.image(orderBarcodePng, obX, infoY, { fit: [obW, 26], align: "center" });
        doc.fontSize(7).font("Courier-Bold").fillColor(INK)
          .text(orderId, obX, infoY + 28, { width: obW, align: "center", lineBreak: false, ellipsis: true });
      } catch {
        doc.fontSize(6).font("Helvetica").fillColor(MUTED)
          .text(orderId, obX, infoY + 10, { width: obW, align: "center", lineBreak: false, ellipsis: true });
      }
    }

    y = Math.max(infoBottom, infoY + 42);

    // ── Space budget for the blocks drawn further down ───────
    // The pickup/return columns and the footer come after the products table but
    // their heights are known now, so the table can stop early instead of
    // pushing the label onto a second page. Everything above grows with the
    // consignee address, which is why this is measured rather than assumed.
    const showPickup = !s.hidePickupAddress && !!pickupAddr;
    const showRto = !s.hideRtoAddress && !!rto;
    const colW = CW / 2 - 6;

    type CompactAddress = {
      contactName?: string | null;
      addressLine1?: string | null;
      addressLine2?: string | null;
      city?: string | null;
      state?: string | null;
      pincode?: string | null;
      phone?: string | null;
    };
    const addrLines = (a: CompactAddress, showName: boolean, showMobile: boolean): string[] =>
      [
        showName ? a.contactName : null,
        a.addressLine1,
        a.addressLine2,
        cityStateLine(a),
        showMobile && a.phone ? `Ph: ${a.phone}` : null,
      ].filter((line): line is string => !!line);

    const pickupLines =
      showPickup && pickupAddr ? addrLines(pickupAddr, !s.hidePickupName, !s.hidePickupMobile) : [];
    const rtoLines = showRto && rto ? addrLines(rto, !s.hideRtoName, !s.hideRtoMobile) : [];

    doc.font("Helvetica").fontSize(5.5);
    const footerH = 8 + measureBlock(doc, [FOOTER_TEXT], CW);
    doc.font("Helvetica-Bold").fontSize(7.5);
    const amountRowH = s.hideOrderAmount ? 0 : 6 + doc.currentLineHeight() + 4;
    doc.font("Helvetica").fontSize(7);
    /** Divider + header row + one item — below this the table isn't worth drawing. */
    const productsMinH = s.hideProduct ? 0 : 10 + 13 + doc.currentLineHeight() + 1.5;

    /**
     * Ceiling for either address column. It is a *share of what is left*, not a
     * constant: when the consignee address above ran long there is less room
     * down here, and the warehouse block has to give way — it is the one piece
     * of the label nobody routes on. Sized before anything below is drawn so
     * the table knows exactly where it must stop.
     */
    const ADDR_COL_MAX = 66;
    doc.font("Helvetica").fontSize(6.5);
    const addrRoom = BOTTOM - y - productsMinH - amountRowH - footerH - (10 + 9);
    const addrColH =
      showPickup || showRto
        ? Math.max(
            0,
            Math.min(
              ADDR_COL_MAX,
              addrRoom,
              Math.max(measureBlock(doc, pickupLines, colW), measureBlock(doc, rtoLines, colW)),
            ),
          )
        : 0;
    const addrBlockH = addrColH > 0 ? 10 + 9 + addrColH : 0;
    /** Nothing may be drawn below this — past it PDFKit opens a second page. */
    const hardLimit = BOTTOM - addrBlockH;
    const productsLimit = hardLimit - footerH - amountRowH;

    // ── Products table ──────────────────────────────────────
    if (!s.hideProduct && y + productsMinH <= hardLimit) {
      divider(4, 6);
      doc.fontSize(7).font("Helvetica-Bold").fillColor(INK);
      doc.rect(L, y - 2, CW, 12).fill(FAINT);
      doc.fillColor(INK);

      // Column widths sum to just under the content width, so an ellipsised
      // value in one cell still leaves a visible gutter before the next.
      const COL = { item: 104, sku: 46, hsn: 34, qty: 26, total: 42 };
      let hx = L + 3;
      doc.text("ITEM", hx, y + 1, { width: COL.item, lineBreak: false }); hx += COL.item;
      if (!s.hideSku) { doc.text("SKU", hx, y + 1, { width: COL.sku, lineBreak: false }); hx += COL.sku; }
      if (!s.hideHsn) { doc.text("HSN", hx, y + 1, { width: COL.hsn, lineBreak: false }); hx += COL.hsn; }
      if (!s.hideQty) { doc.text("QTY", hx, y + 1, { width: COL.qty, align: "right", lineBreak: false }); hx += COL.qty; }
      if (!s.hideTotalAmount) { doc.text("TOTAL", hx, y + 1, { width: COL.total, align: "right", lineBreak: false }); }
      y += 13;

      doc.font("Helvetica").fontSize(7).fillColor(INK);
      // Product names stay on the main row. Variant details get their own
      // short row underneath so a long catalogue name cannot hide the size.
      const lineH = doc.currentLineHeight();
      for (let i = 0; i < products.length; i++) {
        if (y + lineH > productsLimit) {
          if (y + lineH <= hardLimit) {
            doc.font("Helvetica-Oblique").fillColor(MUTED);
            y = drawBlock(doc, `+ ${products.length - i} more item(s)`, L + 3, y, { width: CW - 6, gap: 1.5 });
            doc.font("Helvetica").fillColor(INK);
          }
          break;
        }
        const p = products[i];
        const unitPrice = Number(p.unitPrice ?? 0);
        const quantity = Number(p.quantity ?? 0);
        let px = L + 3;
        const cell = (text: string, w: number, gutter: number, align?: "right") => {
          rowBottom = Math.max(
            rowBottom,
            drawBlock(doc, text, px, y, { width: w - gutter, height: lineH, ellipsis: true, align }),
          );
          px += w;
        };
        let rowBottom = y;
        cell(p.name || "-", COL.item, 4);
        // The SKU cell prints the seller's real stock code. It used to print
        // "SKU-<hsn>", a synthetic string no warehouse could pick against.
        if (!s.hideSku) cell(p.sku?.trim() || "-", COL.sku, 4);
        if (!s.hideHsn) cell(p.hsn || "-", COL.hsn, 4);
        if (!s.hideQty) cell(String(quantity), COL.qty, 0, "right");
        if (!s.hideTotalAmount) cell(`Rs.${labelMoney(unitPrice * quantity)}`, COL.total, 0, "right");
        y = rowBottom + 1.5;

        const variantDetails = [
          p.size ? `Size: ${p.size}` : "",
          p.color ? `Color: ${p.color}` : "",
        ].filter(Boolean);
        if (variantDetails.length && y + lineH <= productsLimit) {
          doc.font("Helvetica-Bold").fontSize(6.5).fillColor(MUTED);
          y = drawBlock(doc, variantDetails.join("  |  "), L + 3, y, {
            width: CW - 6,
            height: lineH,
            ellipsis: true,
            gap: 1.5,
          });
          doc.font("Helvetica").fontSize(7).fillColor(INK);
        }
      }

      if (!s.hideOrderAmount && y + amountRowH <= hardLimit) {
        thinDivider(2, 4);
        doc.font("Helvetica-Bold").fontSize(7.5).fillColor(INK);
        doc.text("ORDER AMOUNT", L + 3, y, { width: 150, lineBreak: false });
        // The collection badge is outstanding COD; this row is the original
        // seller order amount. Do not relabel outstanding COD as invoice value.
        y = drawBlock(doc, `Rs.${labelMoney(orderAmount)}`, L + 3, y, { width: CW - 6, align: "right", gap: 2 });
      }
    }

    // ── Pickup + Return addresses (compact, two columns) ────
    if (addrColH > 0) {
      divider(4, 6);
      const colY = y;

      const drawAddr = (title: string, x: number, lines: string[]) => {
        doc.fontSize(7).font("Helvetica-Bold").fillColor(MUTED).text(title, x, colY, { width: colW });
        doc.fontSize(6.5).font("Helvetica").fillColor(INK);
        // Same rule as SHIP TO: advance by what was drawn, so a wrapped street
        // line pushes the city/phone lines down instead of colliding with them.
        // Bounded by the same ceiling the space budget above reserved for it.
        return drawStack(doc, lines, x, colY + 9, { width: colW, maxBottom: colY + 9 + addrColH });
      };

      let leftBottom = colY;
      let rightBottom = colY;
      if (pickupLines.length) leftBottom = drawAddr("PICKUP ADDRESS", L, pickupLines);
      if (rtoLines.length) rightBottom = drawAddr("RETURN ADDRESS", MID + 6, rtoLines);
      y = Math.max(leftBottom, rightBottom);
    }

    // ── Footer (only if there's room) ───────────────────────
    if (y + footerH <= BOTTOM) {
      thinDivider(4, 4);
      doc.fontSize(5.5).font("Helvetica").fillColor(MUTED);
      doc.text(FOOTER_TEXT, L, y, { width: CW, align: "center" });
    }

    doc.end();
  });
}

/**
 * Generate a shipping label PDF for any order.
 * Fetches required data, then delegates layout to {@link renderLabelPdf}.
 */
export async function generateLabel(order: OrderRow): Promise<Buffer> {
  const [pickupAddr, settings, courier] = await Promise.all([
    order.pickupAddressId
      ? db.query.pickupAddresses.findFirst({ where: eq(pickupAddresses.id, order.pickupAddressId) })
      : Promise.resolve(undefined),
    db.query.labelSettings.findFirst({ where: eq(labelSettings.userId, order.userId) }),
    order.courierId
      ? db.query.couriers.findFirst({ where: eq(couriers.id, order.courierId) })
      : Promise.resolve(undefined),
  ]);

  // RTO address: prefer pickup's rtoAddress jsonb (unless pickup.isSameAsRto), then fall back to pickup itself.
  const rtoData: OrderAddress | null =
    pickupAddr && !pickupAddr.isSameAsRto && pickupAddr.rtoAddress
      ? (pickupAddr.rtoAddress as OrderAddress)
      : null;

  const s: LabelDefaults = { ...DEFAULTS, ...(settings ?? await labelDefaults()) };

  const deliveryAddress = (order.deliveryAddress as OrderAddress | null) ?? {};
  const products = (order.items as OrderProduct[] | null) ?? [];
  const dimensions = (order.dimensions as OrderDimensions | null) ?? {};
  const metadata = (order.metadata as Record<string, unknown> | null) ?? {};
  const orderDate =
    typeof metadata.orderDate === "string"
      ? (metadata.orderDate as string)
      : formatIstDate(order.createdAt);
  const orderAmount = Number(order.declaredValue ?? 0);
  const codAmount = Number(order.codAmount ?? orderAmount);
  const paymentMode = order.paymentMode ?? "";
  const weightGrams = Number(order.weight ?? 0);

  // Pre-generate barcode images and fetch logo in parallel.
  // Bars only (includetext: false); the human-readable number is drawn in PDFKit.
  const [orderBarcodePng, awbBarcodePng, logoBuffer, courierIconBuffer] = await Promise.all([
    !s.hideCustomerOrderBar && order.orderId
      ? generateBarcodePng(order.orderId, { height: 7, scale: 3, includetext: false }).catch((err) => {
          logger.warn(`[LabelGen] Order barcode failed: ${err}`);
          return null;
        })
      : null,
    order.awb
      ? generateBarcodePng(order.awb, { height: 16, scale: 4, includetext: false }).catch((err) => {
          logger.warn(`[LabelGen] AWB barcode failed: ${err}`);
          return null;
        })
      : null,
    s.showLogo ? fetchLogoBuffer(s.logoUrl) : null,
    courierPdfIcon(courier),
  ]);

  const rto: OrderAddress | null =
    rtoData ??
    (pickupAddr
      ? {
          contactName: pickupAddr.contactName ?? undefined,
          phone: pickupAddr.phone ?? undefined,
          addressLine1: pickupAddr.addressLine1 ?? undefined,
          addressLine2: pickupAddr.addressLine2 ?? undefined,
          city: pickupAddr.city ?? undefined,
          state: pickupAddr.state ?? undefined,
          pincode: pickupAddr.pincode ?? undefined,
        }
      : null);

  return renderLabelPdf({
    settings: s,
    orderId: order.orderId,
    awb: order.awb ?? "",
    // Seller-facing courier name (couriers.name) — never the aggregator /
    // service-provider slug. Falls back to the slug only when the order has no
    // courier row (e.g. manual orders).
    serviceProvider: courier ? courierDisplayName(courier) : order.serviceProvider || "",
    orderDate,
    paymentMode,
    orderAmount,
    codAmount,
    weightGrams,
    dimensions,
    deliveryAddress,
    products,
    pickupAddr: pickupAddr ?? null,
    rto,
    awbBarcodePng,
    orderBarcodePng,
    logoBuffer,
    courierIconBuffer,
  });
}

// Keep backward-compat alias
export { generateLabel as generateManualLabel };
