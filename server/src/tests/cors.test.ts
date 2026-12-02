import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import cors from "cors";
import { getCorsOptions } from "../config/cors.js";

test("both panels receive credentialed preflight responses and unrelated origins are rejected", async () => {
  const previous = process.env.CORS_ORIGINS;
  process.env.CORS_ORIGINS = "https://seller.example.test/, https://admin.example.test/";
  const app = express();
  app.use(cors(getCorsOptions()));
  app.post("/api/auth/login", (_req, res) => res.json({ ok: true }));
  app.use((_error: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(403).json({ error: "Origin rejected" });
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}/api/auth/login`;
  try {
    for (const origin of ["https://seller.example.test", "https://admin.example.test"]) {
      const response = await fetch(url, { method: "OPTIONS", headers: {
        Origin: origin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type,authorization",
      } });
      assert.equal(response.status, 204);
      assert.equal(response.headers.get("access-control-allow-origin"), origin);
      assert.equal(response.headers.get("access-control-allow-credentials"), "true");
      assert.match(response.headers.get("access-control-allow-headers")!, /authorization/);
    }
    const blocked = await fetch(url, { method: "OPTIONS", headers: { Origin: "https://seller.example.test.evil.test", "Access-Control-Request-Method": "POST" } });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.headers.get("access-control-allow-origin"), null);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    if (previous === undefined) delete process.env.CORS_ORIGINS;
    else process.env.CORS_ORIGINS = previous;
  }
});
