import test from "node:test";
import assert from "node:assert/strict";

import { parseCourierTimestamp } from "../utils/courierTime.js";

/**
 * The bug these guard: an offset-less courier stamp read against the server's
 * zone. On a UTC server, "2026-08-22 14:31:07" was stored as 14:31Z — 19:31
 * IST — and every scan showed 5h30m late, out of order against the events we
 * stamp ourselves. Assertions are written as absolute instants so they hold
 * whatever zone the test process runs in.
 */

/** 14:31:07 IST on 22 Aug 2026 == 09:01:07Z. */
const SCAN_UTC = Date.UTC(2026, 7, 22, 9, 1, 7);
const NOON_IST_UTC = Date.UTC(2026, 7, 22, 6, 30, 0); // 12:00 IST

function ms(v: unknown): number | null {
  const d = parseCourierTimestamp(v);
  return d ? d.getTime() : null;
}

test("offset-less ISO stamps are read as IST wall clock", () => {
  // Delhivery
  assert.equal(ms("2026-08-22T14:31:07.000"), SCAN_UTC);
  assert.equal(ms("2026-08-22T14:31:07"), SCAN_UTC);
  // Shiprocket — space separator, no seconds on some accounts
  assert.equal(ms("2026-08-22 14:31:07"), SCAN_UTC);
  assert.equal(ms("2026-08-22 12:00"), NOON_IST_UTC);
  // Date only → IST midnight, not UTC midnight
  assert.equal(ms("2026-08-22"), Date.UTC(2026, 7, 21, 18, 30, 0));
});

test("day-first stamps are read as IST wall clock", () => {
  assert.equal(ms("22-08-2026 14:31:07"), SCAN_UTC);
  assert.equal(ms("22/08/2026 14:31:07"), SCAN_UTC);
  assert.equal(ms("22.08.2026 14:31:07"), SCAN_UTC);
  // Only field 2 can be a month; a courier sending MM/DD is corrected.
  assert.equal(ms("08/22/2026 14:31:07"), SCAN_UTC);
});

test("space-separated day-first stamps do not read as month-first", () => {
  // Live Shiprocket webhook shape. `new Date("09 08 2026 17:57:25")` returns
  // 8 September — a month in the future — which pinned the row to the top of
  // every timeline. It is 9 August, IST.
  assert.equal(ms("09 08 2026 17:57:25"), Date.UTC(2026, 7, 9, 12, 27, 25));
  assert.equal(ms("22 08 2026 14:31:07"), SCAN_UTC);
});

test("stamps that carry a zone are instants and pass through untouched", () => {
  assert.equal(ms("2026-08-22T09:01:07Z"), SCAN_UTC);
  assert.equal(ms("2026-08-22T14:31:07+05:30"), SCAN_UTC);
  assert.equal(ms("2026-08-22T14:31:07+0530"), SCAN_UTC);
  // The IST branch must not double-shift one that already said +05:30.
  assert.equal(ms("2026-08-22T14:31:07+05:30"), ms("2026-08-22 14:31:07"));
});

test("epoch values are disambiguated by magnitude", () => {
  assert.equal(ms(SCAN_UTC), SCAN_UTC);
  assert.equal(ms(Math.floor(SCAN_UTC / 1000)), SCAN_UTC);
  assert.equal(ms(String(Math.floor(SCAN_UTC / 1000))), SCAN_UTC);
  // Ekart sends seconds on some accounts. new Date(seconds) would land in 1970.
  const asSeconds = parseCourierTimestamp(1755859267);
  assert.equal(asSeconds?.getUTCFullYear(), 2025);
});

test("implausible values are rejected so the caller can fall back", () => {
  assert.equal(parseCourierTimestamp(undefined), null);
  assert.equal(parseCourierTimestamp(null), null);
  assert.equal(parseCourierTimestamp(""), null);
  assert.equal(parseCourierTimestamp("   "), null);
  assert.equal(parseCourierTimestamp("not a date"), null);
  assert.equal(parseCourierTimestamp(0), null);
  assert.equal(parseCourierTimestamp("1970-01-05 10:00:00"), null);
  assert.equal(parseCourierTimestamp("31-02-2026 10:00:00"), null, "31 Feb must not roll into March");
  // An EDD sent where a scan time belongs would otherwise pin itself to the
  // top of the timeline forever.
  const farFuture = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
  assert.equal(parseCourierTimestamp(farFuture), null);
});

test("a Date passes through, and clock skew inside a week is tolerated", () => {
  const now = new Date();
  assert.equal(ms(now), now.getTime());
  const slightlyAhead = new Date(Date.now() + 2 * 3600 * 1000);
  assert.equal(ms(slightlyAhead), slightlyAhead.getTime());
});
