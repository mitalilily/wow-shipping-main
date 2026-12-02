import test from "node:test";
import assert from "node:assert/strict";
import { orderLabelDownloaded } from "../utils/orderWorkflow.js";
import { parseLabelTransfer as parseTransfer, labelHistoryPatch } from "../utils/labelDownloadHistory.js";
import { orderStatusFilter, ORDER_FILTER_STATUSES } from "../utils/orderStatusFilters.js";
import { PgDialect } from "drizzle-orm/pg-core";
const parseLabelTransfer = (line: string) => parseTransfer(line, "https://example.test");
const id = "00000000-0000-4000-8000-000000000001";
const log = `127.0.0.1 - - [27/Nov/2026:12:30:00 +0530] "GET /api/orders/${id}/label?force=1 HTTP/2.0" 200 2048 "https://example.test/orders/b2c" "QA"`;

test("historical logs require the explicitly configured installation origin", () => {
  assert.equal(parseTransfer(log, ""), null);
  assert.equal(parseTransfer(log, "https://different.example.test"), null);
  assert.equal(parseTransfer(log, "http://example.test"), null);
  assert.equal(parseTransfer(log, "https://example.test")?.id, id);
});

test("status/date predicates are parameterized, use booking/event dates and never order updatedAt", () => {
  const dialect=new PgDialect();
  for(const status of ORDER_FILTER_STATUSES) {
    const query=dialect.sqlToQuery(orderStatusFilter(status,'2026-11-28','2026-11-28'));
    assert.doesNotMatch(query.sql,/"orders"\."updated_at"/);assert.ok(query.params.length);
  }
  assert.match(dialect.sqlToQuery(orderStatusFilter('booked','2026-11-28','2026-11-28')).sql,/awb_assigned_at/);
  assert.match(dialect.sqlToQuery(orderStatusFilter('delivered','2026-11-28','2026-11-28')).sql,/event_timestamp/);
  assert.doesNotMatch(dialect.sqlToQuery(orderStatusFilter('booked')).sql,/event_timestamp/);
});
test("generation, URL, AWB and empty/invalid markers do not mean downloaded", () => {
  for (const metadata of [{}, { labelGenerated: true }, { labelGeneratedAt: "2026-11-28T00:00:00Z" }, { labelDownloadedAt: "" }, { labelDownloadedAt: "bad" }]) assert.equal(orderLabelDownloaded({ metadata }), false);
  assert.equal(orderLabelDownloaded({ metadata: { labelDownloadedAt: "2026-11-27T07:00:00Z" } }), true);
});
test("historical backfill accepts only attributable successful single PDF transfers", () => {
  const parsed = parseLabelTransfer(log)!; assert.equal(parsed.id, id); assert.equal(parsed.at, "2026-11-27T07:00:00.000Z");
  for (const line of [log.replace(" 200 ", " 499 "), log.replace(" 200 ", " 500 "), log.replace("GET ", "HEAD "), log.replace("200 2048", "200 0"), log.replace("https://example.test/orders", "https://evil.test/orders"), log.replace("27/Nov", "31/Nov")]) assert.equal(parseLabelTransfer(line), null);
  const bulk = parseLabelTransfer(log.replace(`GET /api/orders/${id}/label?force=1`, "POST /api/orders/labels"))!;
  assert.equal(bulk.bulk, true); assert.equal(bulk.id, undefined);
});
test("download backfill is idempotent, preserves earliest/latest evidence and never converts generation", () => {
  const evidence = { firstAt: "2026-11-27T07:00:00.000Z", lastAt: "2026-11-28T07:00:00.000Z", kind: "historical_http_200", evidenceId: "QA" };
  const original = { labelGenerated: true, financialSnapshot: { total: 899, paid: 49 } };
  const patch = labelHistoryPatch(original, evidence)!; const updated = { ...original, ...patch };
  assert.equal(orderLabelDownloaded({ metadata: updated }), true); assert.equal(labelHistoryPatch(updated, evidence), null);
  assert.deepEqual(updated.financialSnapshot, original.financialSnapshot);
  assert.deepEqual(labelHistoryPatch({ ...updated, labelDownloadedAt: "2026-11-26T07:00:00Z" }, evidence), null);
});
