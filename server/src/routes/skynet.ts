import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { requireSuperadminAuth } from "../middleware/auth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import {
  saveSkynetAccount,
  skynetAccount,
  skynetConfig,
} from "../services/skynetAccount.js";
import {
  SkynetClient,
  skynetRateInput,
  skynetTrackingView,
} from "../services/skynet.js";
import { AppError } from "../utils/AppError.js";
export const skynetAdminRouter = Router();
skynetAdminRouter.use(requireSuperadminAuth, (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
skynetAdminRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    const account = await skynetConfig();
    res.json({
      email: account?.email || "",
      customerCode: account?.customerCode || "",
      enabled: account?.enabled || false,
      configured: !!account?.password,
      companyId: 3,
      originCode: account?.originCode || "",
    });
  }),
);
skynetAdminRouter.put(
  "/",
  asyncHandler(async (req, res) => {
    await saveSkynetAccount(req.body);
    res.json({ saved: true });
  }),
);
skynetAdminRouter.use(
  rateLimit({
    windowMs: 60000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
  }),
);
skynetAdminRouter.post(
  "/check",
  asyncHandler(async (_req, res) => {
    const account = await skynetConfig();
    if (!account) throw new AppError(404, "Save the SkyNet account first");
    await new SkynetClient(account).authenticate();
    res.json({ authenticated: true });
  }),
);
skynetAdminRouter.post(
  "/rates",
  asyncHandler(async (req, res) => {
    const { client } = await skynetAccount();
    const data = {
      shipmentType: req.body.shipmentType,
      country: req.body.country,
      orderDate: req.body.bookingDate,
      packages: req.body.packages,
      skynet: { originCode: req.body.originCode },
    };
    if (!["documents", "goods"].includes(data.shipmentType))
      throw new AppError(400, "Select documents or goods");
    if (!Array.isArray(data.packages) || data.packages.length > 50)
      throw new AppError(400, "Enter 1–50 packages");
    const rates = await client.rates(skynetRateInput(data));
    res.json({
      rates,
      currency: "INR",
      message:
        "SkyNet account rates. Final billing may include volumetric weight and additional surcharges.",
    });
  }),
);
skynetAdminRouter.get(
  "/tracking/:awb",
  asyncHandler(async (req, res) => {
    const { client } = await skynetAccount();
    const raw = await client.tracking(req.params.awb);
    res.json(skynetTrackingView(raw));
  }),
);
