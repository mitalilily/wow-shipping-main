import test from "node:test";
import assert from "node:assert/strict";
import { cleanDemoSetting } from "../services/demoSettings.js";
test("demo settings keep preview configuration while discarding credentials at every depth", () => {
  const result = cleanDemoSetting("exotel", {
    connected: true,
    apiKey: "private",
    apiToken: "private",
    rows: [{ name: "Demo", password: "private" }],
    nested: { secret: "private", enabled: true },
  });
  assert.deepEqual(result, {
    section: "exotel",
    values: {
      connected: true,
      rows: [{ name: "Demo" }],
      nested: { enabled: true },
    },
  });
});
test("demo settings reject unsupported sections and oversized configuration", () => {
  assert.throws(() => cleanDemoSetting("live-provider", {}));
  assert.throws(() =>
    cleanDemoSetting("user-management", { name: "x".repeat(20001) }),
  );
});
