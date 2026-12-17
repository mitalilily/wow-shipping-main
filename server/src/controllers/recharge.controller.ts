import type { Request, Response } from "express";
import { getWalletRechargeSettings } from "../services/platformSettings.js";
import { walletPaymentInstructions } from "../services/rechargeInstructions.js";

export async function handleGetRechargeSettings(_req: Request, res: Response) {
  const [settings, payment] = await Promise.all([getWalletRechargeSettings(), walletPaymentInstructions()]);
  res.setHeader("Cache-Control", "private, no-store");
  res.json({ ...settings, payment });
}
