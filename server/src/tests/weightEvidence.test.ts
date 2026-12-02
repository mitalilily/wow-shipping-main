import assert from "node:assert/strict";
import test from "node:test";
import { validateEvidenceDetails, validateEvidenceImage } from "../services/weightEvidenceValidation.js";

const details = { dimensions: { length: 30, width: 20, height: 10 }, actualWeight: 0.5 };
test("recalculates evidence weight on the server instead of trusting the submitted value", () => {
  const result = validateEvidenceDetails({ ...details, chargeableWeight: 999 });
  assert.equal(result.chargeableWeight, 1.2);
  assert.equal(result.volumetricDivisor, 5000);
  assert.equal(validateEvidenceDetails({ ...details, actualWeight: 2 }).chargeableWeight, 2);
});
test("rejects incomplete, negative, non-finite and oversized measurements", () => {
  for (const actualWeight of [undefined, 0, -1, Infinity, "bad", 10001]) assert.throws(() => validateEvidenceDetails({ ...details, actualWeight }));
  assert.throws(() => validateEvidenceDetails({ ...details, dimensions: { length: 30, breadth: 20, height: 10 } }));
});
test("rejects unsafe product URLs and does not accept executable image content", () => {
  assert.throws(() => validateEvidenceDetails({ ...details, productUrl: "javascript:alert(1)" }));
  assert.throws(() => validateEvidenceImage({ buffer: Buffer.from('<svg onload="alert(1)"/>'), mimetype: "image/png" }));
  assert.throws(() => validateEvidenceImage({ buffer: Buffer.from([255, 216, 255, 0]), mimetype: "image/png" }));
  assert.doesNotThrow(() => validateEvidenceImage({ buffer: Buffer.from([255, 216, 255, 0]), mimetype: "image/jpeg" }));
  assert.doesNotThrow(() => validateEvidenceImage({ buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==", "base64"), mimetype: "image/png" }));
});
