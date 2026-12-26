import type { Request, Response } from "express";
import {
  listPricing,
  getPricingByCourier,
  upsertPricing,
  batchUpsertPricing,
  saveLiveB2cPricing,
  deletePricing,
} from "../services/b2cPricing.js";
import { recordAudit } from "../utils/auditLog.js";

export async function handleListPricing(req: Request, res: Response) {
  const page = req.query.page ? Number(req.query.page) : undefined;
  const limit = req.query.limit ? Number(req.query.limit) : undefined;
  const plan = req.query.plan as string | undefined;
  const courier = req.query.courier as string | undefined;
  const serviceProvider = req.query.serviceProvider as string | undefined;
  const mode = req.query.mode as string | undefined;
  const minWeight = req.query.minWeight ? Number(req.query.minWeight) : undefined;

  const result = await listPricing({ page, limit, plan, courier, serviceProvider, mode, minWeight });
  res.json(result);
}

export async function handleGetPricingByCourier(req: Request, res: Response) {
  const plan = req.query.plan as string | undefined;
  const doc = await getPricingByCourier(req.params.courierId, plan);

  // If plan was specified, return single pricing; otherwise return array
  if (plan) {
    res.json({ pricing: doc });
  } else {
    res.json({ pricing: doc });
  }
}

export async function handleUpsertPricing(req: Request, res: Response) {
  const before = await getPricingByCourier(req.body.courierId, req.body.plan);
  const doc = await upsertPricing(req.body);
  recordAudit(req, {
    action: "pricing.b2c.upsert",
    targetType: "Pricing",
    targetId: doc._id,
    metadata: { previousRateCard: before, savedRateCard: doc },
  });
  res.json({
    message: "Pricing saved",
    pricing: { id: doc._id, courier: doc.courier, plan: doc.plan },
  });
}

export async function handleSaveLiveB2cPricing(req: Request, res: Response) {
  const before = await getPricingByCourier(req.body.courierId, req.body.plan);
  const doc = await saveLiveB2cPricing(req.body);
  recordAudit(req, {
    action: "pricing.b2c.live_margin",
    targetType: "Pricing",
    targetId: doc._id,
    metadata: { previousRateCard: before, savedRateCard: doc },
  });
  res.json({ message: "Live quote margin saved", pricing: doc });
}

export async function handleBatchUpsertPricing(req: Request, res: Response) {
  const planSlugs = Object.keys((req.body.planRates ?? {}) as Record<string, unknown>);
  const before = await Promise.all(planSlugs.map(async (plan) => [
    plan,
    await getPricingByCourier(req.body.courierId, plan),
  ] as const));
  const result = await batchUpsertPricing(req.body);
  for (const [plan, previousRateCard] of before) {
    const savedRateCard = await getPricingByCourier(req.body.courierId, plan);
    if (!savedRateCard || Array.isArray(savedRateCard)) continue;
    recordAudit(req, {
      action: "pricing.b2c.batch_upsert",
      targetType: "Pricing",
      targetId: savedRateCard._id,
      metadata: { plan, previousRateCard, savedRateCard },
    });
  }
  res.json({
    message: `Pricing saved for ${result.saved} plan(s)`,
    ...result,
  });
}

export async function handleDeletePricing(req: Request, res: Response) {
  const deleted = await deletePricing(req.params.id);
  recordAudit(req, {
    action: "pricing.b2c.delete",
    targetType: "Pricing",
    targetId: deleted.id,
    metadata: { deletedRateCard: deleted },
  });
  res.json({ message: "Pricing deleted" });
}
