import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import express from "express";
import { validationResult } from "express-validator";
import { sellerApiExamples } from "../data/sellerApiExamples.js";
import { loginPasswordValidation, sendOtpValidation, verifyOtpValidation } from "../validators/auth.validator.js";
import { createAddressValidation } from "../validators/pickupAddress.validator.js";
import { availableCouriersValidation } from "../validators/courierAvailability.validator.js";
import { createOrderValidation } from "../validators/order.validator.js";
import { calculatorInput } from "../services/internationalRateCalculator.js";
import { validateInternationalOrder } from "../services/internationalValidation.js";

test("seller documentation routes, API host and displayed operations match the specification", async () => {
  const { default: router } = await import("../routes/apiDocs.js");
  const { brand } = await import("../config/brand.js");
  const app = express();
  app.use("/api/docs", router);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const origin = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    const legacy = await fetch(`${origin}/api/docs`, { redirect: "manual" });
    assert.equal(legacy.status, 302);
    assert.equal(legacy.headers.get("location"), `${brand.appUrl}/developers/api`);
    const response = await fetch(`${origin}/api/docs/openapi.json`);
    assert.equal(response.status, 200);
    const spec = await response.json() as any;
    assert.equal(spec.openapi, "3.1.0");
    assert.equal(spec.servers[0].url, `${(brand.apiUrl || brand.appUrl).replace(/\/+$/, "").replace(/\/api$/, "")}/api`);
    const page = await readFile(new URL("../../../client/src/pages/ApiDocsPage.tsx", import.meta.url), "utf8");
    let operations = 0;
    for (const match of page.matchAll(/method: "(GET|POST|PUT|PATCH|DELETE)", path: "([^"]+)"/g)) {
      assert.ok(spec.paths[match[2]]?.[match[1].toLowerCase()], `${match[1]} ${match[2]} is missing from OpenAPI`);
      operations++;
    }
    assert.ok(operations >= 40);
    for (const [key, example] of Object.entries(sellerApiExamples)) {
      const [method, path] = key.split(" ");
      assert.deepEqual(spec.paths[path][method].requestBody.content["application/json"].example, example.body);
    }
    assert.ok(spec.paths["/orders/{id}/label"].get.responses["200"].content["application/pdf"]);
    assert.deepEqual(spec.paths["/auth/login"].post.security, []);
    assert.ok(spec.components.securitySchemes.bearerAuth);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("published JSON examples pass the production input validators after replacing account placeholders", async () => {
  const cases = [
    ["post /auth/login", loginPasswordValidation],
    ["post /auth/send-otp", sendOtpValidation],
    ["post /auth/verify-otp", verifyOtpValidation],
    ["post /pickup-addresses", createAddressValidation],
    ["post /rates/available", availableCouriersValidation],
    ["post /orders", createOrderValidation],
  ] as const;
  for (const [key, validators] of cases) {
    const body = structuredClone(sellerApiExamples[key].body) as any;
    if (key === "post /orders") {
      body.courierId = "00000000-0000-4000-8000-000000000001";
      body.pickupAddressId = "00000000-0000-4000-8000-000000000002";
      body.orderDate = "2099-01-01"; body.preferredPickupDate = "2099-01-02";
      body.rate = { forward: 100, rto: 100, codCharges: 0, otherCharges: 0, freightCharge: 100, totalCharge: 100, zone: "A" };
    }
    const req = { body } as any;
    for (const validator of validators) await validator.run(req);
    assert.deepEqual(validationResult(req).array(), [], key);
  }
  assert.equal(calculatorInput(sellerApiExamples["post /international/calculator"].body).packages[0].weight, 0.5);
  const draft = sellerApiExamples["post /international/orders"].body as any;
  assert.equal(validateInternationalOrder(draft.data, false).carrier, "unassigned");
});
