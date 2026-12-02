import type { Request, Response } from "express";
import { and, eq, gte, inArray, lte, sql, desc, count } from "drizzle-orm";
import { db } from "../config/db.js";
import {
  orders,
  users,
  kycDocuments,
  bankAccounts,
  codRemittances,
  providerShipmentCosts,
} from "../db/schema.js";
import logger from "../config/logger.js";
import { indiaDateString, parseDateFilterBoundary } from "../utils/dateFilters.js";
import { completedOutcomeRate, netLogisticsRevenue } from "../utils/dashboardMetrics.js";
import { analyticsEligibleOrder } from "../utils/orderAnalytics.js";

const TAG = "[AdminDashboardController]";

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;

function titleCase(s: string): string {
  if (!s) return s;
  return s
    .toLowerCase()
    .split(/\s+/)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/** Matches no seller — used when a staff admin has no assigned sellers yet. */
const NO_SELLER_SENTINEL = "00000000-0000-0000-0000-000000000000";

const FAILED_STATUSES = ["ndr", "rto_initiated", "rto_in_transit", "rto_delivered", "lost"] as const;
const RTO_STATUSES = ["rto_initiated", "rto_in_transit", "rto_delivered"] as const;

/** Money-bearing keys anywhere in the dashboard payload. */
const FINANCIAL_KEYS = new Set([
  "revenue",
  "previousRevenue",
  "totalRevenue",
  "grossRevenue",
  "netRevenue",
  "deliveredRevenue",
  "cancelledRevenue",
  "rtoRevenue",
  "forwardRevenue",
  "codRevenue",
  "otherLogisticRevenue",
  "totalLogisticCost",
  "logisticCost",
  "carrierCost",
  "revenuePerOrder",
  "cost",
  "totalCost",
  "margin",
  "totalMargin",
  "netMargin",
  "marginPercent",
  "codAmount",
  "pendingAmount",
  "amount",
]);

/**
 * Nulls every money figure in the response for staff admins who lack
 * `dashboard.view_financials`. Order counts and operational metrics stay — only
 * the rupee values go. Done server-side so the numbers never reach the browser,
 * rather than merely being hidden by the UI.
 */
function redactFinancials<T>(value: T): T {
  if (Array.isArray(value)) return value.map(redactFinancials) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = FINANCIAL_KEYS.has(k) ? null : redactFinancials(v);
    }
    return out as T;
  }
  return value;
}

/**
 * GET /admin/dashboard — Admin platform-wide analytics.
 */
export async function handleAdminDashboard(req: Request, res: Response) {
  const now = new Date();
  const todayStart = parseDateFilterBoundary(indiaDateString(now), "start")!;

  const requestedFrom = typeof req.query.from === "string" ? req.query.from : undefined;
  const requestedTo = typeof req.query.to === "string" ? req.query.to : undefined;
  const explicitStart = parseDateFilterBoundary(requestedFrom, "start");
  const explicitEnd = parseDateFilterBoundary(requestedTo, "end");
  const validExplicitRange = Boolean(
    explicitStart && explicitEnd && !Number.isNaN(explicitStart.getTime()) && !Number.isNaN(explicitEnd.getTime()) && explicitEnd >= explicitStart,
  );
  const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
  const serviceProvider = typeof req.query.serviceProvider === "string" ? req.query.serviceProvider : undefined;
  const paymentMode = typeof req.query.paymentType === "string" ? req.query.paymentType : undefined;

  const periodStart = validExplicitRange ? explicitStart! : new Date(todayStart);
  const periodDays = validExplicitRange
    ? Math.max(1, Math.ceil((explicitEnd!.getTime() - periodStart.getTime()) / 86400000))
    : days;
  if (!validExplicitRange) periodStart.setUTCDate(periodStart.getUTCDate() - (days - 1));
  const periodEnd = validExplicitRange ? explicitEnd! : now;
  const previousStart = new Date(periodStart.getTime() - periodDays * 86400000);
  const sevenDaysAgo = new Date(todayStart);
  sevenDaysAgo.setUTCDate(sevenDaysAgo.getUTCDate() - 6);

  // Build dynamic conditions with optional filters.
  // Exclude seller drafts (ready_to_ship / legacy draft) — they aren't real
  // shipments (no courier/AWB/rate) and would skew every admin aggregation.
  const baseConditions: ReturnType<typeof eq>[] = [
    analyticsEligibleOrder() as unknown as ReturnType<typeof eq>,
  ];
  if (serviceProvider) baseConditions.push(eq(orders.serviceProvider, serviceProvider));
  if (paymentMode) baseConditions.push(eq(orders.paymentMode, paymentMode));

  // Staff admins only see the sellers assigned to them (superadmin → null, no
  // filter). An unassigned staff admin matches nothing rather than everything.
  const scopeIds = req.adminScope?.scopeIds() ?? null;
  const sellerScoped = scopeIds !== null;
  const scopedIdList = sellerScoped && scopeIds.length > 0 ? scopeIds : [NO_SELLER_SENTINEL];
  if (sellerScoped) baseConditions.push(inArray(orders.userId, scopedIdList));

  /** Restricts a non-orders query to the in-scope sellers. */
  const scopeUser = (column: Parameters<typeof inArray>[0]) =>
    sellerScoped ? inArray(column, scopedIdList) : undefined;

  // Dashboard periods are booking periods: an order enters analytics only
  // when its AWB is assigned and the booking debit is recorded.
  const currentWhere = and(
    gte(orders.awbAssignedAt, periodStart),
    lte(orders.awbAssignedAt, periodEnd),
    ...baseConditions,
  );
  const previousWhere = and(
    gte(orders.awbAssignedAt, previousStart),
    sql`${orders.awbAssignedAt} < ${periodStart}`,
    ...baseConditions,
  );
  const sevenDayWhere = and(gte(orders.awbAssignedAt, sevenDaysAgo), ...baseConditions);

  // SQL helpers
  const forwardChargeExpr = sql<number>`coalesce(
    nullif(${orders.rateSnapshot}->>'freightCharge', '')::numeric,
    nullif(${orders.rateSnapshot}->>'forward', '')::numeric,
    nullif(${orders.rateSnapshot}->>'baseFreight', '')::numeric,
    0
  )`;
  const rtoChargeExpr = sql<number>`coalesce(
    nullif(${orders.rateSnapshot}->>'rto', '')::numeric,
    nullif(${orders.rateSnapshot}->>'rtoRate', '')::numeric,
    0
  )`;
  const otherChargeExpr = sql<number>`coalesce(nullif(${orders.rateSnapshot}->>'otherCharges', '')::numeric, 0)`;
  const codChargeExpr = sql<number>`coalesce(nullif(${orders.rateSnapshot}->>'codCharges', '')::numeric, 0)`;
  // This is intentionally a correlated ledger read, not a rate-card fallback.
  // `rateSnapshot` records what WOW Shipping charged the seller; the provider ledger
  // records what Shiprocket itself reported for the same shipment.  Falling back
  // to a seller rate was the reason revenue and cost previously cancelled out.
  const carrierChargeExpr = sql<number>`coalesce((
    select case when ${providerShipmentCosts.availability} = 'available'
      then ${providerShipmentCosts.totalCost} else 0 end
    from ${providerShipmentCosts}
    where ${providerShipmentCosts.orderId} = ${orders.id}
  ), 0)`;
  const billableRtoChargeExpr = sql<number>`case when ${orders.status} in ('rto_initiated','rto_in_transit','rto_delivered') then ${rtoChargeExpr} else 0 end`;
  const grossRevenuePerOrderExpr = sql<number>`case when ${orders.status} = 'cancelled' then 0 else (${forwardChargeExpr} + ${codChargeExpr} + ${billableRtoChargeExpr} + ${otherChargeExpr}) end`;
  const logisticCostPerOrderExpr = sql<number>`case when ${orders.status} = 'cancelled' then 0 else ${carrierChargeExpr} end`;
  const totalRevenueExpr = sql<number>`coalesce(sum(${grossRevenuePerOrderExpr}), 0)`;
  const deliveredCountExpr = sql<number>`sum(case when ${orders.status} = 'delivered' then 1 else 0 end)`;
  const failedCountExpr = sql<number>`sum(case when ${orders.status} in ('ndr','rto_initiated','rto_in_transit','rto_delivered','lost') then 1 else 0 end)`;
  const rtoCountExpr = sql<number>`sum(case when ${orders.status} in ('rto_initiated','rto_in_transit','rto_delivered') then 1 else 0 end)`;
  // Cancelled orders are a revenue *reversal* — the shipment never bills, so its
  // rate must be subtracted from gross to get net revenue (client requirement).
  const cancelledCountExpr = sql<number>`sum(case when ${orders.status} = 'cancelled' then 1 else 0 end)`;
  const cancelledRevenueExpr = sql<number>`coalesce(sum(case when ${orders.status} = 'cancelled' then coalesce(nullif(${orders.metadata}->'cancelledOriginalRateSnapshot'->>'totalCharge', '')::numeric, 0) else 0 end), 0)`;
  const deliveredRevenueExpr = sql<number>`coalesce(sum(case when ${orders.status} = 'delivered' then ${grossRevenuePerOrderExpr} else 0 end), 0)`;
  const rtoRevenueExpr = sql<number>`coalesce(sum(${billableRtoChargeExpr}), 0)`;
  // Use pickedUpAt as the available analogue for legacy shippedAt.
  const avgDeliveryDaysExpr = sql<number>`avg(
    case
      when ${orders.deliveredAt} is not null and ${orders.pickedUpAt} is not null
      then extract(epoch from (${orders.deliveredAt} - ${orders.pickedUpAt})) / 86400.0
      else null
    end
  )`;

  try {
    const [
      platformKpisRows,
      previousKpisRows,
      ordersTodayRow,
      activeSellersRow,
      courierInsightsRows,
      dailyTrendRows,
      revenueDataRows,
      sellerInsightsRows,
      failureSpikesRows,
      delayedShipmentsRow,
      ndrPendingRow,
      kycPendingRow,
      bankPendingRow,
      codPendingRow,
      topStatesRows,
      paymentSplitRows,
      statusDistributionRows,
    ] = await Promise.all([
      // 1. Platform KPIs (current period)
      db
        .select({
          totalOrders: count(),
          delivered: deliveredCountExpr,
          rto: rtoCountExpr,
          failed: failedCountExpr,
          totalRevenue: totalRevenueExpr,
          totalLogisticCost: sql<number>`coalesce(sum(${logisticCostPerOrderExpr}), 0)`,
          cancelledCount: cancelledCountExpr,
          cancelledRevenue: cancelledRevenueExpr,
          deliveredRevenue: deliveredRevenueExpr,
          rtoCount: rtoCountExpr,
          rtoRevenue: rtoRevenueExpr,
          avgDeliveryDays: avgDeliveryDaysExpr,
        })
        .from(orders)
        .where(currentWhere),

      // 2. Previous period KPIs (for trend)
      db
        .select({
          totalOrders: count(),
          delivered: deliveredCountExpr,
          rto: rtoCountExpr,
          totalRevenue: totalRevenueExpr,
          totalLogisticCost: sql<number>`coalesce(sum(${logisticCostPerOrderExpr}), 0)`,
          cancelledRevenue: cancelledRevenueExpr,
        })
        .from(orders)
        .where(previousWhere),

      // 3. Orders today
      db
        .select({ value: count() })
        .from(orders)
        .where(and(currentWhere, gte(orders.awbAssignedAt, todayStart))),

      // 4. Sellers represented by orders in the selected period.
      db
        .select({ value: sql<number>`count(distinct ${orders.userId})` })
        .from(orders)
        .where(currentWhere),

      // 5. Courier insights
      db
        .select({
          serviceProvider: orders.serviceProvider,
          totalOrders: count(),
          delivered: deliveredCountExpr,
          rto: rtoCountExpr,
          failed: failedCountExpr,
          revenue: totalRevenueExpr,
          avgDeliveryDays: avgDeliveryDaysExpr,
        })
        .from(orders)
        .where(currentWhere)
        .groupBy(orders.serviceProvider)
        .orderBy(desc(count())),

      // 6. Daily trend
      db
        .select({
          day: sql<string>`to_char(${orders.awbAssignedAt} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')`.as("day"),
          orders: count(),
          delivered: deliveredCountExpr,
          rto: rtoCountExpr,
          revenue: totalRevenueExpr,
        })
        .from(orders)
        .where(currentWhere)
        .groupBy(sql`to_char(${orders.awbAssignedAt} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')`)
        .orderBy(sql`to_char(${orders.awbAssignedAt} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')`),

      // 7. Revenue & margins (by courier)
      db
        .select({
          serviceProvider: orders.serviceProvider,
          revenue: totalRevenueExpr,
          forwardRevenue: sql<number>`coalesce(sum(case when ${orders.status} = 'cancelled' then 0 else ${forwardChargeExpr} end), 0)`,
          codRevenue: sql<number>`coalesce(sum(case when ${orders.status} = 'cancelled' then 0 else ${codChargeExpr} end), 0)`,
          rtoRevenue: sql<number>`coalesce(sum(${billableRtoChargeExpr}), 0)`,
          otherLogisticRevenue: sql<number>`coalesce(sum(case when ${orders.status} = 'cancelled' then 0 else ${otherChargeExpr} end), 0)`,
          carrierCost: sql<number>`coalesce(sum(case when ${orders.status} = 'cancelled' then 0 else ${carrierChargeExpr} end), 0)`,
          rtoCost: sql<number>`coalesce(sum(${billableRtoChargeExpr}), 0)`,
          otherCharges: sql<number>`coalesce(sum(case when ${orders.status} = 'cancelled' then 0 else ${otherChargeExpr} end), 0)`,
          totalLogisticCost: sql<number>`coalesce(sum(${logisticCostPerOrderExpr}), 0)`,
          orderCount: count(),
        })
        .from(orders)
        .where(currentWhere)
        .groupBy(orders.serviceProvider)
        .orderBy(desc(totalRevenueExpr)),

      // 8. Seller insights (top 20 by volume)
      db
        .select({
          userId: orders.userId,
          totalOrders: count(),
          delivered: deliveredCountExpr,
          rto: rtoCountExpr,
          revenue: totalRevenueExpr,
          userName: users.name,
          firstName: users.firstName,
          lastName: users.lastName,
          email: users.email,
          businessName: users.businessName,
        })
        .from(orders)
        .innerJoin(users, eq(users.id, orders.userId))
        .where(currentWhere)
        .groupBy(orders.userId, users.name, users.firstName, users.lastName, users.email, users.businessName)
        .orderBy(desc(count()))
        .limit(20),

      // 9a. Failure spikes (>20% failure rate this week, min 5 orders)
      db
        .select({
          serviceProvider: orders.serviceProvider,
          total: count(),
          failed: failedCountExpr,
          failureRate: sql<number>`(sum(case when ${orders.status} in ('ndr','rto_initiated','rto_in_transit','rto_delivered','lost') then 1 else 0 end) * 100.0) / nullif(count(*), 0)`,
        })
        .from(orders)
        .where(sevenDayWhere)
        .groupBy(orders.serviceProvider)
        .having(
          sql`(sum(case when ${orders.status} in ('ndr','rto_initiated','rto_in_transit','rto_delivered','lost') then 1 else 0 end) * 100.0) / nullif(count(*), 0) > 20 and count(*) >= 5`,
        ),

      // 9b. Delayed shipments — pickedUpAt as the closest analogue to shippedAt
      db
        .select({ value: count() })
        .from(orders)
        .where(
          and(
            inArray(orders.status, ["shipped", "in_transit"]),
            lte(orders.pickedUpAt, new Date(now.getTime() - 5 * 86400000)),
            ...baseConditions,
          ),
        ),

      // 9c. Pending NDR
      db
        .select({ value: count() })
        .from(orders)
        .where(and(eq(orders.status, "ndr"), ...baseConditions)),

      // 10a. KYC pending
      db
        .select({ value: count() })
        .from(kycDocuments)
        .where(and(eq(kycDocuments.status, "pending"), scopeUser(kycDocuments.userId))),

      // 10b. Bank accounts pending
      db
        .select({ value: count() })
        .from(bankAccounts)
        .where(and(eq(bankAccounts.status, "pending"), scopeUser(bankAccounts.userId))),

      // 10c. COD pending
      db
        .select({ value: count() })
        .from(codRemittances)
        .where(and(eq(codRemittances.status, "pending"), scopeUser(codRemittances.userId))),

      // 11. Top states (deliveryAddress.state, normalised)
      db
        .select({
          state: sql<string>`lower(trim(coalesce(${orders.deliveryAddress}->>'state', '')))`.as("state"),
          orders: count(),
          delivered: deliveredCountExpr,
          rto: rtoCountExpr,
          revenue: totalRevenueExpr,
        })
        .from(orders)
        .where(currentWhere)
        .groupBy(sql`lower(trim(coalesce(${orders.deliveryAddress}->>'state', '')))`)
        .having(sql`lower(trim(coalesce(${orders.deliveryAddress}->>'state', ''))) <> ''`)
        .orderBy(desc(count()))
        .limit(10),

      // 12. Payment split
      db
        .select({
          paymentMode: orders.paymentMode,
          orders: count(),
          delivered: deliveredCountExpr,
          revenue: totalRevenueExpr,
          codAmount: sql<number>`coalesce(sum(coalesce(${orders.codAmount}::numeric, 0)), 0)`,
        })
        .from(orders)
        .where(currentWhere)
        .groupBy(orders.paymentMode),

      // 13. Status distribution (full order bifurcation — count + revenue per status)
      db
        .select({ status: orders.status, count: count(), revenue: totalRevenueExpr })
        .from(orders)
        .where(currentWhere)
        .groupBy(orders.status)
        .orderBy(desc(count())),
    ]);

    const ordersToday = Number(ordersTodayRow[0]?.value ?? 0);
    const activeSellers = Number(activeSellersRow[0]?.value ?? 0);
    const delayedCount = Number(delayedShipmentsRow[0]?.value ?? 0);
    const ndrPending = Number(ndrPendingRow[0]?.value ?? 0);
    const kycPending = Number(kycPendingRow[0]?.value ?? 0);
    const bankPending = Number(bankPendingRow[0]?.value ?? 0);
    const codPendingCount = Number(codPendingRow[0]?.value ?? 0);

    // ── Process platform KPIs ──
    const curr = platformKpisRows[0] ?? { totalOrders: 0, delivered: 0, rto: 0, failed: 0, totalRevenue: 0, totalLogisticCost: 0, avgDeliveryDays: null };
    const prev = previousKpisRows[0] ?? { totalOrders: 0, delivered: 0, rto: 0, totalRevenue: 0, totalLogisticCost: 0 };
    const currTotal = Number(curr.totalOrders ?? 0);
    const currDelivered = Number(curr.delivered ?? 0);
    // Cancelled shipments already contribute zero to revenue and cost. Final
    // net revenue is gross logistics revenue minus total logistics cost.
    const grossRevenue = Number(curr.totalRevenue ?? 0);
    const totalLogisticCost = Number(curr.totalLogisticCost ?? 0);
    const cancelledCount = Number((curr as { cancelledCount?: number }).cancelledCount ?? 0);
    const cancelledRevenue = Number((curr as { cancelledRevenue?: number }).cancelledRevenue ?? 0);
    const deliveredRevenue = Number((curr as { deliveredRevenue?: number }).deliveredRevenue ?? 0);
    const rtoCount = Number((curr as { rtoCount?: number }).rtoCount ?? 0);
    const rtoRevenue = Number((curr as { rtoRevenue?: number }).rtoRevenue ?? 0);
    const currRevenue = netLogisticsRevenue(grossRevenue, totalLogisticCost);
    const currAvgDeliveryDays = curr.avgDeliveryDays !== null && curr.avgDeliveryDays !== undefined ? Number(curr.avgDeliveryDays) : null;
    const prevTotal = Number(prev.totalOrders ?? 0);
    const prevDelivered = Number(prev.delivered ?? 0);
    const prevRto = Number(prev.rto ?? 0);
    const prevRevenue = netLogisticsRevenue(
      Number(prev.totalRevenue ?? 0),
      Number(prev.totalLogisticCost ?? 0),
    );
    const currDeliveryRate = completedOutcomeRate(currDelivered, rtoCount);
    const prevDeliveryRate = completedOutcomeRate(prevDelivered, prevRto);

    // ── Process courier insights ──
    const couriers = courierInsightsRows.map((c) => {
      const t = Number(c.totalOrders);
      const d = Number(c.delivered);
      const r = Number(c.rto);
      const f = Number(c.failed);
      const avg = c.avgDeliveryDays !== null && c.avgDeliveryDays !== undefined ? Number(c.avgDeliveryDays) : null;
      return {
        courier: c.serviceProvider as string,
        totalOrders: t,
        delivered: d,
        failed: f,
        successRate: round1(completedOutcomeRate(d, r)),
        failureRate: round1(t ? (f / t) * 100 : 0),
        revenue: round2(Number(c.revenue ?? 0)),
        avgDeliveryDays: avg ? round1(avg) : null,
      };
    });

    // ── Revenue & margins ──
    const margins = revenueDataRows.map((r) => {
      const rev = Number(r.revenue ?? 0);
      const oc = Number(r.orderCount ?? 0);
      const totalCost = Number(r.totalLogisticCost ?? 0);
      const margin = rev - totalCost;
      return {
        courier: r.serviceProvider as string,
        revenue: round2(rev),
        cost: round2(totalCost),
        margin: round2(margin),
        marginPercent: rev ? round1((margin / rev) * 100) : 0,
        orderCount: oc,
        revenuePerOrder: oc ? round2(rev / oc) : 0,
        forwardRevenue: round2(Number(r.forwardRevenue ?? 0)),
        codRevenue: round2(Number(r.codRevenue ?? 0)),
        rtoRevenue: round2(Number(r.rtoRevenue ?? 0)),
        otherLogisticRevenue: round2(Number(r.otherLogisticRevenue ?? 0)),
        carrierCost: round2(Number(r.carrierCost ?? 0)),
        logisticCost: round2(totalCost),
      };
    });

    // ── Seller insights ──
    const formatSeller = (s: typeof sellerInsightsRows[number]) => {
      const totalOrders = Number(s.totalOrders);
      const delivered = Number(s.delivered);
      const rto = Number(s.rto);
      return {
        id: s.userId,
        name:
          s.businessName ||
          s.userName ||
          `${s.firstName || ""} ${s.lastName || ""}`.trim(),
        email: s.email,
        totalOrders,
        delivered,
        rto,
        revenue: round2(Number(s.revenue ?? 0)),
        rtoRate: totalOrders ? round1((rto / totalOrders) * 100) : 0,
      };
    };

    const topSellers = sellerInsightsRows.slice(0, 10).map(formatSeller);
    const highRtoSellers = [...sellerInsightsRows]
      .filter((s) => Number(s.totalOrders) >= 5)
      .sort((a, b) => {
        const ar = Number(a.rto) / Number(a.totalOrders);
        const br = Number(b.rto) / Number(b.totalOrders);
        return br - ar;
      })
      .slice(0, 10)
      .map(formatSeller);

    // ── Payment split ──
    const paymentMap: Record<string, { orders: number; delivered: number; revenue: number; codAmount: number }> = {};
    paymentSplitRows.forEach((p) => {
      if (!p.paymentMode) return;
      paymentMap[p.paymentMode] = {
        orders: Number(p.orders),
        delivered: Number(p.delivered),
        revenue: round2(Number(p.revenue ?? 0)),
        codAmount: round2(Number(p.codAmount ?? 0)),
      };
    });

    // ── Top states ──
    const states = topStatesRows.map((s) => {
      const o = Number(s.orders);
      const d = Number(s.delivered);
      const r = Number(s.rto);
      return {
        state: titleCase(s.state ?? ""),
        orders: o,
        deliveryRate: round1(completedOutcomeRate(d, r)),
        revenue: round2(Number(s.revenue ?? 0)),
      };
    });

    const payload = {
      success: true,
      overview: {
        totalOrders: currTotal,
        previousOrders: prevTotal,
        ordersToday,
        activeSellers,
        revenue: round2(currRevenue),
        previousRevenue: round2(prevRevenue),
        deliveryRate: round1(currDeliveryRate),
        previousDeliveryRate: round1(prevDeliveryRate),
        avgDeliveryDays: currAvgDeliveryDays !== null ? round1(currAvgDeliveryDays) : null,
      },
      courierInsights: couriers,
      trends: dailyTrendRows.map((d) => ({
        date: d.day,
        orders: Number(d.orders),
        delivered: Number(d.delivered),
        rto: Number(d.rto),
        revenue: round2(Number(d.revenue ?? 0)),
      })),
      revenue: {
        margins,
        totalRevenue: margins.reduce((sum, m) => sum + m.revenue, 0),
        totalCost: margins.reduce((sum, m) => sum + m.cost, 0),
        totalMargin: margins.reduce((sum, m) => sum + m.margin, 0),
      },
      // Logistics revenue breakdown. RTO charges are revenue and logistics
      // cost is deducted once to produce final net revenue.
      salesBreakdown: (() => {
        const totalCost = margins.reduce((sum, m) => sum + m.cost, 0);
        const netRevenue = round2(currRevenue);
        return {
          totalOrders: currTotal,
          grossRevenue: round2(grossRevenue),
          deliveredRevenue: round2(deliveredRevenue),
          cancelledOrders: cancelledCount,
          cancelledRevenue: round2(cancelledRevenue),
          rtoOrders: rtoCount,
          rtoRevenue: round2(rtoRevenue),
          netRevenue,
          totalCost: round2(totalCost),
          netMargin: netRevenue,
          forwardRevenue: round2(margins.reduce((sum, m) => sum + (m.forwardRevenue ?? 0), 0)),
          codRevenue: round2(margins.reduce((sum, m) => sum + (m.codRevenue ?? 0), 0)),
          otherLogisticRevenue: round2(margins.reduce((sum, m) => sum + (m.otherLogisticRevenue ?? 0), 0)),
        };
      })(),
      sellers: {
        topSellers,
        highRtoSellers,
      },
      alerts: {
        failureSpikes: failureSpikesRows.map((s) => ({
          courier: s.serviceProvider,
          total: Number(s.total),
          failed: Number(s.failed),
          failureRate: round1(Number(s.failureRate ?? 0)),
        })),
        delayedShipments: delayedCount,
        ndrPending,
        totalAlerts: failureSpikesRows.length + (delayedCount > 0 ? 1 : 0) + (ndrPending > 0 ? 1 : 0),
      },
      pendingActions: {
        kycPending,
        bankApprovalsPending: bankPending,
        codRemittancesPending: codPendingCount,
      },
      paymentSplit: {
        prepaid: paymentMap["prepaid"] ?? { orders: 0, delivered: 0, revenue: 0, codAmount: 0 },
        cod: paymentMap["cod"] ?? { orders: 0, delivered: 0, revenue: 0, codAmount: 0 },
      },
      topStates: states,
      statusDistribution: statusDistributionRows.map((s) => ({
        status: s.status,
        count: Number(s.count),
        revenue: round2(Number(s.revenue ?? 0)),
      })),
      /** Lets the panel hide money cards instead of rendering blanks. */
      financialsVisible: true,
    };

    const canSeeFinancials = req.adminScope?.has("dashboard.view_financials") ?? true;
    if (!canSeeFinancials) {
      logger.info(`${TAG} Redacting financials for staff admin ${req.adminScope?.adminId}`);
      res.json({ ...redactFinancials(payload), success: true, financialsVisible: false });
      return;
    }

    res.json(payload);
  } catch (err) {
    logger.error(`${TAG} Admin dashboard failed`, err);
    res.status(500).json({ success: false, error: "Failed to load dashboard" });
  }
}

// keep references used
void FAILED_STATUSES;
void RTO_STATUSES;
