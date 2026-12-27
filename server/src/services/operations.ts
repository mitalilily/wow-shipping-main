import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { db } from "../config/db.js";
import { users, wallets, orders, pickupAddresses } from "../db/schema.js";
import { AppError } from "../utils/AppError.js";
import {
  createWalletTransactionInTransaction,
  TransactionType,
} from "./wallet.js";
import { getWalletRechargeSettings } from "./platformSettings.js";
import { openRechargeReceipt, readReceiptUpload, sealRechargeReceipt } from "./rechargeReceipt.js";
import * as v from "./operationsValidation.js";

export type OperationsScope = { actorId: string; sellerIds: string[] | null };
export type OperationsResource =
  "recipients" | "warehouses" | "pickups" | "enquiries" | "recharges";
const tables = {
  recipients: "wowshipping_recipients",
  warehouses: "pickup_addresses",
  pickups: "wowshipping_pickup_requests",
  enquiries: "wowshipping_contact_enquiries",
  recharges: "wowshipping_recharge_requests",
} as const;
export function resourceName(value: string): OperationsResource {
  if (!Object.hasOwn(tables, value)) throw new AppError(404, "Page not found");
  return value as OperationsResource;
}
export function sellerScope(ids: string[] | null, column = "r.user_id"): SQL {
  if (ids === null) return sql`true`;
  return ids.length
    ? sql`${sql.raw(column)} IN (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`,`,
      )})`
    : sql`false`;
}
export async function assertSeller(
  scope: OperationsScope,
  sellerId: string,
  database: Pick<typeof db, "query"> = db,
) {
  v.uuid(sellerId);
  if (scope.sellerIds !== null && !scope.sellerIds.includes(sellerId))
    throw new AppError(403, "You don't have access to this seller's data");
  const seller = await database.query.users.findFirst({
    where: eq(users.id, sellerId),
    columns: { role: true, isActive: true },
  });
  if (!seller || seller.role !== "user")
    throw new AppError(404, "Seller not found");
  if (!seller.isActive) throw new AppError(409, "This seller is inactive");
}
async function event(
  tx: any,
  scope: OperationsScope,
  resource: string,
  id: string,
  action: string,
  sellerId: string | null,
  details: object = {},
) {
  await tx.execute(
    sql`INSERT INTO wowshipping_operations_events(actor_id,seller_id,resource,resource_id,action,details) VALUES(${scope.actorId},${sellerId},${resource},${id},${action},${JSON.stringify(details)}::jsonb)`,
  );
}
export async function listOperations(
  resource: OperationsResource,
  scope: OperationsScope,
  filters: Record<string, any>,
  database = db,
) {
  if (resource === "enquiries" && scope.sellerIds !== null)
    throw new AppError(403, "Contact enquiries require superadmin access");
  const page = Math.max(
    1,
    Math.min(100000, Math.trunc(Number(filters.page)) || 1),
  );
  const limit = Math.max(
    1,
    Math.min(100, Math.trunc(Number(filters.limit)) || 25),
  );
  const conditions: SQL[] = [
    resource === "enquiries" ? sql`true` : sellerScope(scope.sellerIds),
  ];
  if (resource === 'recipients') conditions.push(sql`r.deleted_at IS NULL`);
  if (filters.id) conditions.push(sql`r.id=${v.uuid(filters.id)}::uuid`);
  if (filters.userId && resource !== "enquiries") {
    v.uuid(filters.userId);
    conditions.push(sql`r.user_id=${filters.userId}::uuid`);
  }
  if (filters.status && resource !== "recipients" && resource !== "warehouses")
    conditions.push(sql`r.status=${String(filters.status)}`);
  if(['recipients','warehouses'].includes(resource)&&['active','inactive'].includes(filters.status))conditions.push(sql`r.is_active=${filters.status==='active'}`);
  if (filters.search) {
    const pattern = `%${String(filters.search).slice(0, 200)}%`;
    const searchable =
      resource === "recipients"
        ? sql`coalesce(r.first_name,'')||' '||coalesce(r.last_name,'')||' '||coalesce(r.phone,'')||' '||coalesce(r.email,'')`
        : resource === "warehouses"
          ? sql`coalesce(r.nickname,'')||' '||coalesce(r.contact_name,'')||' '||coalesce(r.pincode,'')`
          : resource === "enquiries"
            ? sql`coalesce(r.name,'')||' '||coalesce(r.email,'')||' '||coalesce(r.phone,'')||' '||coalesce(r.subject,'')`
            : resource === "recharges"
              ? sql`r.reference`
              : sql`r.reference`;
    conditions.push(sql`(${searchable}) ILIKE ${pattern}`);
  }
  for (const [key, op] of [
    ["from", ">="],
    ["to", "<="],
  ] as const)
    if (filters[key]) {
      const value = String(filters[key]);
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        !Number.isFinite(Date.parse(value))
      )
        throw new AppError(400, "Invalid date filter");
      const column =
        resource === "pickups"
          ? sql`r.pickup_date`
          : sql`(r.created_at AT TIME ZONE 'Asia/Kolkata')::date`;
      conditions.push(sql`${column} ${sql.raw(op)} ${value}::date`);
    }
  const where = sql.join(conditions, sql` AND `),
    table = sql.raw(tables[resource]);
  const join =
    resource === "enquiries" ? sql`` : sql`LEFT JOIN users u ON u.id=r.user_id`;
  const extra =
    resource === "enquiries"
      ? sql``
      : resource === "warehouses"
        ? sql`,coalesce(nullif(u.name,''),nullif(concat_ws(' ',u.first_name,u.last_name),''),u.email,u.seller_code) AS seller_name,u.seller_code`
        : sql`,coalesce(u.business_name,u.name,u.email,u.seller_code) AS seller_name,u.seller_code`;
  const rechargeExtra = resource === "recharges"
    ? sql`, EXISTS(SELECT 1 FROM wowshipping_recharge_receipts p WHERE p.request_id=r.id) AS has_receipt`
    : sql``;
  const pickupJoin = resource === 'warehouses' ? sql`LEFT JOIN wowshipping_warehouse_profiles wp ON wp.warehouse_id=r.id` :
    resource === "pickups"
      ? sql`LEFT JOIN pickup_addresses w ON w.id=r.warehouse_id LEFT JOIN couriers c ON c.id=r.courier_id`
      : sql``;
  const pickupExtra = resource === 'warehouses' ? sql`,coalesce(nullif(wp.company_name,''),nullif(u.business_name,''),'—') AS company_name` :
    resource === "pickups"
      ? sql`,w.nickname AS warehouse_name,w.phone AS warehouse_phone,c.name AS courier_name`
      : sql``;
  const rows = await database.execute(
    sql`SELECT r.* ${extra} ${pickupExtra} ${rechargeExtra} FROM ${table} r ${join} ${pickupJoin} WHERE ${where} ORDER BY r.created_at DESC,r.id DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
  );
  const totals = await database.execute(
    sql`SELECT count(*)::int AS total FROM ${table} r WHERE ${where}`,
  );
  return {
    rows: rows.rows,
    pagination: { page, limit, total: Number(totals.rows[0]?.total ?? 0) },
  };
}
export async function saveRecipient(
  scope: OperationsScope,
  userId: string,
  input: unknown,
  id?: string,
  database = db,
) {
  await assertSeller(scope, userId, database);
  const p = v.recipientInput(input);
  if (id) v.uuid(id);
  return database.transaction(async (tx) => {
    const result = id
      ? await tx.execute(
          sql`UPDATE wowshipping_recipients SET first_name=${p.firstName},last_name=${p.lastName},phone=${p.phone},alternate_phone=${p.alternatePhone},email=${p.email},gst_number=${p.gstNumber},addresses=${JSON.stringify(p.addresses)}::jsonb,is_active=${p.isActive},updated_at=now() WHERE id=${id} AND user_id=${userId} AND deleted_at IS NULL RETURNING *`,
        )
      : await tx.execute(
          sql`INSERT INTO wowshipping_recipients(user_id,first_name,last_name,phone,alternate_phone,email,gst_number,addresses,is_active) VALUES(${userId},${p.firstName},${p.lastName},${p.phone},${p.alternatePhone},${p.email},${p.gstNumber},${JSON.stringify(p.addresses)}::jsonb,${p.isActive}) RETURNING *`,
        );
    const row = result.rows[0];
    if (!row) throw new AppError(404, "Recipient not found");
    await event(
      tx,
      scope,
      "recipients",
      String(row.id),
      id ? "updated" : "created",
      userId,
    );
    return row;
  });
}
export async function submitEnquiry(input: unknown, database = db) {
  const p = v.enquiryInput(input);
  const result = await database.execute(
    sql`INSERT INTO wowshipping_contact_enquiries(name,email,phone,company,monthly_volume,business_model,subject,message) VALUES(${p.name},${p.email},${p.phone},${p.company},${p.monthlyVolume},${p.businessModel},${p.subject},${p.message}) RETURNING id`,
  );
  return { id: result.rows[0].id };
}
export async function reviewEnquiry(
  scope: OperationsScope,
  id: string,
  input: unknown,
  database = db,
) {
  if (scope.sellerIds !== null)
    throw new AppError(403, "Contact enquiries require superadmin access");
  v.uuid(id);
  const p = v.object(input);
  if (!["pending", "accepted", "rejected"].includes(p.status))
    throw new AppError(400, "Invalid enquiry status");
  const note = v.text(p.reviewNote, "Review note", false, 2000);
  return database.transaction(async (tx) => {
    const result = await tx.execute(
      sql`UPDATE wowshipping_contact_enquiries SET status=${p.status},review_note=${note},reviewed_by=${scope.actorId},updated_at=now() WHERE id=${id} RETURNING *`,
    );
    if (!result.rows[0]) throw new AppError(404, "Enquiry not found");
    await event(tx, scope, "enquiries", id, p.status, null);
    return result.rows[0];
  });
}
export async function submitRecharge(
  scope: OperationsScope,
  userId: string,
  input: unknown,
  proof: Express.Multer.File | undefined,
  database = db,
  minimumAmount?: number,
) {
  await assertSeller(scope, userId, database);
  const p = v.rechargeInput(input);
  const minimum =
    minimumAmount ?? (await getWalletRechargeSettings()).minimumAmount;
  if (Number(p.amount) < minimum)
    throw new AppError(400, `Minimum recharge is ₹${minimum}`);
  const receipt = readReceiptUpload(proof);
  const id = randomUUID();
  const sealed = sealRechargeReceipt(id, receipt.bytes);
  return database.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${"wallet-recharge:" + p.referenceKey},0))`);
    const existing = await tx.execute(
      sql`SELECT r.*,proof.digest FROM wowshipping_recharge_requests r LEFT JOIN wowshipping_recharge_receipts proof ON proof.request_id=r.id
      WHERE status IN ('pending','paid') AND regexp_replace(upper(r.reference),'[^A-Z0-9]','','g')=${p.referenceKey}
      ORDER BY (r.status='paid') DESC LIMIT 1`,
    );
    const found = existing.rows[0];
    if (found) {
      const { digest, ...row } = found;
      if (row.user_id === userId && Number(row.amount) === Number(p.amount) &&
        row.payment_method === p.paymentMethod && digest === receipt.digest)
        return { ...row, id: String(row.id), has_receipt: true, replayed: true };
      throw new AppError(409, "This payment reference has already been submitted");
    }
    const result = await tx.execute(
      sql`INSERT INTO wowshipping_recharge_requests(id,user_id,amount,reference,notes,payment_method)
      VALUES(${id},${userId},${p.amount},${p.reference},${p.notes},${p.paymentMethod}) RETURNING *`,
    );
    await tx.execute(sql`INSERT INTO wowshipping_recharge_receipts(request_id,mime,digest,encrypted_data)
      VALUES(${id},${receipt.mime},${receipt.digest},${sealed})`);
    await event(tx, scope, "recharges", id, "submitted", userId, { paymentMethod: p.paymentMethod });
    return { ...result.rows[0], id, has_receipt: true };
  });
}
export async function rechargeReceipt(scope: OperationsScope, id: string, database = db) {
  v.uuid(id);
  const { rows } = await database.execute(sql`SELECT p.mime,p.encrypted_data FROM wowshipping_recharge_receipts p
    JOIN wowshipping_recharge_requests r ON r.id=p.request_id WHERE r.id=${id} AND ${sellerScope(scope.sellerIds)}`);
  const proof = rows[0];
  if (!proof) throw new AppError(404, "Payment receipt not found");
  return { mime: String(proof.mime), bytes: openRechargeReceipt(id, String(proof.encrypted_data)) };
}
export async function cancelRecharge(scope: OperationsScope, id: string, database = db) {
  v.uuid(id);
  return database.transaction(async (tx) => {
    const { rows } = await tx.execute(sql`SELECT * FROM wowshipping_recharge_requests r
      WHERE r.id=${id} AND ${sellerScope(scope.sellerIds)} FOR UPDATE`);
    const row = rows[0];
    if (!row) throw new AppError(404, "Recharge request not found");
    if (row.status === "cancelled") return { ...row, replayed: true };
    if (row.status !== "pending") throw new AppError(409, "Only pending recharge requests can be cancelled");
    const updated = await tx.execute(sql`UPDATE wowshipping_recharge_requests
      SET status='cancelled',updated_at=now() WHERE id=${id} RETURNING *`);
    await event(tx, scope, "recharges", id, "cancelled", String(row.user_id));
    return updated.rows[0];
  });
}
export async function reviewRecharge(
  scope: OperationsScope,
  id: string,
  input: unknown,
  database = db,
) {
  v.uuid(id);
  const p = v.object(input);
  if (!["paid", "rejected"].includes(p.status))
    throw new AppError(400, "Choose Paid or Rejected");
  const note = v.text(
    p.reviewNote,
    "Review note",
    p.status === "rejected",
    2000,
  );
  return database.transaction(async (tx) => {
    const result = await tx.execute(
      sql`SELECT * FROM wowshipping_recharge_requests r WHERE r.id=${id} AND ${sellerScope(scope.sellerIds)} FOR UPDATE`,
    );
    const row = result.rows[0];
    if (!row) throw new AppError(404, "Recharge request not found");
    if (row.status === p.status) return { ...row, replayed: true };
    if (row.status !== "pending")
      throw new AppError(409, "This recharge has already been reviewed");
    let transactionId: string | null = null;
    if (p.status === "paid") {
      if (p.verified !== true)
        throw new AppError(400, "Confirm the received payment against the bank statement before approving");
      const referenceKey = String(row.reference).toUpperCase().replace(/[^A-Z0-9]/g, "");
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${"wallet-recharge:" + referenceKey},0))`);
      const duplicate = await tx.execute(sql`SELECT id FROM wowshipping_recharge_requests
        WHERE status='paid' AND id<>${id} AND regexp_replace(upper(reference),'[^A-Z0-9]','','g')=${referenceKey} LIMIT 1`);
      if (duplicate.rows.length) throw new AppError(409, "This payment reference has already been credited");
      await assertSeller(scope, String(row.user_id), tx);
      const wallet = await tx.query.wallets.findFirst({
        where: eq(wallets.userId, String(row.user_id)),
      });
      if (!wallet) throw new AppError(409, "Seller wallet is not initialized");
      const credit = await createWalletTransactionInTransaction(tx, {
        walletId: wallet.id,
        amount: Number(row.amount),
        type: TransactionType.CREDIT,
        reason: row.payment_method === "upi" ? "Wallet recharge via UPI" : "Wallet recharge via bank transfer",
        ref: id,
        idempotencyKey: `offline_recharge_${id}`,
        meta: {
          adjustedBy: scope.actorId,
          source: "offline_recharge",
          bankReference: row.reference,
          paymentMethod: row.payment_method,
        },
      });
      transactionId = credit.transaction.id;
    }
    const updated = await tx.execute(
      sql`UPDATE wowshipping_recharge_requests SET status=${p.status},review_note=${note},reviewed_by=${scope.actorId},transaction_id=${transactionId},updated_at=now() WHERE id=${id} RETURNING *`,
    );
    await event(tx, scope, "recharges", id, p.status, String(row.user_id), {
      transactionId,
    });
    return updated.rows[0];
  });
}
export async function createPickup(
  scope: OperationsScope,
  userId: string,
  input: unknown,
  database = db,
) {
  await assertSeller(scope, userId, database);
  const p = v.pickupInput(input);
  const warehouse = await database.query.pickupAddresses.findFirst({
    where: and(
      eq(pickupAddresses.id, p.warehouseId),
      eq(pickupAddresses.userId, userId),
      eq(pickupAddresses.isActive, true),
    ),
  });
  if (!warehouse)
    throw new AppError(
      400,
      "Choose an active warehouse belonging to this seller",
    );
  const selected = await database
    .select()
    .from(orders)
    .where(
      and(
        inArray(orders.id, p.orderIds),
        eq(orders.userId, userId),
        eq(orders.pickupAddressId, p.warehouseId),
        eq(orders.courierId, p.courierId),
      ),
    );
  if (
    selected.length !== p.orderIds.length ||
    selected.some(
      (o) =>
        !o.awb ||
        !["created", "processing", "booked", "pickup_initiated"].includes(
          o.status,
        ),
    )
  )
    throw new AppError(
      400,
      "Select booked orders for the same seller, warehouse and courier",
    );
  return database.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pickup:${userId}`},0))`,
    );
    const overlap = await tx.execute(
      sql`SELECT id FROM wowshipping_pickup_requests WHERE user_id=${userId} AND status NOT IN ('cancelled','failed','completed') AND order_ids ?| ARRAY[${sql.join(
        p.orderIds.map((id) => sql`${id}`),
        sql`,`,
      )}] LIMIT 1`,
    );
    if (overlap.rows.length)
      throw new AppError(
        409,
        "A selected order already has an active pickup request",
      );
    const result = await tx.execute(
      sql`INSERT INTO wowshipping_pickup_requests(user_id,warehouse_id,courier_id,reference,package_count,pickup_date,pickup_time,order_ids,created_by) VALUES(${userId},${p.warehouseId},${p.courierId},${`WOWP-${randomUUID().slice(0, 12).toUpperCase()}`},${p.packageCount},${p.pickupDate},${p.pickupTime},${JSON.stringify(p.orderIds)}::jsonb,${scope.actorId}) RETURNING *`,
    );
    await event(
      tx,
      scope,
      "pickups",
      String(result.rows[0].id),
      "created",
      userId,
    );
    return result.rows[0];
  });
}
export async function updatePickup(
  scope: OperationsScope,
  id: string,
  input: unknown,
  database = db,
) {
  v.uuid(id);
  const p = v.object(input);
  if (!["cancelled", "completed"].includes(p.status))
    throw new AppError(400, "Invalid pickup status");
  return database.transaction(async (tx) => {
    const row = (
      await tx.execute(
        sql`SELECT * FROM wowshipping_pickup_requests r WHERE id=${id} AND ${sellerScope(scope.sellerIds)} FOR UPDATE`,
      )
    ).rows[0];
    if (!row) throw new AppError(404, "Pickup request not found");
    if (row.status === p.status) return row;
    const reviewNote = row.status==='partial' ? v.text(p.reviewNote,'Carrier review note',true,1000) : '';
    if (
      (p.status === "cancelled" &&
        !["open", "failed","partial"].includes(String(row.status))) ||
      (p.status === "completed" && !['requested','partial'].includes(String(row.status)))
    )
      throw new AppError(
        409,
        "This pickup cannot be changed to the selected status",
      );
    const result = await tx.execute(
      sql`UPDATE wowshipping_pickup_requests SET status=${p.status},result=result || ${JSON.stringify({reviewNote,reviewedBy:scope.actorId})}::jsonb,updated_at=now() WHERE id=${id} RETURNING *`,
    );
    await event(tx, scope, "pickups", id, p.status, String(row.user_id));
    return result.rows[0];
  });
}
