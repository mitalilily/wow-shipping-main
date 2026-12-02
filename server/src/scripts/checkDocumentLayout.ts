/**
 * Layout regression check for the generated PDFs (label + tax invoice).
 *
 * A shipping label is drawn with absolute coordinates, so the only way a line
 * can be "broken" is by being drawn on top of another line or by pushing the
 * sheet onto a second page. Both are detectable without a human looking at the
 * PDF: this script wraps `doc.text` to record the bounding box of everything
 * that gets drawn, then asserts that no two boxes collide and that a label is
 * always exactly one page — across a matrix of deliberately hostile addresses
 * (empty, missing fields, 400-character streets, no spaces to wrap on, …).
 *
 *   npx tsx src/scripts/checkDocumentLayout.ts [--write <dir>]
 *
 * `--write` also dumps the rendered PDFs for eyeballing.
 */
import fs from "fs";
import path from "path";
import PDFDocument from "pdfkit";
import { renderLabelPdf, type LabelRenderData } from "../services/documents/labelGenerator.js";
import { renderInvoicePdf, type InvoiceRenderData } from "../services/documents/invoiceGenerator.js";
import { generateBarcodePng } from "../services/documents/barcode.js";
import { generateManifest } from "../services/documents/manifestGenerator.js";
import { generateBillingInvoicePdf } from "../services/documents/billingInvoiceGenerator.js";
import { cityStateLine } from "../services/documents/pdfText.js";

type Doc = InstanceType<typeof PDFDocument>;

interface Box {
  seq: number;
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  page: number;
}

/**
 * Vertical intrusion we tolerate before calling it a collision. Glyphs never
 * fill their full line box (ascender + descender leave slack), so a couple of
 * points of overlap between two adjacent single lines is invisible on paper.
 * A line printed *over* another intrudes by a whole line height, ~8-14pt.
 */
const TOLERANCE = 3;

interface Instrumented {
  boxes: Box[];
  pages: () => number;
}

/**
 * Patch PDFDocument so every text draw is recorded. Only absolute-positioned
 * draws (`text(str, x, y, opts)`) are tracked — those are the ones a hardcoded
 * line advance can put on top of each other.
 */
function instrument(): Instrumented {
  const boxes: Box[] = [];
  let seq = 0;
  let pages = 0;
  const proto = PDFDocument.prototype as unknown as {
    text: (t: string, x?: unknown, y?: unknown, o?: unknown) => unknown;
    addPage: (o?: unknown) => unknown;
  };
  const originalText = proto.text;
  const originalAddPage = proto.addPage;

  proto.addPage = function (this: Doc, opts?: unknown) {
    pages += 1;
    return originalAddPage.call(this, opts);
  };

  proto.text = function (this: Doc, str: string, x?: unknown, y?: unknown, opts?: unknown) {
    if (typeof x === "number" && typeof y === "number") {
      const o = (opts ?? {}) as {
        width?: number;
        height?: number;
        ellipsis?: boolean;
        lineBreak?: boolean;
        align?: string;
      };
      const colW = o.width ?? this.page.width - x - this.page.margins.right;
      let h: number;
      if (o.lineBreak === false) {
        h = this.currentLineHeight();
      } else {
        h = this.heightOfString(String(str ?? ""), { width: colW, ...(o.height ? { height: o.height } : {}) });
        if (o.height) h = Math.min(h, o.height);
      }
      // A right/centre-aligned single line only inks the part of the column its
      // glyphs occupy — treating the whole column as inked would flag every
      // label/value pair drawn on the same baseline as a collision.
      let bx = x;
      let bw = colW;
      const inkW = this.widthOfString(String(str ?? ""));
      if (inkW <= colW && (o.align === "right" || o.align === "center")) {
        bw = inkW;
        bx = o.align === "right" ? x + colW - inkW : x + (colW - inkW) / 2;
      } else if (inkW < colW) {
        bw = inkW;
      }
      boxes.push({ seq: seq++, text: String(str ?? ""), x: bx, y, w: bw, h, page: pages });
    }
    return originalText.call(this, str, x, y, opts);
  };

  return {
    boxes,
    pages: () => pages,
  };
}

function restore(originalText: unknown, originalAddPage: unknown) {
  const proto = PDFDocument.prototype as unknown as Record<string, unknown>;
  proto.text = originalText;
  proto.addPage = originalAddPage;
}

function findCollisions(boxes: Box[]): string[] {
  const problems: string[] = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      if (a.page !== b.page) continue;
      if (!a.text.trim() || !b.text.trim()) continue;
      const xOverlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const yOverlap = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (xOverlap > 2 && yOverlap > TOLERANCE) {
        problems.push(
          `overlap ${yOverlap.toFixed(1)}pt between ` +
            `"${a.text.slice(0, 34)}" @(${a.x.toFixed(0)},${a.y.toFixed(0)}) and ` +
            `"${b.text.slice(0, 34)}" @(${b.x.toFixed(0)},${b.y.toFixed(0)})`,
        );
      }
    }
  }
  return problems;
}

function outOfBounds(boxes: Box[], bottom: number, right: number): string[] {
  return boxes
    .filter((b) => b.text.trim() && (b.y + b.h > bottom + 1 || b.x + b.w > right + 1))
    .map((b) => `out of bounds: "${b.text.slice(0, 34)}" ends at y=${(b.y + b.h).toFixed(0)} x=${(b.x + b.w).toFixed(0)}`);
}

// ── Fixtures ────────────────────────────────────────────────

const LOREM =
  "Shivaji Nagar Behind the old municipal water tank opposite Al Kausar English Medium School Road Number Two Govandi East";

const ADDRESSES: Array<[string, LabelRenderData["deliveryAddress"]]> = [
  [
    "the reported order (Govandi, Mumbai)",
    {
      contactName: "Shaikh shamsheer Shamsher",
      addressLine1: "Shivaji Nagar,  Govandi area, Road No. 2, Near All kausar school",
      city: "Mumbai",
      state: "Maharashtra",
      pincode: "400049",
      phone: "7045393143",
    },
  ],
  ["bare minimum", { contactName: "A", city: "Delhi", state: "Delhi", pincode: "110001", phone: "9999999999" }],
  ["everything empty", {}],
  [
    "two long address lines",
    {
      contactName: "Dr. Venkataraman Subrahmanya Ayyar Krishnamoorthy",
      addressLine1: LOREM,
      addressLine2: "Flat 1204, B Wing, Sai Krupa Co-operative Housing Society Limited, Sector 21",
      city: "Navi Mumbai",
      state: "Maharashtra",
      pincode: "400705",
      phone: "9820098200",
    },
  ],
  [
    "400-char runaway street",
    {
      contactName: "Ramesh Kumar",
      addressLine1: LOREM.repeat(4),
      addressLine2: LOREM.repeat(2),
      city: "Thiruvananthapuram",
      state: "Kerala",
      pincode: "695001",
      phone: "9846098460",
    },
  ],
  [
    "unbroken 200-char token (nothing to wrap on)",
    {
      contactName: "X".repeat(80),
      addressLine1: "Y".repeat(200),
      city: "Z".repeat(60),
      state: "Karnataka",
      pincode: "560001",
      phone: "8880088800",
    },
  ],
  [
    "long city + state, no pincode, no phone",
    {
      contactName: "Sri Sri Ravishankar Vidya Mandir Trust (Admin Office)",
      addressLine1: "21st Km, Kanakapura Road, Udayapura",
      city: "Bengaluru Urban District South Taluk",
      state: "Karnataka",
    },
  ],
  [
    "newlines pasted into the address",
    {
      contactName: "Anita\nSharma",
      addressLine1: "House 12\nGali No 4\nBlock C\nMayur Vihar Phase 1",
      city: "New Delhi",
      state: "Delhi",
      pincode: "110091",
      phone: "9811098110",
    },
  ],
];

const PICKUPS: Array<[string, LabelRenderData["pickupAddr"]]> = [
  [
    "short",
    {
      contactName: "Harshita",
      addressLine1: "G-53, Silver Trade Center",
      addressLine2: "Mota Varachha",
      city: "Surat",
      state: "Gujarat",
      pincode: "394101",
      phone: "8866872302",
      gstNumber: "24AAACH7409R1ZZ",
    },
  ],
  [
    "long warehouse address",
    {
      contactName: "Warehouse Operations Team — Gate 4 Inbound Dock",
      addressLine1: LOREM,
      addressLine2: "Khasra No. 452/2, Village Rasoolpur Navada, Near Toll Plaza",
      city: "Gautam Buddha Nagar",
      state: "Uttar Pradesh",
      pincode: "201306",
      phone: "01204567890",
      gstNumber: "09AAACH7409R1Z2",
    },
  ],
  ["missing", null],
];

const PRODUCT_SETS: Array<[string, LabelRenderData["products"]]> = [
  ["one item", [{ name: "Multi Color Saree", unitPrice: 1199, quantity: 1, sku: "SAR-RED-01", hsn: "5407" }]],
  ["no items", []],
  [
    "12 items with long names",
    Array.from({ length: 12 }, (_, i) => ({
      name: `Premium Handloom Banarasi Silk Saree with Zari Border - Variant ${i + 1}`,
      unitPrice: 1499 + i,
      quantity: (i % 3) + 1,
      sku: `SKU-LONG-CODE-${i}`,
      hsn: "54071019",
    })),
  ],
];

const ALL_VISIBLE: LabelRenderData["settings"] = {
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

const SETTING_SETS: Array<[string, LabelRenderData["settings"]]> = [
  ["all fields shown", ALL_VISIBLE],
  [
    "everything hideable hidden",
    Object.fromEntries(
      Object.entries(ALL_VISIBLE).map(([k, v]) => [k, k.startsWith("hide") ? true : v]),
    ) as LabelRenderData["settings"],
  ],
  ["no products, no addresses", { ...ALL_VISIBLE, hideProduct: true, hidePickupAddress: true, hideRtoAddress: true }],
];

/** Header variants that also feed fixed-height rows. */
const HEADERS: Array<[string, { courier: string; awb: string; orderId: string; paymentMode: string; amount: number }]> = [
  [
    "normal",
    { courier: "Bluedart Brands 500 g Surface", awb: "77915722205", orderId: "TSG21537", paymentMode: "COD", amount: 1199 },
  ],
  [
    "very long courier + long ids",
    {
      courier: "Delhivery Surface Express Economy 500g Prepaid Reverse Pickup Service",
      awb: "AWB-9988776655443322110099887766",
      orderId: "WOW-ORDER-2026-07-31-000000000123456789",
      paymentMode: "PREPAID",
      amount: 99999,
    },
  ],
  ["no courier, no awb", { courier: "", awb: "", orderId: "X", paymentMode: "", amount: 0 }],
];

async function main() {
  const writeIdx = process.argv.indexOf("--write");
  const outDir = writeIdx > -1 ? process.argv[writeIdx + 1] : null;
  if (outDir) fs.mkdirSync(outDir, { recursive: true });

  const awbBarcodePng = await generateBarcodePng("77915722205", { height: 16, scale: 4, includetext: false });
  const orderBarcodePng = await generateBarcodePng("TSG21537", { height: 7, scale: 3, includetext: false });

  let failures = 0;
  let cases = 0;

  const proto = PDFDocument.prototype as unknown as Record<string, unknown>;
  const originalText = proto.text;
  const originalAddPage = proto.addPage;

  for (const [addrName, deliveryAddress] of ADDRESSES) {
    for (const [pickupName, pickupAddr] of PICKUPS) {
      for (const [prodName, products] of PRODUCT_SETS) {
       for (const [setName, settings] of SETTING_SETS) {
        for (const [hdrName, hdr] of HEADERS) {
        const name = `label | ${addrName} | pickup: ${pickupName} | ${prodName} | ${setName} | ${hdrName}`;
        cases++;

        const data: LabelRenderData = {
          settings,
          orderId: hdr.orderId,
          awb: hdr.awb,
          serviceProvider: hdr.courier,
          orderDate: "2026-07-31",
          paymentMode: hdr.paymentMode,
          orderAmount: hdr.amount,
          weightGrams: 350,
          dimensions: { length: 20, breadth: 15, height: 4 },
          deliveryAddress,
          products,
          pickupAddr,
          rto: pickupAddr
            ? {
                contactName: pickupAddr.contactName ?? undefined,
                phone: pickupAddr.phone ?? undefined,
                addressLine1: pickupAddr.addressLine1 ?? undefined,
                addressLine2: pickupAddr.addressLine2 ?? undefined,
                city: pickupAddr.city ?? undefined,
                state: pickupAddr.state ?? undefined,
                pincode: pickupAddr.pincode ?? undefined,
              }
            : null,
          awbBarcodePng: hdr.awb ? awbBarcodePng : null,
          orderBarcodePng,
          logoBuffer: null,
        };

        const inst = instrument();
        const buf = await renderLabelPdf(data);
        restore(originalText, originalAddPage);

        const problems = [
          ...(inst.pages() > 1 ? [`label spilled onto ${inst.pages()} pages`] : []),
          ...findCollisions(inst.boxes),
          ...outOfBounds(inst.boxes, 432 - 12, 288 - 12),
        ];
        if (problems.length) {
          failures++;
          console.log(`\n✗ ${name}`);
          for (const p of problems.slice(0, 6)) console.log(`    ${p}`);
          if (problems.length > 6) console.log(`    … ${problems.length - 6} more`);
        }
        if (outDir) {
          const slug = name.replace(/[^a-z0-9]+/gi, "-").slice(0, 90);
          fs.writeFileSync(path.join(outDir, `${slug}.pdf`), buf);
        }
        }
       }
      }
    }
  }

  // ── Invoice: same address matrix, A4 ─────────────────────
  for (const [addrName, deliveryAddress] of ADDRESSES) {
    for (const [pickupName, pickupAddr] of PICKUPS) {
      for (const [prodName, products] of PRODUCT_SETS) {
        const name = `invoice | ${addrName} | pickup: ${pickupName} | ${prodName}`;
        cases++;
        const data: InvoiceRenderData = {
          orderId: "TSG21537",
          awb: "77915722205",
          courierName: "Blue Dart",
          orderDate: "2026-07-31",
          paymentMode: "COD",
          weightGrams: 350,
          chargeableWeight: 500,
          dimensions: { length: 20, breadth: 15, height: 4 },
          deliveryAddress,
          sellerName: "Harshita Textiles & Handloom Exports Private Limited",
          logoBuffer: null,
          pickupAddr,
          products: products.map((p) => ({ ...p, taxRate: 5 })),
          freightCharge: 78.5,
          codCharges: 35,
          awbBarcodePng,
        };

        const inst = instrument();
        const buf = await renderInvoicePdf(data);
        restore(originalText, originalAddPage);

        const problems = findCollisions(inst.boxes);
        if (problems.length) {
          failures++;
          console.log(`\n✗ ${name}`);
          for (const p of problems.slice(0, 6)) console.log(`    ${p}`);
          if (problems.length > 6) console.log(`    … ${problems.length - 6} more`);
        }
        if (outDir) {
          const slug = name.replace(/[^a-z0-9]+/gi, "-").slice(0, 90);
          fs.writeFileSync(path.join(outDir, `${slug}.pdf`), buf);
        }
      }
    }
  }

  // ── Manifest + billing invoice: long seller / address variants ───
  for (const [pickupName, pickupAddr] of PICKUPS) {
    for (const sellerName of ["Harshita", "Harshita Textiles & Handloom Exports Private Limited (Unit II)"]) {
      for (const shipments of [1, 3, 40]) {
        cases++;
        const addressLines = pickupAddr
          ? [pickupAddr.addressLine1 || "", pickupAddr.addressLine2 || "", cityStateLine(pickupAddr)].filter(Boolean)
          : [];
        const inst = instrument();
        const buf = await generateManifest({
          platformName: "WOW Shipping",
          logo: null,
          generatedAt: new Date("2026-08-13T10:30:00Z"),
          seller: { name: sellerName, addressLines, contact: pickupAddr?.phone ?? null },
          groups: [
            {
              manifestId: "MANIFEST-0293",
              courierName: "Blue Dart Express Limited",
              lines: Array.from({ length: shipments }, (_, i) => ({
                orderNo: `WOW-ORDER-2026-000${i}`,
                awb: `7791572220${i}`,
                contents: ["Premium Handloom Banarasi Silk Saree with Zari Border", "Matching Blouse Piece"],
                barcodePng: awbBarcodePng,
              })),
            },
          ],
        });
        restore(originalText, originalAddPage);
        const problems = findCollisions(inst.boxes);
        const name = `manifest | pickup: ${pickupName} | seller: ${sellerName.slice(0, 20)} | ${shipments} shipments`;
        if (problems.length) {
          failures++;
          console.log(`\n✗ ${name}`);
          for (const p of problems.slice(0, 6)) console.log(`    ${p}`);
        }
        if (outDir) {
          fs.writeFileSync(path.join(outDir, `${name.replace(/[^a-z0-9]+/gi, "-").slice(0, 90)}.pdf`), buf);
        }
      }
    }
  }

  for (const [addrName, addr] of [
    ["short", { address: "G-53, Silver Trade Center", city: "Surat", state: "Gujarat" }],
    ["long", { address: LOREM, city: "Gautam Buddha Nagar District", state: "Uttar Pradesh" }],
    ["empty", { address: null, city: null, state: null }],
  ] as const) {
    cases++;
    const inst = instrument();
    const buf = await generateBillingInvoicePdf({
      invoiceNumber: "WOW/2026-27/000123",
      periodStart: new Date("2026-07-01"),
      periodEnd: new Date("2026-07-31"),
      user: {
        businessName: "Harshita Textiles & Handloom Exports Private Limited",
        name: "Harshita",
        email: "accounts@harshitatextiles.example.com",
        ...addr,
      } as never,
      orders: Array.from({ length: 60 }, (_, i) => ({
        orderId: `WOW-ORDER-2026-07-31-00000${i}`,
        awb: `7791572220${i}`,
        orderType: "b2c",
        rateSnapshot: { freightCharge: 78.5, codCharges: 35 },
        metadata: {},
        createdAt: new Date("2026-07-15"),
      })) as never,
      taxableValue: 6810,
      cgst: 612.9,
      sgst: 612.9,
      igst: 0,
      gstRate: 18,
      netPayable: 8035.8,
      totalFreight: 4710,
      totalCodCharges: 2100,
    });
    restore(originalText, originalAddPage);
    const problems = findCollisions(inst.boxes);
    const name = `billing invoice | address: ${addrName}`;
    if (problems.length) {
      failures++;
      console.log(`\n✗ ${name}`);
      for (const p of problems.slice(0, 6)) console.log(`    ${p}`);
    }
    if (outDir) {
      fs.writeFileSync(path.join(outDir, `${name.replace(/[^a-z0-9]+/gi, "-")}.pdf`), buf);
    }
  }

  console.log(`\n${failures === 0 ? "✓" : "✗"} ${cases - failures}/${cases} layouts clean`);
  if (outDir) console.log(`  PDFs written to ${outDir}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
