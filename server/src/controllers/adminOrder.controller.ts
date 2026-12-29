import type { Request, Response } from "express";
import { and, asc, count, desc, eq, ilike, inArray, notInArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, pickupAddresses, users, orderNotDeleted } from "../db/schema.js";
import { parseQuery, QType, parseSortParams } from "../utils/parseQuery.js";
import { serializeOrder } from "../utils/orderSerializer.js";
import { effectiveOrderCreatedAt } from "../utils/orderSort.js";
import { addDateRangeFilters } from "../utils/dateFilters.js";
import { portalStageExpression } from '../services/portalDashboard.js';
import { AppError } from '../utils/AppError.js';
import { getCourierDisplayMap } from '../services/courier.js';

const ORDER_SORT_FIELDS = ["createdAt", "orderAmount", "rate.totalCharge", "status"];

/** Matches no seller — used when a staff admin has no assigned sellers yet. */
const NO_SELLER_SENTINEL = "00000000-0000-0000-0000-000000000000";

export async function handleAdminListOrders(req: Request, res: Response) {
  const { search, status, orderType, paymentType, serviceProvider, userId, page, limit, stage } = parseQuery(req, {
    stage: QType.STRING,
    search: QType.STRING,
    status: QType.STRING,
    orderType: QType.STRING,
    paymentType: QType.STRING,
    serviceProvider: QType.STRING,
    userId: QType.STRING,
    page: QType.NUMBER,
    limit: QType.NUMBER,
  });

  const currentPage = Math.max(1, Math.trunc(page ?? 1));
  const perPage = Math.max(1,Math.min(100,limit ?? 25));

  const conditions: SQL[] = [
    orderNotDeleted as unknown as SQL,
  ];
  // Staff admins see only the sellers assigned to them; superadmin sees all.
  const scopeIds = req.adminScope?.scopeIds() ?? null;
  if (scopeIds) {
    conditions.push(
      inArray(orders.userId, scopeIds.length ? scopeIds : [NO_SELLER_SENTINEL]) as unknown as SQL,
    );
  }
  if (userId) conditions.push(eq(orders.userId, userId));
  // Seller drafts (ready_to_ship / legacy draft) aren't real shipments — hide
  // them from the admin order list unless explicitly filtered for.
  if (orderType) conditions.push(eq(orders.orderType, orderType.toLowerCase()));
  if (paymentType) conditions.push(eq(orders.paymentMode, paymentType));
  if (serviceProvider) conditions.push(eq(orders.serviceProvider, serviceProvider));
  addDateRangeFilters(conditions, effectiveOrderCreatedAt, req.query.dateFrom, req.query.dateTo);
  if (search) {
    const searchClause = or(...search.split(',').map(value=>value.trim()).filter(Boolean).slice(0,50).map(term=>{
      const q = `%${term}%`;
      return or(
      ilike(orders.orderId, q),
      ilike(orders.systemOrderId, q),
      ilike(orders.awb, q),
      sql`(${orders.deliveryAddress}->>'contactName') ILIKE ${q}`,
      sql`(${orders.deliveryAddress}->>'city') ILIKE ${q}`,
      sql`(${orders.deliveryAddress}->>'email') ILIKE ${q}`,
      sql`(${orders.deliveryAddress}->>'phone') ILIKE ${q}`,
      );
    }));
    if (searchClause) conditions.push(searchClause as unknown as ReturnType<typeof eq>);
  }

  const stageExpression = portalStageExpression(sql`${orders.status}`,sql`${orders.awb}`);
  const countsWhere = and(...conditions);
  if (stage && !['all','new','pickup','transit','out','cpc','delivered','ndr','rto','cancelled','lost','damaged'].includes(stage)) throw new AppError(400,'Unknown shipment stage');
  if (stage && stage !== 'all') conditions.push(sql`${stageExpression}=${stage}`);
  else if(status)conditions.push(eq(orders.status,status));
  else if(!stage)conditions.push(notInArray(orders.status,['ready_to_ship','draft']));
  const whereClause = and(...conditions);

  // Sort resolution
  const sort = parseSortParams(req, ORDER_SORT_FIELDS);
  const [sortField, sortDir] = Object.entries(sort)[0] ?? ["createdAt", -1];
  const sortCol =
    sortField === "status"
      ? orders.status
      : sortField === "orderAmount"
        ? orders.declaredValue
        : sortField === "rate.totalCharge"
          ? sql`(${orders.rateSnapshot}->>'totalCharge')::numeric`
          : effectiveOrderCreatedAt;
  const sortFn = sortDir === 1 ? asc : desc;

  // Group-by status counts + total revenue
  const [rows, totalRow, statusRows, revenueRow, stageRows] = await Promise.all([
    db
      .select({
        order: orders,
        pickupAddress: pickupAddresses,
        displayCreatedAt: effectiveOrderCreatedAt.as("display_created_at"),
        user: {
          id: users.id,
          name: users.name,
          email: users.email,
          phone: users.phone,
          businessName: users.businessName,
          sellerCode: users.sellerCode,
        },
      })
      .from(orders)
      .leftJoin(users, eq(users.id, orders.userId))
      .leftJoin(pickupAddresses,eq(pickupAddresses.id,orders.pickupAddressId))
      .where(whereClause)
      .orderBy(sortFn(sortCol), sortFn(orders.createdAt), sortFn(orders.id))
      .offset((currentPage - 1) * perPage)
      .limit(perPage),
    db.select({ value: count() }).from(orders).where(whereClause),
    db
      .select({ status: orders.status, count: count() })
      .from(orders)
      .where(whereClause)
      .groupBy(orders.status),
    db
      .select({
        // A cancelled shipment must never contribute revenue, even if a
        // legacy row still has a non-zero rate snapshot.
        totalRevenue: sql<number>`coalesce(sum(case when ${orders.status} <> 'cancelled' then coalesce((${orders.rateSnapshot}->>'totalCharge')::numeric, 0) else 0 end), 0)`,
      })
      .from(orders)
      .where(whereClause),
    db.select({ stage:stageExpression, count:count() }).from(orders).where(countsWhere).groupBy(stageExpression),
  ]);

  // Reshape rows so the user is nested on the order (mirror old populate behaviour).
  const courierDisplay = await getCourierDisplayMap(rows.map((r) => r.order.courierId));
  const shapedOrders = rows.map((r) => ({
    ...serializeOrder(r.order, courierDisplay.get(r.order.courierId ?? "")?.name, courierDisplay.get(r.order.courierId ?? "")?.logo, "admin"),
    createdAt: r.displayCreatedAt ?? r.order.createdAt,
    user: r.user,
    pickupAddress: r.pickupAddress,
  }));

  const statsByStatus: Record<string, number> = {};
  let totalCount = 0;
  for (const r of statusRows) {
    statsByStatus[r.status] = Number(r.count);
    totalCount += Number(r.count);
  }

  res.json({
    orders: shapedOrders,
    stageCounts: Object.fromEntries(stageRows.map(row=>[String(row.stage),Number(row.count)])),
    pagination: {
      page: currentPage,
      limit: perPage,
      total: totalRow[0]?.value ?? 0,
      totalPages: Math.ceil((totalRow[0]?.value ?? 0) / perPage),
    },
    stats: {
      total: totalCount,
      created: statsByStatus["created"] ?? 0,
      processing: statsByStatus["processing"] ?? 0,
      shipped: statsByStatus["shipped"] ?? 0,
      in_transit: statsByStatus["in_transit"] ?? 0,
      out_for_delivery: statsByStatus["out_for_delivery"] ?? 0,
      delivered: statsByStatus["delivered"] ?? 0,
      rto_initiated: statsByStatus["rto_initiated"] ?? 0,
      rto_delivered: statsByStatus["rto_delivered"] ?? 0,
      cancelled: statsByStatus["cancelled"] ?? 0,
      totalRevenue: Number(revenueRow[0]?.totalRevenue ?? 0),
    },
  });
}

export async function handleAdminGetOrderById(req: Request, res: Response) {
  const rows = await db
    .select({
      order: orders,
      user: {
        id: users.id,
        name: users.name,
        email: users.email,
        phone: users.phone,
        businessName: users.businessName,
        sellerCode: users.sellerCode,
      },
    })
    .from(orders)
    .leftJoin(users, eq(users.id, orders.userId))
    .where(eq(orders.id, req.params.id))
    .limit(1);

  if (rows.length === 0) {
    res.status(404).json({ error: "Order not found" });
    return;
  }

  // A staff admin must not open an order belonging to a seller outside their
  // assignment, even with a direct link.
  req.adminScope?.assertCanAccessSeller(rows[0].order.userId);

  const courierDisplay = await getCourierDisplayMap([rows[0].order.courierId]);
  const courier = courierDisplay.get(rows[0].order.courierId ?? "");
  const order = { ...serializeOrder(rows[0].order, courier?.name, courier?.logo, "admin"), user: rows[0].user };

  // Fetch pickup address
  const pickupAddress = order.pickupAddressId
    ? await db
        .select({
          id: pickupAddresses.id,
          nickname: pickupAddresses.nickname,
          contactName: pickupAddresses.contactName,
          phone: pickupAddresses.phone,
          addressLine1: pickupAddresses.addressLine1,
          addressLine2: pickupAddresses.addressLine2,
          city: pickupAddresses.city,
          state: pickupAddresses.state,
          pincode: pickupAddresses.pincode,
        })
        .from(pickupAddresses)
        .where(eq(pickupAddresses.id, order.pickupAddressId))
        .limit(1)
        .then((r) => r[0] ?? null)
    : null;

  res.json({ order, pickupAddress });
}
