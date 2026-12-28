import assert from "node:assert/strict";
import test from "node:test";
import { inflateSync } from "node:zlib";
import { PDFArray, PDFDocument, PDFRawStream } from "pdf-lib";
import { m5cWhiteLabel } from "../services/m5cWhiteLabel.js";

test("M5C label keeps the carrier's AWB and service while removing provider text", async () => {
  const source = await PDFDocument.create();
  const page = source.addPage([288, 432]);
  page.drawText("M5C LOGISTICS", { x: 20, y: 400 });
  page.drawText("EX DEL UPS NON-DOX", { x: 20, y: 290 });
  page.drawText("45010658", { x: 90, y: 80 });
  page.drawText("www.m5clogs.com", { x: 20, y: 27 });
  const original = Buffer.from(await source.save());
  const output = await m5cWhiteLabel(original);
  const result = await PDFDocument.load(output);
  assert.equal(result.getPageCount(), 1);
  const contents = result.getPages()[0].node.Contents();
  const entries = contents instanceof PDFArray
    ? Array.from({ length: contents.size() }, (_, i) => contents.get(i))
    : [contents];
  const content = entries.map(entry => {
    const stream = result.context.lookup(entry);
    assert.ok(stream instanceof PDFRawStream);
    return inflateSync(stream.getContents()).toString("latin1");
  }).join("\n");
  const printed = [...content.matchAll(/<([0-9A-F]+)>\s*Tj/g)]
    .map(match => Buffer.from(match[1], "hex").toString("latin1")).join("\n");
  assert.doesNotMatch(printed, /m5c/i);
  assert.match(printed, /WOW SHIPPINGS/);
  assert.match(printed, /45010658/);
  assert.match(printed, /EX DEL UPS NON-DOX/);
  assert.notDeepEqual(output, original);
});
