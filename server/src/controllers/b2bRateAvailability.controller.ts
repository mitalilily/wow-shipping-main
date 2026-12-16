import type { Request, Response } from "express";
import { eq } from "drizzle-orm";
import { db } from "../config/db.js";
import { users } from "../db/schema.js";
import { fetchB2bAvailableCouriers } from "../services/b2bRateCalculation.js";
import logger from "../config/logger.js";

export async function handleFetchB2bAvailableCouriers(req: Request, res: Response) {
  const {
    origin,
    destination,
    packages,
    paymentType,
    orderAmount,
    declaredValue,
    isInsurance,
    isTimeSpecificDelivery,
    isHolidayPickup,
    plan: requestedPlan,
  } = req.body;

  // Resolve user's plan from their profile (admins can override via body.plan)
  let plan = req.userRole !== "user" ? requestedPlan as string | undefined : undefined;
  const sellerId = req.userRole !== "user" ? req.body.sellerId : undefined;
  if (sellerId) {
    if (!/^[a-f0-9-]{36}$/i.test(sellerId)) { res.status(400).json({error:"Select a valid seller"}); return; }
    const seller = await db.query.users.findFirst({where:eq(users.id,sellerId)});
    if (!seller?.isActive || seller.role !== "user" || seller.parentUserId) {res.status(400).json({error:"Select an active seller account"});return;}
    plan = seller.plan || "basic";
  }
  if (!plan) {
    const userId = (req as unknown as { userId: string }).userId;
    const user = await db.query.users.findFirst({
      where: eq(users.id, userId),
      columns: { plan: true },
    });
    plan = user?.plan ?? "basic";
  }

  const couriers = await fetchB2bAvailableCouriers({
    origin,
    destination,
    packages,
    paymentType,
    orderAmount: Number(orderAmount),
    plan,
    declaredValue: declaredValue ? Number(declaredValue) : undefined,
    isInsurance: isInsurance ?? false,
    isTimeSpecificDelivery: isTimeSpecificDelivery ?? false,
    isHolidayPickup: isHolidayPickup ?? false,
  });

  logger.info(`[B2bRateAvailability] Responding with ${couriers.length} B2B courier(s) for ${origin} → ${destination}`);
  res.json({ success: true, data: couriers });
}
