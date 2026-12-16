import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import jwt from "jsonwebtoken";
import { requireAuth, requireSuperadminAuth } from "../middleware/auth.js";
test("only a verified superadmin can enter a server-scoped seller workspace", async () => {
  const old = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "isolated-workspace-test";
  const app = express();
  app.use(express.json());
  const reply = (req: any, res: any) =>
    res.json({ seller: req.userId, actor: req.actorId });
  app.get("/seller", requireAuth, reply);
  app.get(
    "/workspace",
    requireSuperadminAuth,
    (req, res, next) => {
      res.locals.internationalAdminSeller = "seller-qa";
      next();
    },
    requireAuth,
    reply,
  );
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    const token = (role: string) =>
      jwt.sign({ userId: "actor-qa", role }, process.env.JWT_SECRET!);
    assert.equal((await fetch(base + "/workspace")).status, 401);
    assert.equal(
      (
        await fetch(base + "/workspace", {
          headers: { Authorization: "Bearer " + token("user") },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(base + "/seller", {
          headers: {
            Authorization: "Bearer " + token("superadmin"),
            "x-seller-id": "seller-qa",
          },
        })
      ).status,
      403,
    );
    const allowed = await fetch(base + "/workspace", {
      headers: { Authorization: "Bearer " + token("superadmin") },
    });
    assert.equal(allowed.status, 200);
    assert.deepEqual(await allowed.json(), {
      seller: "seller-qa",
      actor: "actor-qa",
    });
  } finally {
    server.close();
    if (old === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = old;
  }
});
