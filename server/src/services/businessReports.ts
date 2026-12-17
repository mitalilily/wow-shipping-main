import { sql, type SQL } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, users } from "../db/schema.js";
import { AppError } from "../utils/AppError.js";
import {
  buildOrderWhere,
  type AdminReportDefinition,
  type ReportFilters,
} from "./reports.service.js";

const fields: Record<string, Array<[string, string]>> = {
  user_wise: [
    ["sellerCode", "Company ID"],
    ["sellerName", "Seller"],
    ["sellerEmail", "Email"],
    ["sellerPhone", "Mobile"],
    ["totalOrders", "Total Orders"],
    ["shippingCharge", "Shipping Charge"],
    ["providerCost", "Aggregator Charge"],
    ["netProfit", "Shipping Margin"],
  ],
  shipping_summary: [
    ["courier", "Courier"],
    ["totalOrders", "All Created"],
    ["inTransit", "In Transit"],
    ["outForDelivery", "Out For Delivery"],
    ["delivered", "Delivered"],
    ["ndr", "NDR"],
    ["returned", "Returned"],
    ["codAmount", "COD Amount"],
  ],
  shipping_charges: [
    ["sellerCode", "Company ID"],
    ["sellerName", "Seller"],
    ["orderId", "Order ID"],
    ["awb", "AWB"],
    ["courier", "Courier"],
    ["status", "Status"],
    ["orderDate", "Order Date"],
    ["deliveryDate", "Delivery Date"],
    ["shippingCharge", "Shipping Charge"],
    ["providerCost", "Aggregator Charge"],
    ["netProfit", "Shipping Margin"],
  ],
  recharge_history: [
    ["sellerCode", "Company ID"],
    ["sellerName", "Seller"],
    ["date", "Date"],
    ["amount", "Amount"],
    ["reference", "Reference"],
    ["status", "Payment Status"],
    ["mode", "Payment Mode"],
  ],
};
const names: Record<string, string> = {
  user_wise: "User Wise Report",
  shipping_summary: "My Shipping Summary",
  shipping_charges: "Shipping Charge Report",
  recharge_history: "Recharge History",
};
export function businessReportDefinitions(): AdminReportDefinition[] {
  return Object.entries(fields).map(([id, columns]) => ({
    id,
    label: names[id],
    description:
      id === "shipping_charges" || id === "user_wise"
        ? "Shipping margin is shown only where carrier costs are available"
        : "Operational report for the selected sellers and dates",
    sourceLabel: "WOW Shipping",
    merchantField: "user_id",
    dateField: "created_at",
    fieldCategories: [
      {
        id: "summary",
        label: names[id],
        description: "Report fields",
        fields: columns.map(([key, label]) => ({ key, label })),
      },
    ],
    presets: [
      {
        id: "all_fields",
        label: "All Fields",
        description: "Export all report fields",
        keys: [],
      },
    ],
  }));
}
export function isBusinessReport(id: string) {
  return Object.hasOwn(fields, id);
}
const charge = sql`coalesce(nullif(orders.rate_snapshot->>'totalCharge','')::numeric,0)`;
const availableCost = sql`CASE WHEN costs.availability='available' THEN costs.total_cost ELSE NULL END`;
function reportScope(filters: ReportFilters, column: string): SQL {
  const clauses: SQL[] = [];
  if (filters.userId)
    clauses.push(sql`${sql.raw(column)}=${filters.userId}::uuid`);
  if (filters.scopedSellerIds !== undefined && filters.scopedSellerIds !== null)
    clauses.push(
      filters.scopedSellerIds.length
        ? sql`${sql.raw(column)} IN (${sql.join(
            filters.scopedSellerIds.map((id) => sql`${id}::uuid`),
            sql`,`,
          )})`
        : sql`false`,
    );
  return clauses.length ? sql.join(clauses, sql` AND `) : sql`true`;
}
export function businessReportQuery(id: string, filters: ReportFilters): SQL {
  if (id === "recharge_history") {
    const date = (column: string) =>
      sql`${filters.from ? sql`AND (${sql.raw(column)} AT TIME ZONE 'Asia/Kolkata')::date>=${filters.from}::date` : sql``} ${filters.to ? sql`AND (${sql.raw(column)} AT TIME ZONE 'Asia/Kolkata')::date<=${filters.to}::date` : sql``}`;
    return sql`SELECT u.seller_code AS "sellerCode",coalesce(u.business_name,u.name,u.email) AS "sellerName",r.created_at AS date,r.amount,r.reference,r.status,CASE r.payment_method WHEN 'upi' THEN 'UPI QR' ELSE 'Bank transfer' END AS mode FROM wowshipping_recharge_requests r JOIN users u ON u.id=r.user_id WHERE ${reportScope(filters, "r.user_id")} ${date("r.created_at")}
      UNION ALL SELECT u.seller_code,coalesce(u.business_name,u.name,u.email),t.created_at,t.amount,coalesce(t.ref,''),'paid','Razorpay' FROM wallet_transactions t JOIN wallets w ON w.id=t.wallet_id JOIN users u ON u.id=w.user_id WHERE t.type='credit' AND t.reason='Wallet recharge via Razorpay' AND ${reportScope(filters, "w.user_id")} ${date("t.created_at")}`;
  }
  const where = buildOrderWhere(null, { ...filters, search: undefined }),
    scope = reportScope(filters, "orders.user_id");
  const joins = sql`FROM ${orders} LEFT JOIN ${users} ON users.id=orders.user_id LEFT JOIN provider_shipment_costs costs ON costs.order_id=orders.id LEFT JOIN couriers c ON c.id=orders.courier_id`;
  if (id === "user_wise")
    return sql`SELECT users.seller_code AS "sellerCode",coalesce(users.business_name,users.name,users.email) AS "sellerName",users.email AS "sellerEmail",users.phone AS "sellerPhone",count(*)::int AS "totalOrders",sum(${charge}) AS "shippingCharge",CASE WHEN count(costs.id) FILTER(WHERE costs.availability='available')=count(*) THEN sum(${availableCost}) END AS "providerCost",CASE WHEN count(costs.id) FILTER(WHERE costs.availability='available')=count(*) THEN sum(${charge})-sum(${availableCost}) END AS "netProfit" ${joins} WHERE ${where} AND ${scope} GROUP BY users.id`;
  if (id === "shipping_summary")
    return sql`SELECT coalesce(c.name,orders.service_provider,'Unassigned') AS courier,count(*)::int AS "totalOrders",count(*) FILTER(WHERE orders.status IN ('shipped','in_transit'))::int AS "inTransit",count(*) FILTER(WHERE orders.status='out_for_delivery')::int AS "outForDelivery",count(*) FILTER(WHERE orders.status='delivered')::int AS delivered,count(*) FILTER(WHERE orders.status='ndr')::int AS ndr,count(*) FILTER(WHERE orders.status IN ('rto_initiated','rto_in_transit','rto_delivered'))::int AS returned,sum(coalesce(orders.cod_amount,0)) AS "codAmount" ${joins} WHERE ${where} AND ${scope} GROUP BY c.name,orders.service_provider`;
  if (id === "shipping_charges")
    return sql`SELECT users.seller_code AS "sellerCode",coalesce(users.business_name,users.name,users.email) AS "sellerName",orders.order_id AS "orderId",orders.awb,coalesce(c.name,orders.service_provider) AS courier,orders.status,orders.created_at AS "orderDate",orders.delivered_at AS "deliveryDate",${charge} AS "shippingCharge",${availableCost} AS "providerCost",${charge}-${availableCost} AS "netProfit" ${joins} WHERE ${where} AND ${scope}`;
  throw new Error("Invalid business report");
}
export async function businessReportRows(
  id: string,
  filters: ReportFilters,
  database = db,
) {
  const rows = (
    await database.execute(
      sql`SELECT * FROM (${businessReportQuery(id, filters)}) report WHERE ${businessReportSearch(filters)} LIMIT 50001`,
    )
  ).rows;
  if (rows.length > 50000)
    throw new AppError(413, "This operational report exceeds 50,000 rows. Narrow the seller or date filters.");
  return rows;
}
export async function businessReportCount(id: string, filters: ReportFilters) {
  const result = await db.execute(
    sql`SELECT count(*)::int AS total FROM (${businessReportQuery(id, filters)}) report WHERE ${businessReportSearch(filters)}`,
  );
  return Number(result.rows[0]?.total ?? 0);
}
export function businessReportSearch(filters: ReportFilters): SQL {
  return filters.search ? sql`to_jsonb(report)::text ILIKE ${'%'+String(filters.search).slice(0,200)+'%'}` : sql`true`;
}
