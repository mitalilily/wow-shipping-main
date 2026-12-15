import { requireLiveCourierBooking } from "../services/liveBookingGate.js";
import { M5cClient } from "../services/m5c.js";
import { Router } from "express";
import { requireSuperadminAuth } from "../middleware/auth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import {
  m5cAccounts,
  saveM5cAccount,
  m5cAccount,
} from "../services/m5cAccounts.js";
import { AppError } from "../utils/AppError.js";
export const m5cAdminRouter = Router();
m5cAdminRouter.use(requireSuperadminAuth, (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
m5cAdminRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    const config = await m5cAccounts();
    res.json({
      defaultAccount: config.defaultAccount,
      accounts: config.accounts.map((a) => ({
        accountCode: a.accountCode,
        username: a.username,
        enabled: a.enabled,
        configured: !!a.password && !!a.accessKey,
      })),
    });
  }),
);
m5cAdminRouter.put(
  "/",
  asyncHandler(async (req, res) => {
    await saveM5cAccount(req.body);
    res.json({ saved: true });
  }),
);
m5cAdminRouter.post(
  "/:code/check",
  asyncHandler(async (req, res) => {
    const config = await m5cAccounts();
    const account = config.accounts.find(
      (a) => a.accountCode === req.params.code,
    );
    if (!account) throw new AppError(404, "M5C account not found");
    const client = new M5cClient(account);
    await client.authenticate();
    const services = await client.call("services");
    res.json({ authenticated: true, services });
  }),
);
m5cAdminRouter.post(
  "/:code/manifest",
  asyncHandler(async (req, res) => {
    requireLiveCourierBooking();
    const { forwarder, network, toBranch, awbs } = req.body;
    for (const v of [forwarder, network, toBranch])
      if (typeof v !== "string" || !v.trim() || v.length > 80)
        throw new AppError(
          400,
          "Forwarder, network and destination branch are required",
        );
    if (
      !Array.isArray(awbs) ||
      !awbs.length ||
      awbs.length > 100 ||
      awbs.some((v) => typeof v !== "string" || !/^[A-Za-z0-9-]{1,40}$/.test(v))
    )
      throw new AppError(400, "Enter 1–100 valid AWBs");
    const { client } = await m5cAccount(req.params.code);
    res.json(
      await client.call("manifest", {
        AwbManifest: [
          {
            Forwarder: forwarder,
            Network: network,
            ToBranch: toBranch,
            Awbno: awbs.map((Awbno) => ({ Awbno })),
          },
        ],
      }),
    );
  }),
);
m5cAdminRouter.get(
  "/:code/tracking/:awb",
  asyncHandler(async (req, res) => {
    if (!/^[A-Za-z0-9-]{1,40}$/.test(req.params.awb))
      throw new AppError(400, "Invalid AWB");
    const { client } = await m5cAccount(req.params.code);
    res.json(await client.call("tracking", { Awbno: req.params.awb }));
  }),
);
