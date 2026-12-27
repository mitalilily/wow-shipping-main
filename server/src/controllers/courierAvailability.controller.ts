import type { Request, Response } from "express";
import { eq } from "drizzle-orm";
import { db } from "../config/db.js";
import { users } from "../db/schema.js";
import { fetchAvailableCouriers } from "../services/courierAvailability.js";
import logger from "../config/logger.js";

export async function handleFetchAvailableCouriers(req: Request, res: Response) {
  const {
    origin,
    destination,
    weight,
    length,
    breadth,
    height,
    paymentType,
    orderAmount,
    codAmount,
    orderType,
    packages,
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
    const user = await db.query.users.findFirst({
      where: eq(users.id, (req as unknown as { userId: string }).userId),
      columns: { plan: true },
    });
    plan = user?.plan ?? "basic";
  }

  const couriers = await fetchAvailableCouriers({
    origin,
    destination,
    weight: Number(weight),
    length: length ? Number(length) : undefined,
    breadth: breadth ? Number(breadth) : undefined,
    height: height ? Number(height) : undefined,
    paymentType,
    orderAmount: orderAmount ? Number(orderAmount) : undefined,
    codAmount: codAmount == null ? undefined : Number(codAmount),
    orderType: orderType || undefined,
    packages: Array.isArray(packages) ? packages.map((box) => ({
      weight: Number(box.weight), length: Number(box.length), breadth: Number(box.breadth), height: Number(box.height),
    })) : undefined,
    plan,
  });

  logger.info(`[CourierAvailability] Responding with ${couriers.length} courier(s) for ${origin} → ${destination}`);
  res.json({ success: true, data: couriers });
}
