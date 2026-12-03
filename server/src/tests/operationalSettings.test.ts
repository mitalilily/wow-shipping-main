import test from "node:test";
import assert from "node:assert/strict";
import { validateOperationalSetting } from "../services/operationalSettings.js";
test("package and status defaults reject ambiguous or invalid settings", () => {
  assert.throws(
    () =>
      validateOperationalSetting("dimensions", {
        rows: [{ weight: 500, length: 0, breadth: 10, height: 10 }],
      }),
    /positive/,
  );
  assert.throws(
    () =>
      validateOperationalSetting("dimensions", {
        rows: [1, 2].map(() => ({
          weight: 500,
          length: 10,
          breadth: 10,
          height: 10,
        })),
      }),
    /unique/,
  );
  assert.throws(
    () =>
      validateOperationalSetting("status_mapping", {
        providers: { delhivery: { Delivered: "not-real" } },
      }),
    /Invalid/,
  );
  assert.throws(
    () =>
      validateOperationalSetting("status_mapping", {
        providers: { delhivery: { new: "booked", NEW: "created" } },
      }),
    /only once/,
  );
  assert.deepEqual(
    validateOperationalSetting("status_mapping", {
      providers: { delhivery: { "Custom status": "in_transit" } },
    }),
    { providers: { delhivery: { "Custom status": "in_transit" } } },
  );
});
