import assert from "node:assert/strict";
import test from "node:test";
import { reportCourierResponse, type CourierResponse } from "../services/courierResponse.js";
import { M5cClient } from "../services/m5c.js";
import { ShipmozoClient, shipmozoOrderDetail } from "../services/shipmozo.js";
import { SKYNET_PATHS, SkynetClient } from "../services/skynet.js";

test("courier diagnostics omit document contents, addresses, credentials and email", async () => {
  let captured: CourierResponse | undefined;
  await reportCourierResponse(async entry => { captured = entry; }, {
    operation: "assign",
    httpStatus: 422,
    requestId: "request-1",
    body: {
      result: 0,
      message: "Service unavailable for test@example.invalid private-example",
      data: { awb_number: "TR123", label: "pdf", receiver_address: "Private address", access_token: "secret" },
    },
  }, ["private-example"]);
  assert.deepEqual(captured?.body, {
    result: 0,
    message: "Service unavailable for [email removed] [redacted]",
    data: { awb_number: "TR123" },
  });
  assert.equal(captured?.httpStatus, 422);
});

test("Shipmozo HTTP errors retain response diagnostics and order details match the original ID", async () => {
  const client = new ShipmozoClient({ privateKey: "private-example", publicKey: "public-example" }, async () => {
    throw { response: { status: 422, data: { message: "Unsupported service" }, headers: { "x-request-id": "request-2" } } };
  });
  const entries: CourierResponse[] = [];
  client.responseObserver = async event => { entries.push(event); };
  await assert.rejects(client.call("assign", {}), /HTTP 422/);
  assert.deepEqual(entries[0].body, { message: "Unsupported service" });
  assert.equal(entries[0].requestId, "request-2");
  assert.deepEqual(shipmozoOrderDetail([{ order_id: "wrong" }, { order_id: "original" }], "original"), { order_id: "original" });
});

test("M5C application errors retain shipment rejection details before validation", async () => {
  const client = new M5cClient({
    accountCode: "TEST001", username: "example-user", password: "example-password", accessKey: "example-key",
  }, async ({ url }) => url.endsWith("/token")
    ? { data: { access_token: "example-token", expires_in: 3600 } }
    : { status: 200, data: { ShipmentResponses: [{ Status: "Failed", Message: "Service unavailable" }] } });
  const entries: CourierResponse[] = [];
  client.responseObserver = async event => { entries.push(event); };
  await assert.rejects(client.call("shipment"), /rejected/);
  assert.deepEqual(entries[0].body, { ShipmentResponses: [{ Status: "Failed", Message: "Service unavailable" }] });
});

test("SkyNet keeps the failed docket HTTP response and removes auth tokens", async () => {
  const client = new SkynetClient({
    email: "example@example.invalid", password: "test-pass", customerCode: "QA",
  }, async input => String(input) === SKYNET_PATHS.token
    ? Response.json({ success: true, data: { success: true, token: "abc-private", customer_id: "123" } })
    : Response.json({ success: false, message: "Tracking number already exists" }, { status: 409 }));
  const entries: CourierResponse[] = [];
  client.responseObserver = async event => { entries.push(event); };
  await assert.rejects(client.createDocket({ tracking_no: "QA123" }), /uncertain/);
  const docket = entries.find(entry => entry.operation === "createDocket");
  assert.equal(docket?.httpStatus, 409);
  assert.deepEqual(docket?.body, { success: false, message: "Tracking number already exists" });
  assert.ok(!JSON.stringify(entries).includes("abc-private"));
});
