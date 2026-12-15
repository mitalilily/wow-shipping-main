import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import jwt from "jsonwebtoken";
import { skynetAdminRouter } from "../routes/skynet.js";
import {
  skynetSellerRouter,
  skynetDocumentRouter,
} from "../routes/skynetSeller.js";
test("SkyNet HTTP endpoints protect credentials, live actions, demo access and signed documents", async () => {
  const previous = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "isolated-skynet-route-test-secret";
  const app = express();
  app.use(express.json());
  app.use(
    "/api/international/skynet",
    skynetDocumentRouter,
    skynetSellerRouter,
  );
  app.use("/api/admin/service-providers/skynet", skynetAdminRouter);
  app.use((error: any, _req: any, res: any, _next: any) =>
    res.status(error.status || 500).json({ error: error.message }),
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) =>
    server.once("listening", () => resolve()),
  );
  const address = server.address() as { port: number };
  const base = `http://127.0.0.1:${address.port}`;
  try {
    for (const [path, method] of [
      ["/api/admin/service-providers/skynet", "GET"],
      ["/api/admin/service-providers/skynet", "PUT"],
      ["/api/admin/service-providers/skynet/check", "POST"],
      ["/api/admin/service-providers/skynet/rates", "POST"],
      ["/api/admin/service-providers/skynet/tracking/QA100", "GET"],
      ["/api/international/skynet/rates", "POST"],
      [
        "/api/international/skynet/orders/11111111-1111-4111-8111-111111111111/book",
        "POST",
      ],
      [
        "/api/international/skynet/orders/11111111-1111-4111-8111-111111111111/label",
        "GET",
      ],
    ])
      assert.equal((await fetch(base + path, { method })).status, 401, path);
    const user = jwt.sign(
      { userId: "11111111-1111-4111-8111-111111111111", role: "user" },
      process.env.JWT_SECRET,
    );
    assert.equal(
      (
        await fetch(base + "/api/admin/service-providers/skynet", {
          headers: { Authorization: `Bearer ${user}` },
        })
      ).status,
      403,
    );
    const demo = jwt.sign(
      {
        userId: "11111111-1111-4111-8111-111111111111",
        role: "user",
        demo: true,
      },
      process.env.JWT_SECRET,
    );
    assert.equal(
      (
        await fetch(base + "/api/international/skynet/rates", {
          method: "POST",
          headers: { Authorization: `Bearer ${demo}` },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(
          base +
            "/api/international/skynet/document/11111111-1111-4111-8111-111111111111",
        )
      ).status,
      403,
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (previous === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previous;
  }
});
