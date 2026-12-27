import { test } from "node:test";
import assert from "node:assert/strict";
import { requireLiveCourierBooking } from "../services/liveBookingGate.js";
test("live courier purchasing fails closed unless explicitly enabled", () => {
  for (const value of ["", "false", "TRUE", "1"])
    assert.throws(
      () => requireLiveCourierBooking(value),
      /Live courier booking is currently unavailable/,
    );
  assert.doesNotThrow(() => requireLiveCourierBooking("true"));
});
