import assert from "node:assert/strict";
import test from "node:test";
import { formatIstDate, formatIstDateTime, istFileDate } from "../utils/istDate.js";
import { repairBillingCsvMidnightDates } from "../utils/repairCsvMidnight.js";

test("IST CSV dates preserve the correct calendar day around midnight", () => {
  for (const [input, expected] of [
    ["2026-11-16T18:29:59Z", "2026-11-16 23:59:59"],
    ["2026-11-16T18:30:00Z", "2026-11-17 00:00:00"],
    ["2026-11-16T19:19:37Z", "2026-11-17 00:49:37"],
    ["2026-11-16T19:06:24Z", "2026-11-17 00:36:24"],
    ["2026-11-16T18:57:43Z", "2026-11-17 00:27:43"],
    ["2026-11-16T19:29:59Z", "2026-11-17 00:59:59"],
    ["2026-11-16T19:30:00Z", "2026-11-17 01:00:00"],
    ["2026-11-17T04:28:00Z", "2026-11-17 09:58:00"],
    ["2026-12-31T18:30:00Z", "2027-01-01 00:00:00"],
    ["2028-02-28T18:30:00Z", "2028-02-29 00:00:00"],
  ]) assert.equal(formatIstDateTime(input), expected);
});

test("all 1440 minutes of an IST day use hours 00 through 23 without rollover", () => {
  const midnight = Date.parse("2026-11-16T18:30:00Z");
  for (let minute = 0; minute < 1440; minute++) {
    const expected = `2026-11-17 ${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}:00`;
    assert.equal(formatIstDateTime(midnight + minute * 60_000), expected);
  }
});

test("date inputs, blanks and date-only helpers retain their contracts", () => {
  const date = new Date("2026-11-17T00:49:37+05:30");
  assert.equal(formatIstDateTime(date), "2026-11-17 00:49:37");
  assert.equal(formatIstDateTime(date.getTime()), "2026-11-17 00:49:37");
  assert.equal(formatIstDate(date), "2026-11-17");
  assert.equal(istFileDate(date), "2026-11-17");
  for (const value of [null, undefined, "not-a-date", new Date(NaN)]) {
    assert.equal(formatIstDateTime(value), "");
    assert.equal(formatIstDate(value), "");
  }
});

const header = "Order ID,Order Type,AWB,Freight Charges,COD Charges,Other Charges,Order Date";
test("historical billing CSV repair changes only midnight hour, preserving money and line endings", () => {
  const original = `\uFEFF${header}\r\n#1,b2c,AWB1,99.00,10.00,0.00,2026-11-17 24:49:37\r\n#2,b2c,AWB2,148.00,0.00,0.00,2026-11-17 09:58:00\r\n`;
  const result = repairBillingCsvMidnightDates(original);
  assert.equal(result.repairedRows, 1);
  assert.equal(result.content, original.replace("24:49:37", "00:49:37"));
  assert.deepEqual(repairBillingCsvMidnightDates(result.content), { content: result.content, repairedRows: 0 });
  assert.deepEqual(repairBillingCsvMidnightDates(header), { content: header, repairedRows: 0 });
  assert.throws(() => repairBillingCsvMidnightDates("Unknown,Header"), /header/);
  assert.throws(() => repairBillingCsvMidnightDates(`${header}\n#1,b2c,A,99,0,0,2026-02-31 24:00:00`), /Invalid date/);
});
