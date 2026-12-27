import { Router } from "express";
import { asc, count, eq, sql } from "drizzle-orm";
import { query } from "express-validator";
import { db } from "../config/db.js";
import { courierBrands, couriers } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { validate } from "../middleware/validate.js";

const router = Router();
router.use(requireAuth);

router.get(
  "/",
  [
    query("page").optional().isInt({ min: 1, max: 1_000_000 }),
    query("limit").optional().isInt({ min: 1, max: 100 }),
  ],
  validate,
  asyncHandler(async (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const offset = (page - 1) * limit;
    const [totalRows, rows] = await Promise.all([
      db.select({ value: count() }).from(couriers).where(eq(couriers.isEnabled, true)),
      db.select({
        id: couriers.id,
        name: sql<string>`coalesce(nullif(${couriers.metaData}->>'displayName',''),${couriers.name})`,
        courierType: couriers.courierType,
        businessTypes: couriers.businessType,
        brandName: courierBrands.name,
        logo: sql<string | null>`coalesce(nullif(${couriers.logo}, ''), ${courierBrands.logoUrl})`,
      }).from(couriers)
        .leftJoin(courierBrands, eq(courierBrands.id, couriers.brandId))
        .where(eq(couriers.isEnabled, true))
        .orderBy(asc(courierBrands.name), asc(couriers.name))
        .offset(offset).limit(limit),
    ]);
    const total = Number(totalRows[0]?.value ?? 0);
    res.json({
      success: true,
      couriers: rows,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  }),
);

export default router;
