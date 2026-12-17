import { sql, type SQL } from "drizzle-orm";
import { db } from "../config/db.js";
import { AppError } from "../utils/AppError.js";
import {
  parseDateFilterBoundary,
  indiaDateString,
} from "../utils/dateFilters.js";
import { sellerScope, type OperationsScope } from "./operations.js";
import { uuid } from "./operationsValidation.js";

export function portalStageExpression(status: SQL, awb: SQL) {
  return sql`CASE
   WHEN ${status} IN ('draft','ready_to_ship') OR (${awb} IS NULL AND ${status} IN ('created','processing')) THEN 'new'
   WHEN ${status} IN ('created','processing','booked','pickup_initiated') THEN 'pickup'
   WHEN ${status} IN ('shipped','in_transit') THEN 'transit'
   WHEN ${status}='out_for_delivery' THEN 'out'
   WHEN ${status} IN ('rto_initiated','rto_in_transit','rto_delivered') THEN 'rto'
   ELSE ${status} END`;
}
export const portalStage = portalStageExpression(
  sql.raw("o.status"),
  sql.raw("o.awb"),
);

export async function portalSellerIds(
  scope: OperationsScope,
  filters: Record<string, any>,
  database = db,
) {
  let ids = scope.sellerIds;
  if (filters.staffId) {
    const staffId = uuid(filters.staffId);
    if (ids !== null && staffId !== scope.actorId)
      throw new AppError(403, "Staff filter is outside your access");
    const staff = (
      await database.execute(
        sql`SELECT assigned_seller_ids FROM users WHERE id=${staffId} AND role='admin' AND is_active=true`,
      )
    ).rows[0];
    if (!staff) throw new AppError(400, "Choose an active staff member");
    const assigned = (staff.assigned_seller_ids as string[]) ?? [];
    const team = assigned.length
      ? (
          await database.execute(
            sql`SELECT id FROM users WHERE parent_user_id IN (${sql.join(
              assigned.map((id) => sql`${id}::uuid`),
              sql`,`,
            )})`,
          )
        ).rows.map((r) => String(r.id))
      : [];
    const expanded = [...new Set([...assigned, ...team])];
    ids = ids === null ? expanded : expanded.filter((id) => ids!.includes(id));
  }
  if (filters.userId) {
    const id = uuid(filters.userId);
    if (ids !== null && !ids.includes(id))
      throw new AppError(403, "Seller filter is outside your access");
    ids = [id];
  }
  return ids;
}
export async function portalDashboard(
  scope: OperationsScope,
  filters: Record<string, any>,
  database = db,
  now = new Date(),
) {
  const ids = await portalSellerIds(scope, filters, database);
  const today = indiaDateString(now);
  const from = filters.from ?? today,
    to = filters.to ?? today;
  const start = parseDateFilterBoundary(from, "start"),
    end = parseDateFilterBoundary(to, "end");
  if (!start || !end || end < start)
    throw new AppError(400, "Choose a valid date range");
  const owner = (column: string) => sellerScope(ids, column);
  const period = (column: string): SQL =>
    sql`${sql.raw(column)}>=${start} AND ${sql.raw(column)}<=${end}`;
  const orderWhere = sql`o.deleted_at IS NULL AND ${owner("o.user_id")} AND ${period("o.created_at")}`;
  const rows = async (query: SQL) => (await database.execute(query)).rows;
  const [
    stages,
    couriers,
    trends,
    pipeline,
    risk,
    accounts,
    recharge,
    clients,
    tickets,
    cod,
    lastPayout,
    upcoming,
    recent,
    staffOptions,
    ndr,
  ] = await Promise.all([
    rows(
      sql`SELECT ${portalStage} AS stage,count(*)::int AS count FROM orders o WHERE ${orderWhere} GROUP BY 1`,
    ),
    rows(
      sql`SELECT coalesce(c.name,o.service_provider,'Unassigned') AS courier,${portalStage} AS stage,count(*)::int AS count FROM orders o LEFT JOIN couriers c ON c.id=o.courier_id WHERE ${orderWhere} GROUP BY 1,2 ORDER BY 1`,
    ),
    rows(
      sql`SELECT (o.created_at AT TIME ZONE 'Asia/Kolkata')::date AS date,count(*)::int AS orders FROM orders o WHERE ${orderWhere} GROUP BY 1 ORDER BY 1`,
    ),
    rows(
      sql`SELECT u.id,coalesce(u.business_name,u.name,u.email,u.seller_code) AS name,u.seller_code AS code,count(*)::int AS total,count(*) FILTER(WHERE ${portalStage}='new')::int AS ready,count(*) FILTER(WHERE ${portalStage}='pickup')::int AS pickup,count(*) FILTER(WHERE ${portalStage}='transit')::int AS transit,count(*) FILTER(WHERE ${portalStage}='out')::int AS out,count(*) FILTER(WHERE ${portalStage}='delivered')::int AS delivered,count(*) FILTER(WHERE ${portalStage}='rto')::int AS rto FROM orders o JOIN users u ON u.id=o.user_id WHERE ${orderWhere} GROUP BY u.id ORDER BY total DESC,u.id LIMIT 10`,
    ),
    rows(
      sql`SELECT o.delivery_address->>'pincode' AS pincode,count(*)::int AS orders,count(*) FILTER(WHERE ${portalStage}='rto')::int AS rto FROM orders o WHERE ${orderWhere} AND o.delivery_address->>'pincode' IS NOT NULL GROUP BY 1 HAVING count(*) FILTER(WHERE ${portalStage}='rto')>0 ORDER BY count(*) FILTER(WHERE ${portalStage}='rto')::numeric/count(*) DESC,count(*) DESC LIMIT 50`,
    ),
    rows(
      sql`SELECT coalesce(sum(w.balance),0) AS balance FROM wallets w JOIN users u ON u.id=w.user_id WHERE u.role='user' AND ${owner("w.user_id")}`,
    ),
    rows(
      sql`SELECT coalesce(sum(t.amount),0) AS amount,count(*)::int AS count FROM wallet_transactions t JOIN wallets w ON w.id=t.wallet_id WHERE t.type='credit' AND t.reason IN ('Wallet recharge via Razorpay','Wallet recharge via bank transfer','Wallet recharge via UPI') AND ${owner("w.user_id")} AND (t.created_at AT TIME ZONE 'Asia/Kolkata')::date=${today}::date`,
    ),
    rows(
      sql`SELECT count(*) FILTER(WHERE u.is_active)::int AS active,count(*) FILTER(WHERE NOT u.onboarding_complete)::int AS pending,(SELECT count(*)::int FROM kyc_documents k WHERE k.status='pending' AND ${owner("k.user_id")}) AS kyc FROM users u WHERE u.role='user' AND ${owner("u.id")}`,
    ),
    rows(
      sql`SELECT count(*)::int AS total,count(*) FILTER(WHERE t.status NOT IN ('closed','resolved'))::int AS open,count(*) FILTER(WHERE t.status IN ('closed','resolved'))::int AS closed FROM support_tickets t WHERE ${owner("t.user_id")}`,
    ),
    rows(
      sql`SELECT coalesce(sum(r.cod_amount),0) AS total,coalesce(sum(r.remittable_amount) FILTER(WHERE r.status IN ('pending','in_transit','on_hold')),0) AS pending FROM cod_remittances r WHERE ${owner("r.user_id")}`,
    ),
    rows(
      sql`SELECT b.remittance_date AS date,b.remitted_amount AS amount FROM cod_remittance_batches b WHERE b.status='remitted' AND ${owner("b.user_id")} ORDER BY b.remittance_date DESC NULLS LAST,b.id LIMIT 1`,
    ),
    rows(
      sql`SELECT b.expected_date AS date,coalesce(sum(b.cod_available-b.deductions),0) AS amount FROM cod_remittance_batches b WHERE b.status='upcoming' AND ${owner("b.user_id")} GROUP BY b.expected_date ORDER BY b.expected_date NULLS LAST LIMIT 1`,
    ),
    rows(
      sql`SELECT b.id,b.batch_number AS reference,b.remitted_amount AS amount,b.remittance_date AS date FROM cod_remittance_batches b WHERE b.status='remitted' AND ${owner("b.user_id")} ORDER BY b.remittance_date DESC NULLS LAST,b.id LIMIT 5`,
    ),
    scope.sellerIds === null
      ? rows(
          sql`SELECT id,name,email FROM users WHERE role='admin' AND is_active=true ORDER BY name`,
        )
      : Promise.resolve([]),
    rows(
      sql`SELECT count(DISTINCT n.order_id)::int AS total,count(DISTINCT n.order_id) FILTER(WHERE o.status IN ('delivered','rto_delivered'))::int AS resolved,count(DISTINCT n.order_id) FILTER(WHERE o.status NOT IN ('delivered','rto_delivered'))::int AS pending FROM ndr_events n JOIN orders o ON o.id=n.order_id WHERE ${orderWhere}`,
    ),
  ]);
  const numberRow = (value: Record<string, any> = {}) =>
    Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, Number(v ?? 0)]),
    );
  const counts = Object.fromEntries(
    stages.map((r) => [String(r.stage), Number(r.count)]),
  );
  return {
    from,
    to,
    stages: counts,
    total: stages.reduce((n, r) => n + Number(r.count), 0),
    couriers,
    trends,
    pipeline,
    risk,
    wallet: Number(accounts[0]?.balance ?? 0),
    recharge: numberRow(recharge[0]),
    clients: numberRow(clients[0]),
    tickets: numberRow(tickets[0]),
    cod: numberRow(cod[0]),
    lastPayout: lastPayout[0] ?? null,
    upcoming: upcoming[0] ?? null,
    recent,
    staffOptions,
    ndr: numberRow(ndr[0]),
  };
}
