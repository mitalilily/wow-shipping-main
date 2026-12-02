import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import jwt from "jsonwebtoken";
import {
  demoQuote,
  DEMO_STAGES,
  setDemoCookie,
  DEMO_PARTITIONED_COOKIE,
} from "../services/internationalDemo.js";
import { requireAuth, requireSuperadminAuth } from "../middleware/auth.js";
test("production demo sessions include a secure partitioned-cookie fallback", () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    const cookies: any[] = [];
    setDemoCookie(
      {
        cookie: (name: string, value: string, options: any) =>
          cookies.push({ name, value, options }),
      } as any,
      "sample-session",
    );
    assert.equal(cookies.length, 2);
    assert.equal(cookies[1].name, DEMO_PARTITIONED_COOKIE);
    for (const cookie of cookies) {
      assert.equal(cookie.options.httpOnly, true);
      assert.equal(cookie.options.secure, true);
      assert.equal(cookie.options.sameSite, "none");
      assert.equal(cookie.options.path, "/api/demo");
    }
    assert.equal(cookies[1].options.partitioned, true);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

test("demo estimates use courier divisors, half-kg increments and explicit demo metadata", () => {
  const aramex = demoQuote("aramex", {
    weight: 0.5,
    length: 20,
    breadth: 15,
    height: 10,
  });
  assert.equal(aramex.price, 1190);
  assert.equal(aramex.chargeableWeight, 0.5);
  assert.equal(aramex.mode, "demo");
  assert.equal(aramex.source, "demo");
  assert.equal(
    demoQuote("dhl", { weight: 0.51, length: 20, breadth: 15, height: 10 })
      .chargeableWeight,
    1,
  );
  assert.equal(
    demoQuote("aramex", { weight: 0.1, length: 30, breadth: 20, height: 10 })
      .chargeableWeight,
    1,
  );
  assert.equal(
    demoQuote("fedex", { weight: 0.1, length: 30, breadth: 20, height: 10 })
      .chargeableWeight,
    1.5,
  );
  assert.throws(
    () =>
      demoQuote("unknown", {
        weight: 0.5,
        length: 10,
        breadth: 10,
        height: 10,
      }),
    /courier/,
  );
  assert.equal(DEMO_STAGES[0].status, "booked");
  assert.equal(DEMO_STAGES.at(-1)?.status, "delivered");
});
test("demo seller tokens cannot purchase, change accounts or enter live admin routes", async () => {
  const previous = process.env.JWT_SECRET;
  const previousDemo = process.env.DEMO_MODE_ENABLED;
  process.env.JWT_SECRET = "demo-auth-test-only-secret";
  process.env.DEMO_MODE_ENABLED = "true";
  const app = express();
  app.get("/api/international/orders", requireAuth, (_q, r) =>
    r.json({ ok: true }),
  );
  app.post("/api/wallet/recharge", requireAuth, (_q, r) =>
    r.json({ unsafe: true }),
  );
  app.post("/api/auth/change-password", requireAuth, (_q, r) =>
    r.json({ unsafe: true }),
  );
  app.get("/api/admin/international", requireSuperadminAuth, (_q, r) =>
    r.json({ unsafe: true }),
  );
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const value = app.listen(0, "127.0.0.1", () => resolve(value));
  });
  try {
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing test listener");
    const token = jwt.sign(
      {
        userId: "11111111-1111-4111-8111-111111111111",
        role: "user",
        demo: true,
      },
      process.env.JWT_SECRET,
      { expiresIn: "10m" },
    );
    const request = (path: string, method = "GET") =>
      fetch(`http://127.0.0.1:${address.port}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}` },
      });
    assert.equal((await request("/api/international/orders")).status, 200);
    assert.equal((await request("/api/wallet/recharge", "POST")).status, 403);
    assert.equal(
      (await request("/api/auth/change-password", "POST")).status,
      403,
    );
    assert.equal((await request("/api/admin/international")).status, 403);
    process.env.DEMO_MODE_ENABLED = "false";
    assert.equal((await request("/api/international/orders")).status, 403);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((e) => (e ? reject(e) : resolve())),
    );
    if (previous === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previous;
    if (previousDemo === undefined) delete process.env.DEMO_MODE_ENABLED;
    else process.env.DEMO_MODE_ENABLED = previousDemo;
  }
});
