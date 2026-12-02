import type PDFDocument from "pdfkit";

type Doc = InstanceType<typeof PDFDocument>;
type TextOptions = PDFKit.Mixins.TextOptions & { width: number };

/**
 * Draw `text` at (x, y) and return the y the NEXT line should start at.
 *
 * PDFKit wraps text to `width` by itself but never tells the caller how tall the
 * result was, so a layout that advances by a hardcoded line height silently
 * draws the following line on top of a wrapped one — that is the "address lines
 * printed over each other" bug on labels and invoices. Measuring what was
 * actually drawn (`doc.y`, which PDFKit leaves at the bottom of the block, and
 * which respects `height`/`ellipsis` clamps) keeps a stack of lines honest no
 * matter how long any one of them is.
 *
 * @param gap extra leading to leave after the block.
 */
export function drawBlock(
  doc: Doc,
  text: string,
  x: number,
  y: number,
  opts: TextOptions & { gap?: number },
): number {
  const { gap = 0, ...textOptions } = opts;
  doc.text(text ?? "", x, y, textOptions);
  return doc.y + gap;
}

/**
 * Height a stack of lines will occupy at the current font/size — used to
 * reserve room for a block that is drawn later (e.g. the footer of a fixed-size
 * label), so earlier content can stop instead of spilling onto a second page.
 */
export function measureBlock(doc: Doc, lines: string[], width: number, gap = 0): number {
  return lines.reduce((h, line) => h + doc.heightOfString(line, { width }) + gap, 0);
}

/**
 * Draw a stack of lines top-down, each advancing by the height it actually
 * occupied, and never let the stack grow past `maxBottom`.
 *
 * Wrapping alone is not enough on a fixed-size label: a consignee who pasted a
 * 400-character landmark into address line 1 would still push the barcode and
 * the pickup block off the sheet (or onto a phantom second page). The last line
 * that fits is clamped with an ellipsis instead, so the label always renders and
 * always renders on one page, whatever the data looks like.
 *
 * Returns the y the next block should start at.
 */
export function drawStack(
  doc: Doc,
  lines: string[],
  x: number,
  y: number,
  opts: { width: number; maxBottom?: number; gap?: number; align?: TextOptions["align"] },
): number {
  const { width, maxBottom = Infinity, gap = 0, align } = opts;
  const lineH = doc.currentLineHeight();
  let cursor = y;
  for (const line of lines) {
    if (!line) continue;
    const room = maxBottom - cursor;
    if (room < lineH) break; // not even one line fits — drop the rest
    const h = doc.heightOfString(line, { width });
    if (h > room) {
      // Clamp: print as many wrapped rows as fit and ellipsise the last one.
      doc.text(line, x, cursor, { width, height: room, ellipsis: true, align });
      return maxBottom;
    }
    doc.text(line, x, cursor, { width, align });
    cursor = doc.y + gap;
  }
  return cursor;
}

/**
 * Join the parts of an address line, dropping the ones the order doesn't have.
 * A draft or a manual order can be missing any single field, and blind
 * templating leaves ", - " artefacts on the printed label.
 */
export function joinParts(parts: Array<string | null | undefined>, separator = ", "): string {
  return parts.map((p) => p?.trim()).filter(Boolean).join(separator);
}

/** "City, State - Pincode", skipping whatever is missing. */
export function cityStateLine(a: {
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
}): string {
  const cityState = joinParts([a.city, a.state]);
  return joinParts([cityState, a.pincode], " - ");
}
