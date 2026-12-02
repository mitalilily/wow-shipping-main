import type { Request, Response } from "express";
import { and, desc, eq, gte, inArray, lte, sql, count } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, wallets, codRemittances, couriers, orderNotDeleted } from "../db/schema.js";
import logger from "../config/logger.js";
import { indiaDateString, parseDateFilterBoundary } from "../utils/dateFilters.js";
import { analyticsEligibleOrder } from "../utils/orderAnalytics.js";

const TAG = "[HomeController]";

/**
 * GET /dashboard/home — Lightweight seller home.
 */
export async function handleSellerHome(req: Request, res: Response) {
  const userId = req.userId!;
  const now = new Date();
  const todayStart = parseDateFilterBoundary(indiaDateString(now), "start")!;
  const { from, to, days, all } = req.query;
  let periodStart = todayStart;
  let periodEnd = now;
  const explicitStart = parseDateFilterBoundary(from, "start");
  const explicitEnd = parseDateFilterBoundary(to, "end");
  const validExplicitRange = Boolean(explicitStart && explicitEnd && explicitEnd >= explicitStart);
  const allDates = all === "true";

  if (validExplicitRange) {
    periodStart = explicitStart!;
    periodEnd = explicitEnd!;
  } else if (days && typeof days === "string") {
    const periodDays = Math.min(Math.max(Number(days) || 30, 1), 365);
    periodStart = new Date(todayStart);
    periodStart.setUTCDate(periodStart.getUTCDate() - (periodDays - 1));
  }

  const dateConditions = allDates
    ? []
    : [gte(orders.awbAssignedAt, periodStart), lte(orders.awbAssignedAt, periodEnd)];

  const orderPeriodWhere = and(
    eq(orders.userId, userId),
    orderNotDeleted,
    analyticsEligibleOrder(),
    ...dateConditions,
  );

  try {
    const [
      ordersTodayRow,
      inTransitRow,
      ndrPendingRow,
      rtoPendingRow,
      walletData,
      codPendingRow,
      recentOrders,
      statusDistributionRows,
    ] = await Promise.all([
      db
        .select({ value: count() })
        .from(orders)
        .where(orderPeriodWhere),
      db
        .select({ value: count() })
        .from(orders)
        .where(
          and(
            orderPeriodWhere,
            inArray(orders.status, ["shipped", "in_transit", "out_for_delivery"]),
          ),
        ),
      db
        .select({ value: count() })
        .from(orders)
        .where(and(orderPeriodWhere, eq(orders.status, "ndr"))),
      db
        .select({ value: count() })
        .from(orders)
        .where(
          and(
            orderPeriodWhere,
            inArray(orders.status, ["rto_initiated", "rto_in_transit"]),
          ),
        ),

      // Wallet balance
      db.query.wallets.findFirst({
        where: eq(wallets.userId, userId),
        columns: { balance: true },
      }),

      // COD pending
      db
        .select({
          amount: sql<number>`coalesce(sum(${codRemittances.remittableAmount}::numeric), 0)`,
          count: count(),
        })
        .from(codRemittances)
        .where(and(eq(codRemittances.userId, userId), eq(codRemittances.status, "pending"))),

      // Last 5 orders for quick glance
      db
        .select({
          id: orders.id,
          orderId: orders.orderId,
          awb: orders.awb,
          status: orders.status,
          courierName: couriers.name,
          deliveryAddress: orders.deliveryAddress,
          createdAt: orders.awbAssignedAt,
        })
        .from(orders)
        .leftJoin(couriers, eq(couriers.id, orders.courierId))
        .where(orderPeriodWhere)
        .orderBy(desc(orders.awbAssignedAt), desc(orders.createdAt))
        .limit(5),

      // Order status distribution for the selected period
      db
        .select({ status: orders.status, count: count() })
        .from(orders)
        .where(orderPeriodWhere)
        .groupBy(orders.status)
        .orderBy(desc(count())),
    ]);

    const codAmount = Number(codPendingRow[0]?.amount ?? 0);
    const codCount = Number(codPendingRow[0]?.count ?? 0);

    const ordersInPeriod = Number(ordersTodayRow[0]?.value ?? 0);

    res.json({
      success: true,
      quickStats: {
        ordersInPeriod,
        ordersToday: ordersInPeriod,
        inTransit: Number(inTransitRow[0]?.value ?? 0),
        ndrPending: Number(ndrPendingRow[0]?.value ?? 0),
        rtoPending: Number(rtoPendingRow[0]?.value ?? 0),
      },
      wallet: {
        balance: walletData ? Number(walletData.balance) : 0,
      },
      codPending: {
        amount: Math.round(codAmount * 100) / 100,
        count: codCount,
      },
      statusDistribution: statusDistributionRows.map((s) => ({
        status: s.status,
        count: Number(s.count),
      })),
      recentOrders: recentOrders.map((o) => {
        const delivery = (o.deliveryAddress ?? {}) as Record<string, unknown>;
        return {
          _id: o.id,
          orderId: o.orderId,
          awb: o.awb,
          status: o.status,
          courierName: o.courierName ?? null,
          city: (delivery.city as string | undefined) ?? "—",
          contactName: (delivery.contactName as string | undefined) ?? "—",
          createdAt: o.createdAt,
        };
      }),
    });
  } catch (err) {
    logger.error(`${TAG} Seller home failed`, err);
    res.status(500).json({ success: false, error: "Failed to load home data" });
  }
}
