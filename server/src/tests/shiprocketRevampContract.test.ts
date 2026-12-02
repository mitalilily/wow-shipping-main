import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { ShiprocketProvider } from "../services/providers/ShiprocketProvider.js";
import { axios } from "../services/providers/BaseProvider.js";
import { externalUrls } from "../config/externalUrls.js";
import type { OrderCreationParams } from "../types/provider.js";
import { shiprocketOrderPayload } from "../services/providers/shiprocketBooking.js";
import { shiprocketCreateContractErrors } from "./fixtures/shiprocketCreateContract.js";

const bookingFixture = (): OrderCreationParams => ({ orderId: "QA-HTTP", orderType: "B2C", paymentType: "cod", orderDate: "2026-11-26",
  pickup: { nickname: "QA", contactName: "QA", phone: "9999999999", addressLine1: "QA", city: "Surat", state: "Gujarat", country: "India", pincode: "394101" },
  delivery: { name: "QA Buyer", phone: "9999999998", addressLine1: "QA address", city: "Delhi", state: "Delhi", country: "India", pincode: "110001" },
  weight: 240, length: 10, breadth: 10, height: 10, products: [{ name: "QA", sku: "QA", quantity: 1, unitPrice: 899 }], orderAmount: 899, codAmount: 899, shippingCharges: 0, discount: 0, metaData: { courierId: 42 } });

test("real HTTP transport: revamp validates shipping block; partial/full/prepaid split; 422 diagnostics and safe retry", async () => {
  const savedUrls = { ...externalUrls.shiprocket };
  const shipments = new Map<string, { id: number; shipmentId: number; payload: any; awb: string }>();
  let creates = 0, assigns = 0;
  const server = createServer(async (req, res) => {
    try {
      let text = ""; for await (const chunk of req) text += chunk;
      const body = text ? JSON.parse(text) : {};
      const respond = (status: number, data: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
      if (req.url === "/orders/create/adhoc") {
        const errors = shiprocketCreateContractErrors(body);
        if (Object.keys(errors).length) { respond(422, { message: "Oops! Invalid Data.", errors }); return; }
        const id = ++creates, shipmentId = id + 100;
        shipments.set(String(shipmentId), { id, shipmentId, payload: body, awb: "" });
        respond(200, { order_id: id, shipment_id: shipmentId }); return;
      }
      if (req.url?.startsWith("/orders/show/")) {
        const r = [...shipments.values()].find((r) => String(r.id) === req.url!.split("/").pop())!;
        const p = r.payload;
        respond(200, { data: { id: r.id, channel_order_id: p.order_id, status: "NEW", payment_method: p.payment_method,
          total: p.sub_total + p.shipping_charges - p.total_discount, partial_cod_collected: p.partial_cod_collected,
          shipments: { id: r.shipmentId, order_id: r.id, status: "PENDING", awb: r.awb } } }); return;
      }
      if (req.url?.startsWith("/shipments/")) {
        const r = shipments.get(req.url.split("/").pop()!)!;
        respond(200, { data: { id: r.shipmentId, order_id: r.id, status: 11, awb: r.awb, courier_id: 42 } }); return;
      }
      if (req.url === "/courier/assign/awb") {
        assigns++; const r = shipments.get(String(body.shipment_id))!; r.awb = `QA-HTTP-${r.shipmentId}`;
        respond(200, { response: { data: { awb_code: r.awb } } }); return;
      }
      respond(404, { message: "Unexpected endpoint" });
    } catch { res.writeHead(500); res.end("Test server error"); }
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  Object.assign(externalUrls.shiprocket, { baseUrl: base, createOrder: `${base}/orders/create/adhoc`, assignAwb: `${base}/courier/assign/awb` });
  const provider = new ShiprocketProvider({ id: "qa-http-contract", slug: "shiprocket", name: "QA", credentials: null, pollTracking: false });
  (provider as any).getToken = async () => "qa-only"; provider.registerPickupAddress = async () => ({ success: true });
  try {
    // Prove the independent HTTP boundary rejects the pre-fix payload.
    const old = { ...shiprocketOrderPayload({ ...bookingFixture(), codAmount: 850 }), is_order_revamp: 1 };
    await assert.rejects(() => axios.post(`${base}/orders/create/adhoc`, old, { proxy: false }), (e: any) => e.response.status === 422 && !!e.response.data.errors.shipping_address);
    for (const [index, extra] of [
      { codAmount: 850 },
      { orderAmount: 1228.48, codAmount: 1126.72 },
      { shippingCharges: 99, discount: 20, codAmount: 930 },
      { codAmount: 899 },
      { paymentType: "prepaid" as const, codAmount: 0 },
    ].entries()) {
      const p = { ...bookingFixture(), orderId: `QA-HTTP-${index}`, ...extra };
      const result = await provider.createOrder(p); assert.equal(result.success, true, result.error);
      const r = shipments.get(result.shipmentId!)!;
      const partial = p.paymentType === "cod" && p.codAmount !== p.orderAmount + (p.shippingCharges ?? 0) - (p.discount ?? 0);
      assert.equal(r.payload.sub_total, partial ? p.codAmount : p.orderAmount);
      if (p.paymentType === "cod" && p.codAmount !== p.orderAmount + (p.shippingCharges ?? 0) - (p.discount ?? 0)) {
        const expected = Math.round((p.orderAmount + (p.shippingCharges ?? 0) - (p.discount ?? 0) - p.codAmount) * 100) / 100;
        assert.equal(r.payload.partial_cod_collected, undefined); assert.equal(r.payload.is_order_revamp, undefined);
        assert.equal((result.rawResponse as any).paymentVerification.paid, expected);
        assert.equal((result.rawResponse as any).paymentVerification.collectable, p.codAmount);
      } else {
        assert.equal("is_order_revamp" in r.payload, false); assert.equal("shipping_address" in r.payload, false);
      }
    }
    const bad = { ...bookingFixture(), orderId: "QA-HTTP-CORRECTION", codAmount: 850, delivery: { ...bookingFixture().delivery, addressLine1: "" } };
    const beforeCreates = creates, beforeAssigns = assigns;
    const rejected = await provider.createOrder(bad);
    assert.equal(rejected.bookingState, "rejected"); assert.match(rejected.error!, /HTTP 422.*Invalid fields: billing_address/);
    assert.equal(creates, beforeCreates); assert.equal(assigns, beforeAssigns);
    assert.equal((await provider.createOrder({ ...bad, delivery: { ...bad.delivery, addressLine1: "Correct address" } })).success, true);
    assert.equal(creates, beforeCreates + 1); assert.equal(assigns, beforeAssigns + 1);
  } finally {
    Object.assign(externalUrls.shiprocket, savedUrls);
    server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
