import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import jwt from "jsonwebtoken";
import { adminInternationalRouter } from "../routes/international.js";
import {
  adminGlobalPostcodesRouter,
  sellerGlobalPostcodesRouter,
} from "../routes/globalPostcodes.js";

test("purchase pricing settings and global directory retain their admin/seller authorization boundaries", async () => {
  const old = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "isolated-price-directory-route-test";
  const app = express();
  app.use(express.json());
  app.use("/admin/international", adminInternationalRouter);
  app.use("/admin/global-postcodes", adminGlobalPostcodesRouter);
  app.use("/global-postcodes", sellerGlobalPostcodesRouter);
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    const seller = jwt.sign(
      { userId: "11111111-1111-4111-8111-111111111111", role: "user" },
      process.env.JWT_SECRET,
    );
    for (const [route, method] of [
      ["/admin/international/pricing", "GET"],
      ["/admin/international/pricing/shipmozo", "PUT"],
      ["/admin/international/pricing/skynet", "PUT"],
      ["/admin/global-postcodes/countries", "GET"],
      ["/admin/global-postcodes?country=GB", "GET"],
      ["/admin/global-postcodes", "POST"],
      ["/admin/international/pricing/manual", "POST"],
      ["/admin/international/pricing/m5c", "PUT"],
      ["/admin/international/calculator", "POST"],
      ["/admin/international/orders/bulk/preview", "POST"],
      ["/admin/international/orders/bulk", "POST"],
      ["/admin/international/orders/bulk/options", "GET"],
    ]) {
      assert.equal((await fetch(base + route, { method })).status, 401, route);
      assert.equal(
        (
          await fetch(base + route, {
            method,
            headers: { Authorization: `Bearer ${seller}` },
          })
        ).status,
        403,
        route,
      );
    }
    assert.equal(
      (await fetch(base + "/global-postcodes/countries")).status,
      401,
    );
    assert.equal(
      (await fetch(base + "/global-postcodes?country=GB")).status,
      401,
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (old === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = old;
  }
});
