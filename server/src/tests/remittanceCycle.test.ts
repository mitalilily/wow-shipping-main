import test from "node:test";
import assert from "node:assert/strict";

import { expectedRemittanceDate, readCodRemittanceCycle } from "../utils/remittanceCycle.js";

test("legacy sellers remain on D+7", () => {
  const cycle = readCodRemittanceCycle({ codRemittanceCycleDays: 7 });
  assert.deepEqual(cycle, { type: "dplus", cycleDays: 7, weekday: 5, holdDays: 7 });
  assert.equal(
    expectedRemittanceDate("2026-09-23T12:00:00+05:30", cycle)?.toISOString(),
    "2026-09-30T00:00:00.000Z",
  );
});

test("weekly cycles pay on the first configured weekday after the hold buffer", () => {
  const cycle = readCodRemittanceCycle({
    codRemittanceCycleType: "weekly",
    codRemittanceCycleWeekday: 5,
    codRemittanceCycleHoldDays: 7,
  });
  assert.equal(
    expectedRemittanceDate("2026-09-18T19:00:00+05:30", cycle)?.toISOString(),
    "2026-09-25T00:00:00.000Z",
  );
  assert.equal(
    expectedRemittanceDate("2026-09-19T01:00:00+05:30", cycle)?.toISOString(),
    "2026-10-02T00:00:00.000Z",
  );
});

test("cycle values are bounded when older rows contain invalid data", () => {
  assert.deepEqual(
    readCodRemittanceCycle({
      codRemittanceCycleType: "other",
      codRemittanceCycleDays: -2,
      codRemittanceCycleWeekday: 9,
      codRemittanceCycleHoldDays: 50,
    }),
    { type: "dplus", cycleDays: 7, weekday: 5, holdDays: 7 },
  );
});

