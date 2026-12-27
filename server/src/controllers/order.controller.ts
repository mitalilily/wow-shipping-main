import type { Request, Response } from "express";
import { and, asc, count, desc, eq, gte, ilike, inArray, lte, or, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders, couriers, orderNotDeleted } from "../db/schema.js";
import { unbookedOrder } from "../services/orderConfirmation.js";
import { pendingLabelDownload } from "../utils/labelDownloadFilters.js";
import { orderStatusFilter, ORDER_FILTER_STATUSES, normalizedTrackingStatus } from "../utils/orderStatusFilters.js";
import { createOrder, type CreateOrderInput } from "../services/orderCreation.js";
import {
  createDraftOrder,
  updateDraftOrder,
  deleteDraftOrder,
  bulkDeleteDrafts,
  bulkCreateDraftOrders,
  mergeDraftOrders,
  cloneOrderToDraft,
  type DraftOrderInput,
} from "../services/orderDraft.js";
import { bulkCreateB2COrders, bulkCreateB2BOrders } from "../services/bulkOrderCreation.js";
import {
  rateDrafts,
  selectPriorityDraftCouriers,
  shipDrafts,
  type ShipDraftItem,
  type PickupOptions,
} from "../services/draftShipping.js";
import { bulkManifestOrders } from "../services/bulkManifest.js";
import { parseSortParams } from "../utils/parseQuery.js";
import { serializeOrder } from "../utils/orderSerializer.js";
import { getCourierDisplayMap } from "../services/courier.js";
import { effectiveOrderCreatedAt } from "../utils/orderSort.js";
import { parseDateFilterBoundary } from "../utils/dateFilters.js";
import logger from "../config/logger.js";

const TAG = "[OrderController]";
const ORDER_SORT_FIELDS = ["createdAt", "orderAmount", "rate.totalCharge", "status"];

type OrderRow = typeof orders.$inferSelect;

function optionalString(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  return text ? text : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : undefined;
}

function requiredNumber(value: unknown, fallback: number): number {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function normalizeProductsForOrder(products: unknown) {
  if (!Array.isArray(products)) return products;

  return products.map((product) => {
    if (!product || typeof product !== "object") {
      return { name: "", unitPrice: 0, quantity: 1 };
    }

    const row = { ...(product as Record<string, unknown>) };
    row.name = optionalString(row.name) ?? "";
    row.unitPrice = requiredNumber(row.unitPrice, 0);
    row.quantity = Math.max(1, Math.trunc(requiredNumber(row.quantity, 1)));

    for (const key of ["description", "sku", "size", "color", "variantTitle", "variantId", "productId", "hsn"]) {
      const value = optionalString(row[key]);
      if (value === undefined) {
        delete row[key];
      } else {
        row[key] = value;
      }
    }

    const taxRate = optionalNumber(row.taxRate);
    if (taxRate === undefined) {
      delete row.taxRate;
    } else {
      row.taxRate = taxRate;
    }

    if (Array.isArray(row.variantOptions)) {
      const variantOptions = row.variantOptions
        .map(optionalString)
        .filter((value): value is string => Boolean(value));
      if (variantOptions.length > 0) {
        row.variantOptions = variantOptions;
      } else {
        delete row.variantOptions;
      }
    }

    if (Array.isArray(row.properties)) {
      const properties = row.properties
        .map((property) => {
          const prop = property && typeof property === "object" ? property as Record<string, unknown> : {};
          return {
            name: optionalString(prop.name) ?? "",
            value: optionalString(prop.value) ?? "",
          };
        })
        .filter((property) => property.name || property.value);
      if (properties.length > 0) {
        row.properties = properties;
      } else {
        delete row.properties;
      }
    }

    return row;
  });
}

/**
 * Serialize a single order with its courier's display name + brand mark.
 *
 * The list/detail endpoints already do this; create/ship/draft responses used
 * to skip it, which left `courierName: null` on the payload the seller panel
 * builds its "Order created" toast from — so the toast showed a bare AWB with
 * no courier. Sellers must never see the aggregator slug here, so the name
 * always comes from couriers.name via courierId.
 */
async function serializeOrderWithCourier(order: OrderRow) {
  const display = await getCourierDisplayMap([order.courierId]);
  const courier = order.courierId ? display.get(order.courierId) : undefined;
  return serializeOrder(order, courier?.name ?? null, courier?.logo ?? null);
}

/**
 * Serialize the per-row results of a bulk create, resolving every courier in a
 * single lookup. Rows that failed carry no order and pass through untouched.
 */
async function serializeBulkResults<T extends { order?: OrderRow | null }>(results: T[]) {
  const display = await getCourierDisplayMap(
    results.map((r) => r.order?.courierId ?? null),
  );
  return results.map((r) => {
    if (!r.order) return r;
    const courier = r.order.courierId ? display.get(r.order.courierId) : undefined;
    return { ...r, order: serializeOrder(r.order, courier?.name ?? null, courier?.logo ?? null) };
  });
}

export async function handleCreateOrder(req: Request, res: Response) {
  const order = await createOrder({
    userId: req.userId!,
    orderId: req.body.orderId,
    orderDate: req.body.orderDate,
    orderType: req.body.orderType,
    paymentType: req.body.paymentType,
    buyerName: req.body.buyerName,
    buyerPhone: req.body.buyerPhone,
    buyerEmail: req.body.buyerEmail,
    address: req.body.address,
    address2: req.body.address2,
    city: req.body.city,
    state: req.body.state,
    pincode: req.body.pincode,
    weight: Number(req.body.weight),
    length: Number(req.body.length),
    breadth: Number(req.body.breadth),
    height: Number(req.body.height),
    chargeableWeight: Number(req.body.chargeableWeight),
    products: normalizeProductsForOrder(req.body.products) as CreateOrderInput["products"],
    orderAmount: Number(req.body.orderAmount),
    codAmount: Number(req.body.codAmount),
    courierId: req.body.courierId,
    pickupAddressId: req.body.pickupAddressId,
    preferredPickupDate: req.body.preferredPickupDate,
    preferredPickupTime: req.body.preferredPickupTime,
    rate: req.body.rate,

    // B2B-specific fields
    ...(req.body.orderType === "B2B" && {
      companyName: req.body.companyName,
      companyGst: req.body.companyGst,
      packages: req.body.packages,
      invoices: req.body.invoices,
      chargesBreakdown: req.body.chargesBreakdown,
    }),
  });

  logger.info(`${TAG} Order created — ${order.id} (AWB: ${order.awb})`);
  res.status(201).json({ success: true, order: await serializeOrderWithCourier(order) });
}

// ── Draft orders ──

/** Map a raw request body into a DraftOrderInput (numbers coerced, blanks tolerated). */
export function toDraftOrderInput(body: Record<string, unknown>, userId: string): DraftOrderInput {
  const num = (v: unknown): number | undefined =>
    v === undefined || v === null || v === "" ? undefined : Number(v);
  return {
    userId,
    bookingStaffId: body.bookingStaffId as string | undefined,
    invoiceNumber: typeof body.invoiceNumber === 'string' ? body.invoiceNumber.trim().slice(0,32) : undefined,
    orderId: body.orderId as string,
    orderType: (body.orderType as "B2B" | "B2C") ?? "B2C",
    orderDate: body.orderDate as string | undefined,
    paymentType: body.paymentType as "prepaid" | "cod" | undefined,
    buyerName: body.buyerName as string | undefined,
    buyerPhone: body.buyerPhone as string | undefined,
    buyerEmail: body.buyerEmail as string | undefined,
    address: body.address as string | undefined,
    address2: body.address2 as string | undefined,
    city: body.city as string | undefined,
    state: body.state as string | undefined,
    pincode: body.pincode as string | undefined,
    weight: num(body.weight),
    length: num(body.length),
    breadth: num(body.breadth),
    height: num(body.height),
    products: normalizeProductsForOrder(body.products) as DraftOrderInput["products"],
    orderAmount: num(body.orderAmount),
    codAmount: num(body.codAmount),
    discount: num(body.discount),
    pickupAddressId: body.pickupAddressId as string | undefined,
    preferredPickupDate: body.preferredPickupDate as string | undefined,
    preferredPickupTime: body.preferredPickupTime as string | undefined,
    companyName: body.companyName as string | undefined,
    companyGst: body.companyGst as string | undefined,
    packages: body.packages as DraftOrderInput["packages"],
    invoices: body.invoices as DraftOrderInput["invoices"],
  };
}

export async function handleSaveDraft(req: Request, res: Response) {
  const order = await createDraftOrder(toDraftOrderInput(req.body, req.userId!));
  logger.info(`${TAG} Draft saved — ${order.id}`);
  res.status(201).json({ success: true, order: await serializeOrderWithCourier(order) });
}

export async function handleUpdateDraft(req: Request, res: Response) {
  const order = await updateDraftOrder(req.params.id, toDraftOrderInput(req.body, req.userId!));
  res.json({ success: true, order: await serializeOrderWithCourier(order) });
}

/** Promote a saved draft to a booked order (real courier booking + wallet debit). */
export async function handleShipDraft(req: Request, res: Response) {
  const order = await createOrder({
    userId: req.userId!,
    draftId: req.params.id,
    orderId: req.body.orderId,
    orderDate: req.body.orderDate,
    orderType: req.body.orderType,
    paymentType: req.body.paymentType,
    buyerName: req.body.buyerName,
    buyerPhone: req.body.buyerPhone,
    buyerEmail: req.body.buyerEmail,
    address: req.body.address,
    address2: req.body.address2,
    city: req.body.city,
    state: req.body.state,
    pincode: req.body.pincode,
    weight: Number(req.body.weight),
    length: Number(req.body.length),
    breadth: Number(req.body.breadth),
    height: Number(req.body.height),
    chargeableWeight: Number(req.body.chargeableWeight),
    products: normalizeProductsForOrder(req.body.products) as CreateOrderInput["products"],
    orderAmount: Number(req.body.orderAmount),
    codAmount: Number(req.body.codAmount),
    courierId: req.body.courierId,
    pickupAddressId: req.body.pickupAddressId,
    preferredPickupDate: req.body.preferredPickupDate,
    preferredPickupTime: req.body.preferredPickupTime,
    rate: req.body.rate,

    ...(req.body.orderType === "B2B" && {
      companyName: req.body.companyName,
      companyGst: req.body.companyGst,
      packages: req.body.packages,
      invoices: req.body.invoices,
      chargesBreakdown: req.body.chargesBreakdown,
    }),
  });

  logger.info(`${TAG} Draft shipped — ${order.id} (AWB: ${order.awb})`);
  res.status(201).json({ success: true, order: await serializeOrderWithCourier(order) });
}

/**
 * Batch-wide pickup choice, shared by pricing and booking so the address a
 * draft was quoted from is the one it books from.
 */
function pickupOptions(req: Request): PickupOptions {
  return {
    pickupAddressId: (req.body.pickupAddressId as string) || undefined,
    applyPickupToAll: req.body.applyPickupToAll === true,
  };
}

/**
 * POST /orders/draft-rates — serviceable couriers + prices for a set of drafts.
 *
 * The client sends order ids only; origin, destination, weight and value all
 * come off the order row server-side, so the browser can't send a stale or
 * empty pickup pincode and quietly mis-price the batch. Rows that can't be
 * priced come back with a per-row `error` rather than failing the request.
 */
export async function handleDraftRates(req: Request, res: Response) {
  const orderIds = (req.body.orderIds as string[]) ?? [];
  const results = await rateDrafts(orderIds, req.userId!, pickupOptions(req));
  res.json({ success: true, results });
}

/** Fresh quotes with an explicit first-serviceable seller-priority choice per draft. */
export async function handleDraftPrioritySelection(req: Request, res: Response) {
  const orderIds = (req.body.orderIds as string[]) ?? [];
  const results = await selectPriorityDraftCouriers(orderIds, req.userId!, pickupOptions(req));
  res.json({ success: true, results });
}

/**
 * POST /orders/ship-drafts — book a selection of drafts, one chosen courier each.
 *
 * Body: { items: [{ orderId, courierId, chargeableWeight, rate }] }. Partial
 * success is the normal case, so the response is always per-order.
 */
export async function handleShipDrafts(req: Request, res: Response) {
  const items = (req.body.items as ShipDraftItem[]) ?? [];
  const result = await shipDrafts(items, req.userId!, pickupOptions(req));
  logger.info(`${TAG} Bulk ship drafts — ${result.successCount}/${result.total} booked`);
  res.json({
    success: result.failedCount === 0,
    ...result,
    results: await serializeBulkResults(result.results),
  });
}

export async function handleDeleteDraft(req: Request, res: Response) {
  await deleteDraftOrder(req.params.id, req.userId!);
  res.json({ success: true });
}

/**
 * POST /orders/draft/bulk-delete — delete a selection of drafts.
 *
 * Soft delete, so this is recoverable; rows that aren't the user's drafts any
 * more are reported per-row instead of failing the request.
 */
export async function handleBulkDeleteDrafts(req: Request, res: Response) {
  const orderIds = (req.body.orderIds as string[]) ?? [];
  const result = await bulkDeleteDrafts(orderIds, req.userId!);
  res.json({ success: result.failedCount === 0, ...result });
}

export async function handleMergeDrafts(req: Request, res: Response) {
  const orderIds = (req.body.orderIds as string[]) ?? [];
  const result = await mergeDraftOrders(orderIds, req.userId!);
  res.json({
    success: true,
    mergedCount: result.mergedCount,
    sourceOrderIds: result.sourceOrderIds,
    order: await serializeOrderWithCourier(result.order),
  });
}

export async function handleCloneOrderToDraft(req: Request, res: Response) {
  const order = await cloneOrderToDraft(req.params.id, req.userId!);
  res.status(201).json({ success: true, order: await serializeOrderWithCourier(order) });
}

export async function handleBulkSaveDraft(req: Request, res: Response) {
  const userId = req.userId!;
  const rows = (req.body.orders as Array<Record<string, unknown>>).map((r) =>
    toDraftOrderInput(r, userId),
  );
  logger.info(`${TAG} Bulk draft save — userId=${userId}, rows=${rows.length}`);
  const result = await bulkCreateDraftOrders(rows);
  res.status(200).json({ success: result.failedCount === 0, ...result });
}

// Normalise a raw request-body row into CreateOrderInput (numbers coerced).
function toCreateOrderInput(row: Record<string, unknown>): Omit<CreateOrderInput, "userId"> {
  return {
    orderId: row.orderId as string,
    orderDate: row.orderDate as string,
    orderType: row.orderType as "B2B" | "B2C",
    paymentType: row.paymentType as "prepaid" | "cod",
    buyerName: row.buyerName as string,
    buyerPhone: row.buyerPhone as string,
    buyerEmail: row.buyerEmail as string | undefined,
    address: row.address as string,
    address2: row.address2 as string | undefined,
    city: row.city as string,
    state: row.state as string,
    pincode: row.pincode as string,
    weight: Number(row.weight),
    length: Number(row.length),
    breadth: Number(row.breadth),
    height: Number(row.height),
    chargeableWeight: Number(row.chargeableWeight),
    products: normalizeProductsForOrder(row.products) as CreateOrderInput["products"],
    orderAmount: Number(row.orderAmount),
    codAmount: Number(row.codAmount),
    courierId: row.courierId as string,
    pickupAddressId: row.pickupAddressId as string,
    preferredPickupDate: row.preferredPickupDate as string,
    preferredPickupTime: row.preferredPickupTime as string,
    rate: row.rate as CreateOrderInput["rate"],
  };
}

export async function handleBulkCreateB2COrders(req: Request, res: Response) {
  const userId = req.userId!;
  const rows = (req.body.orders as Array<Record<string, unknown>>).map(toCreateOrderInput);
  logger.info(`${TAG} Bulk B2C create — userId=${userId}, rows=${rows.length}`);
  const result = await bulkCreateB2COrders(rows, userId);
  res.status(200).json({
    success: result.failedCount === 0,
    ...result,
    results: await serializeBulkResults(result.results),
  });
}

export async function handleBulkCreateB2BOrders(req: Request, res: Response) {
  const userId = req.userId!;
  const rows = (req.body.orders as Array<Record<string, unknown>>).map((row) => {
    const base = toCreateOrderInput(row);
    // Pull B2B-only fields that toCreateOrderInput doesn't carry.
    return {
      ...base,
      companyName: row.companyName as string | undefined,
      companyGst: row.companyGst as string | undefined,
      packages: row.packages as CreateOrderInput["packages"],
      invoices: row.invoices as CreateOrderInput["invoices"],
      chargesBreakdown: row.chargesBreakdown as CreateOrderInput["chargesBreakdown"],
    };
  });
  logger.info(`${TAG} Bulk B2B create — userId=${userId}, rows=${rows.length}`);
  const result = await bulkCreateB2BOrders(rows, userId);
  res.status(200).json({
    success: result.failedCount === 0,
    ...result,
    results: await serializeBulkResults(result.results),
  });
}

export async function handleBulkManifest(req: Request, res: Response) {
  const userId = req.userId!;
  const orderIds = req.body.orderIds as string[];
  const result = await bulkManifestOrders(orderIds, userId);
  res.json(result);
}

const BULK_TEMPLATE_HEADERS = [
  "orderId",
  "orderDate",
  "paymentType",
  "buyerName",
  "buyerPhone",
  "buyerEmail",
  "address",
  "address2",
  "city",
  "state",
  "pincode",
  "weight_grams",
  "length_cm",
  "breadth_cm",
  "height_cm",
  "productName",
  "productUnitPrice",
  "productQuantity",
  "productHsn",
  "productTaxRate",
  "orderAmount",
  "codAmount",
  "pickupAddressId",
  "courierId",
  "preferredPickupDate",
  "preferredPickupTime",
];

const BULK_TEMPLATE_EXAMPLE = [
  "ORD-1001",
  new Date().toISOString().slice(0, 10),
  "prepaid",
  "Jane Customer",
  "9876543210",
  "jane@example.com",
  "221B Baker Street",
  "",
  "Mumbai",
  "Maharashtra",
  "400001",
  "500",
  "20",
  "15",
  "10",
  "T-Shirt",
  "499",
  "1",
  "61091000",
  "5",
  "499",
  "0",
  "<pickupAddressId>",
  "<courierId>",
  new Date(Date.now() + 86400000).toISOString().slice(0, 10),
  "10:00",
];

export function handleBulkTemplate(_req: Request, res: Response) {
  const csv = [BULK_TEMPLATE_HEADERS.join(","), BULK_TEMPLATE_EXAMPLE.join(",")].join("\n");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="b2c-bulk-upload-template.csv"');
  res.send(csv);
}

export async function handleGetOrders(req: Request, res: Response) {
  const userId = req.userId!;
  const { search, status, orderType, paymentType, dateFrom, dateTo, courier } = req.query;
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));

  // Build filter conditions (list — userId-scoped, deleted drafts excluded)
  const listConditions = [eq(orders.userId, userId), orderNotDeleted];
  const selectedStatus = typeof status === "string" ? status : "";
  if (req.query.draftsOnly === "true") listConditions.push(unbookedOrder);
  const courierClause = typeof courier === "string" && courier.trim()
    ? sql`exists (select 1 from ${couriers} where ${couriers.id} = ${orders.courierId} and coalesce(nullif(${couriers.metaData}->>'displayName',''),${couriers.name}) = ${courier.trim()})`
    : undefined;
  if (courierClause) listConditions.push(courierClause);
  if (orderType && typeof orderType === "string") {
    listConditions.push(eq(orders.orderType, orderType.toLowerCase()));
  }
  if (paymentType && typeof paymentType === "string") {
    listConditions.push(eq(orders.paymentMode, paymentType));
  }
  if (search && typeof search === "string") {
    const q = `%${search.trim()}%`;
    const searchClause = or(
      ilike(orders.orderId, q),
      // Support quotes the system id back at sellers, so it has to be findable
      // from the same box as their own order number.
      ilike(orders.systemOrderId, q),
      ilike(orders.awb, q),
      sql`(${orders.deliveryAddress}->>'contactName') ILIKE ${q}`,
      sql`(${orders.deliveryAddress}->>'city') ILIKE ${q}`,
      sql`(${orders.deliveryAddress}->>'email') ILIKE ${q}`,
      sql`(${orders.deliveryAddress}->>'phone') ILIKE ${q}`,
    );
    if (searchClause) listConditions.push(searchClause as unknown as ReturnType<typeof eq>);
  }
  const statsWhere = and(...listConditions);
  const listWhere = and(statsWhere,orderStatusFilter(selectedStatus,dateFrom,dateTo));

  // Determine sort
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

  const from = parseDateFilterBoundary(dateFrom,"start"), to = parseDateFilterBoundary(dateTo,"end");
  async function readOrders(executor: Pick<typeof db,"select"|"execute">) {
  // Normalize each dated scan once, shared by every tab. Repeating the legacy
  // provider resolver inside 15 correlated count predicates causes costly plans.
  const tabCounts = from || to ? executor.execute(sql`
    WITH order_scope AS MATERIALIZED (
      select orders.id,orders.status,orders.awb,orders.service_provider,orders.created_at,
        orders.awb_assigned_at,orders.delivered_at,orders.cancelled_at,
        jsonb_build_object('sellerConfirmation',orders.metadata->'sellerConfirmation',
          'labelDownloadedAt',orders.metadata->'labelDownloadedAt',
          'statusDateEvidence',orders.metadata->'statusDateEvidence',
          'pickupRequestedAt',orders.metadata->'pickupRequestedAt') AS metadata,
        ${effectiveOrderCreatedAt} AS filter_created_at
      from orders where ${statsWhere}
    ),
    scan_statuses AS MATERIALIZED (
      select e.order_id,array_agg(distinct ${normalizedTrackingStatus}) AS statuses
      from tracking_events e join order_scope orders on orders.id=e.order_id and e.awb is not distinct from orders.awb
      where e.event_timestamp is not null ${from?sql`and e.event_timestamp>=${from}`:sql``} ${to?sql`and e.event_timestamp<=${to}`:sql``}
      group by e.order_id
    )
    select ${sql.join(ORDER_FILTER_STATUSES.map(s=>sql`count(*) filter(where ${orderStatusFilter(s,dateFrom,dateTo,sql`scans.statuses`,sql`orders.filter_created_at`)}) AS ${sql.identifier(s||"total")}`),sql`, `)}
    from order_scope orders left join scan_statuses scans on scans.order_id=orders.id
  `).then(result=>result.rows as Record<string,number>[]) : executor.select(Object.fromEntries(ORDER_FILTER_STATUSES.map(s=>
    [s||"total",sql<number>`count(*) filter(where ${orderStatusFilter(s)})`]))).from(orders).where(statsWhere);

  // Status group-by aggregation
  const queries = [
    tabCounts,
    // Two different numbers that were previously conflated into one called
    // "Revenue": what the seller sold, and what the seller paid us to ship it.
    // The shipping charge is *our* revenue and the seller's cost — labelling it
    // the seller's revenue understated their book by an order of magnitude.
    // Cancelled orders count for neither: the sale did not happen and the
    // freight was refunded to the wallet.
    executor
      .select({
        selectedInTransit: sql<number>`count(*) filter(where ${orders.status} in ('shipped','in_transit','out_for_delivery'))`,
        selectedDelivered: sql<number>`count(*) filter(where ${orders.status}='delivered')`,
        selectedRto: sql<number>`count(*) filter(where ${orders.status} in ('rto_initiated','rto_in_transit','rto_delivered'))`,
        orderValue: sql<number>`coalesce(sum(case when ${orders.status} <> 'cancelled' then ${orders.declaredValue}::numeric else 0 end), 0)`,
        shippingSpend: sql<number>`coalesce(sum(case when ${orders.status} <> 'cancelled' then (${orders.rateSnapshot}->>'totalCharge')::numeric else 0 end), 0)`,
      })
      .from(orders)
      .where(listWhere),
    executor.select({ value: count() }).from(orders).where(listWhere),
    executor
      .select({
        order: orders,
        displayCreatedAt: effectiveOrderCreatedAt.as("display_created_at"),
        labelPending: pendingLabelDownload.as("label_pending"),
      })
      .from(orders)
      .where(listWhere)
      .orderBy(sortFn(sortCol), sortFn(orders.createdAt), sortFn(orders.id))
      .offset((page - 1) * limit)
      .limit(limit),
  ] as const;
  if (executor === db) return Promise.all(queries);
  // A transaction owns one connection: do not enqueue simultaneous pg queries.
  return [await queries[0],await queries[1],await queries[2],await queries[3]] as const;
  }
  const [tabRows,revenueRow,totalRow,rows] = from || to ? await db.transaction(async tx=> {
    // These short interactive aggregates do not benefit from PostgreSQL's
    // multi-second JIT compilation. This setting is transaction-local only.
    await tx.execute(sql`SET LOCAL jit=off`);
    return readOrders(tx);
  },{accessMode:"read only",isolationLevel:"repeatable read"}) : await readOrders(db);

  const stats = {
    ...Object.fromEntries(ORDER_FILTER_STATUSES.map(s=>[s || "total", Number(tabRows[0]?.[s || "total"] ?? 0)])),
    selectedTotal: Number(totalRow[0]?.value ?? 0),
    selectedInTransit: Number(revenueRow[0]?.selectedInTransit ?? 0),
    selectedDelivered: Number(revenueRow[0]?.selectedDelivered ?? 0),
    selectedRto: Number(revenueRow[0]?.selectedRto ?? 0),
    /** Sum of the seller's own order values (excl. cancelled). */
    orderValue: Number(revenueRow[0]?.orderValue ?? 0),
    /** What the seller was charged for shipping those orders (excl. cancelled). */
    shippingSpend: Number(revenueRow[0]?.shippingSpend ?? 0),
  };

  const total = totalRow[0]?.value ?? 0;

  const orderRows = rows.map((row) => row.order);
  const courierDisplay = await getCourierDisplayMap(orderRows.map((r) => r.courierId));
  // Options are seller/type scoped, not restricted to one paginated response.
  const courierOptions = await db.selectDistinct({ name: sql<string>`coalesce(nullif(${couriers.metaData}->>'displayName',''),${couriers.name})` }).from(orders)
    .innerJoin(couriers, eq(orders.courierId, couriers.id))
    .where(and(eq(orders.userId, userId), orderNotDeleted,
      typeof orderType === "string" && orderType ? eq(orders.orderType, orderType.toLowerCase()) : undefined))
    .orderBy(asc(couriers.name));

  res.json({
    success: true,
    orders: rows.map(({ order, displayCreatedAt, labelPending }) => {
      const c = order.courierId ? courierDisplay.get(order.courierId) : undefined;
      return {
        ...serializeOrder({ ...order, labelPending }, c?.name ?? null, c?.logo ?? null),
        createdAt: displayCreatedAt ?? order.createdAt,
      };
    }),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    stats,
    courierOptions: courierOptions.map(row => row.name),
  });
}

export async function handleGetOrderById(req: Request, res: Response) {
  const [row] = await db.select({ order: orders, labelPending: pendingLabelDownload.as("label_pending") })
    .from(orders).where(and(eq(orders.id, req.params.id), eq(orders.userId, req.userId!), orderNotDeleted)).limit(1);
  const order = row?.order;

  if (!order) {
    res.status(404).json({ success: false, error: "Order not found" });
    return;
  }

  const courierDisplay = await getCourierDisplayMap([order.courierId]);
  const courier = order.courierId ? courierDisplay.get(order.courierId) : undefined;
  res.json({
    success: true,
    order: serializeOrder({ ...order, labelPending: row.labelPending }, courier?.name ?? null, courier?.logo ?? null),
  });
}
