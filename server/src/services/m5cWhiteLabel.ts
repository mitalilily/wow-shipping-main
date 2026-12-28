import { inflateSync } from "node:zlib";
import { PDFArray, PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { AppError } from "../utils/AppError.js";

const textOperation = /(\((?:\\.|[^\\)])*\)|<[0-9a-fA-F]*>)\s*Tj/g;
const printedText = (operation: string) => operation.startsWith("<")
  ? Buffer.from(operation.slice(1, operation.indexOf(">")), "hex").toString("latin1")
  : operation.slice(1, operation.lastIndexOf(")"));
const hasProviderName = (content: string) => [...content.matchAll(textOperation)]
  .some(match => /m5c/i.test(printedText(match[0])));

/** Remove M5C's printed heading/footer from its original courier PDF.
 * The carrier barcode, AWB, service, addresses and page layout stay untouched. */
export async function m5cWhiteLabel(source: Buffer): Promise<Buffer> {
  let pdf: PDFDocument;
  try { pdf = await PDFDocument.load(source); }
  catch { throw new AppError(502, "Courier label is not a readable PDF"); }
  for (const page of pdf.getPages()) {
    const contents = page.node.Contents();
    if (!contents) throw new AppError(502, "Courier label has no page content");
    const entries = contents instanceof PDFArray
      ? Array.from({ length: contents.size() }, (_, index) => ({ value: contents.get(index), index }))
      : [{ value: contents, index: -1 }];
    for (const entry of entries) {
      const stream = pdf.context.lookup(entry.value);
      if (!(stream instanceof PDFRawStream))
        throw new AppError(502, "Courier label format changed; contact support for a clean label");
      const filter = stream.dict.get(PDFName.of("Filter"));
      if (filter && (!(filter instanceof PDFName) || filter.asString() !== "/FlateDecode"))
        throw new AppError(502, "Courier label format changed; contact support for a clean label");
      const decoded = filter ? inflateSync(stream.getContents()) : Buffer.from(stream.getContents());
      const content = decoded.toString("latin1");
      if (!/m5c/i.test(content) && !hasProviderName(content)) continue;
      const cleaned = content.replace(textOperation, operation => {
        const visible = printedText(operation);
        if (!/m5c/i.test(visible)) return operation;
        const replacement = /m5c\s+logistics/i.test(visible) ? "WOW SHIPPINGS" : "";
        return operation.startsWith("<")
          ? `<${Buffer.from(replacement, "latin1").toString("hex").toUpperCase()}> Tj`
          : `(${replacement})Tj`;
      });
      if (/m5c/i.test(cleaned) || hasProviderName(cleaned))
        throw new AppError(502, "Courier label format changed; contact support for a clean label");
      const replacement = pdf.context.register(pdf.context.flateStream(Buffer.from(cleaned, "latin1")));
      if (contents instanceof PDFArray) contents.set(entry.index, replacement);
      else page.node.set(PDFName.of("Contents"), replacement);
    }
  }
  pdf.setTitle("Shipping label");
  return Buffer.from(await pdf.save());
}
