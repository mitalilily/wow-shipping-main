import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import jwt from "jsonwebtoken";
import {
  shipmozoAdminRouter,
  shipmozoSellerRouter,
} from "../routes/shipmozo.js";
import { shipmozoInternationalRouter } from "../routes/shipmozoInternational.js";
test("credentials require superadmin, seller endpoints require authentication, demo cannot perform live actions", async () => {
  const old = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "isolated-shipmozo-http-test-secret";
  const app = express();
  app.use(express.json());
  app.use("/admin", shipmozoAdminRouter);
  app.use("/seller", shipmozoSellerRouter);
  app.use("/international", shipmozoInternationalRouter);
  app.use((error: any, _req: any, res: any, _next: any) =>
    res.status(error.status || 500).json({ error: error.message }),
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    for (const [path, method] of [
      ["/admin", "GET"],
      ["/admin", "PUT"],
      ["/admin/check", "POST"],
      ["/admin/load-couriers", "POST"],
      ["/admin/ndr", "GET"],
      ["/seller/orders/00000000-0000-4000-8000-000000000001/detail", "GET"],
      ["/seller/orders/00000000-0000-4000-8000-000000000001/return", "POST"],
      [
        "/international/orders/00000000-0000-4000-8000-000000000001/book",
        "POST",
      ],
    ])
      assert.equal((await fetch(base + path, { method })).status, 401, path);
    const seller = jwt.sign(
      { userId: "00000000-0000-4000-8000-000000000001", role: "user" },
      process.env.JWT_SECRET,
    );
    assert.equal(
      (
        await fetch(base + "/admin", {
          headers: { Authorization: `Bearer ${seller}` },
        })
      ).status,
      403,
    );
    const demo = jwt.sign(
      {
        userId: "00000000-0000-4000-8000-000000000001",
        role: "user",
        demo: true,
      },
      process.env.JWT_SECRET,
    );
    for (const path of [
      "/seller/orders/00000000-0000-4000-8000-000000000001/return",
      "/international/orders/00000000-0000-4000-8000-000000000001/book",
    ])
      assert.equal(
        (
          await fetch(base + path, {
            method: "POST",
            headers: { Authorization: `Bearer ${demo}` },
          })
        ).status,
        403,
      );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (old === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = old;
  }
});
