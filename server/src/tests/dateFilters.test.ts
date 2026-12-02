import assert from "node:assert/strict";
import test from "node:test";
import { indiaDateString, parseDateFilterBoundary } from "../utils/dateFilters.js";

test("date-only filters cover the complete India calendar day", () => {
  assert.equal(
    parseDateFilterBoundary("2026-09-26", "start")?.toISOString(),
    "2026-09-25T18:30:00.000Z",
  );
  assert.equal(
    parseDateFilterBoundary("2026-09-26", "end")?.toISOString(),
    "2026-09-26T18:29:59.999Z",
  );
});

test("full ISO timestamps retain their exact instant", () => {
  const value = "2026-09-26T04:15:30.000Z";
  assert.equal(parseDateFilterBoundary(value, "start")?.toISOString(), value);
  assert.equal(parseDateFilterBoundary(value, "end")?.toISOString(), value);
});

test("invalid filter values are ignored", () => {
  assert.equal(parseDateFilterBoundary(undefined, "start"), null);
  assert.equal(parseDateFilterBoundary("not-a-date", "end"), null);
  assert.equal(parseDateFilterBoundary("2026-02-31", "start"), null);
});

test("India date labels roll over at 18:30 UTC", () => {
  assert.equal(indiaDateString(new Date("2026-09-25T18:29:59.999Z")), "2026-09-25");
  assert.equal(indiaDateString(new Date("2026-09-25T18:30:00.000Z")), "2026-09-26");
});
