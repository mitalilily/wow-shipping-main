import test from "node:test";
import assert from "node:assert/strict";
import { shipmozoB2bServices, shipmozoDomesticType } from "../utils/shipmozoDomesticClass.js";
import { b2bGeographicZone } from "../utils/b2bGeographicZone.js";

test("approved Shipmozo B2B services are classified independently of the queried package type", () => {
  for (const name of shipmozoB2bServices) assert.equal(shipmozoDomesticType(name), "b2b", name);
  for (const name of ["Delhivery Surface 10kg MPS", "XpressBees 5Kg", "Shadowfax Flat", "Delhivery Surface 0.5Kg"])
    assert.equal(shipmozoDomesticType(name), "b2c", name);
  assert.equal(shipmozoDomesticType("Delhivery B2B LTL - N1 Special"), "b2b");
});
test("B2B PIN mapping uses city exceptions before state groups", () => {
  assert.equal(b2bGeographicZone("Guwahati", "Assam"), "NE1");
  assert.equal(b2bGeographicZone("Pune", "Maharashtra"), "W2");
  assert.equal(b2bGeographicZone("Jaipur", "Rajasthan"), "N1");
  assert.equal(b2bGeographicZone("Jammu", "Jammu and Kashmir"), "N3");
  assert.equal(b2bGeographicZone("Unknown", "Unknown"), null);
});
