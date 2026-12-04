import type { Response } from "express";
import { once } from "events";
import { and, asc, desc, eq, gte, lte, inArray, ilike, or, sql, count, type SQL } from "drizzle-orm";
import { db } from "../config/db.js";
import { unbookedOrder, hasSellerConfirmation } from "./orderConfirmation.js";
import { pendingLabelDownload } from "../utils/labelDownloadFilters.js";
import { orderStatusFilter } from "../utils/orderStatusFilters.js";
import { couriers, orders, users, orderNotDeleted } from "../db/schema.js";
import { getCourierNameMap } from "./courier.js";
import { brand } from "../config/brand.js";
import { effectiveOrderCreatedAt } from "../utils/orderSort.js";
import logger from "../config/logger.js";
import { parseDateFilterBoundary } from "../utils/dateFilters.js";
import { formatIstDateTime, istFileDate } from "../utils/istDate.js";
import { businessReportDefinitions, businessReportRows, businessReportCount, isBusinessReport } from "./businessReports.js";

// Order status / payment-type values (inlined from old model).
// NOTE: schema's `orders.status` is a varchar (free-form) and there is no
// `paymentType` column — `paymentMode` is the closest equivalent. These lists
// are still useful for input validation in the report validator.
export const ORDER_STATUSES = [
  "draft",
  "ready_to_ship",
  "created",
  "processing",
  "booked",
  "pickup_initiated",
  "shipped",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "ndr",
  "rto_initiated",
  "rto_in_transit",
  "rto_delivered",
  "cancelled",
  "lost",
] as const;
export const PAYMENT_TYPES = ["prepaid", "cod"] as const;

// ── Constants ──

/** Maximum date range allowed for a single report (6 months) */
export const MAX_DATE_RANGE_DAYS = 186;

/** Hard cap on rows per export to protect the server */
export const MAX_EXPORT_ROWS = 50_000;

/** Cursor batch size for streaming */
const CURSOR_BATCH_SIZE = 1_000;

// ── Field definitions ──

export interface FieldDef {
  key: string;
  label: string;
  /** Dot-path to extract from a lean order row */
  path: string;
  /** Optional formatter */
  format?: (val: unknown) => string;
  /** Optional formatter that needs the full order row. */
  formatRow?: (row: Record<string, unknown>) => string;
}

const fmtDateTime = (val: unknown) => formatIstDateTime(val as Date | string | number | null | undefined);
const fmtCurrency = (val: unknown) => {
  const n = typeof val === "string" ? Number(val) : val;
  return typeof n === "number" && !Number.isNaN(n) ? n.toFixed(2) : "0.00";
};
const fmtBool = (val: unknown) => (val ? "Yes" : "No");

/** Line items are a jsonb array — shapes vary slightly by flow, so read defensively. */
type ReportItem = { name?: string; quantity?: number | string; unitPrice?: number | string; sku?: string };

function itemList(val: unknown): ReportItem[] {
  return Array.isArray(val) ? (val as ReportItem[]) : [];
}

/** Total units on the order — 2 for a single line of quantity 2, not 1. */
const fmtQuantity = (val: unknown) =>
  String(
    itemList(val).reduce((sum, it) => sum + (Number(it?.quantity) || 0), 0),
  );

/** "Sunglasses x 2 | Case x 1" — what those units actually are. */
const fmtItems = (val: unknown) =>
  itemList(val)
    .map((it) => `${(it?.name ?? "Item").toString().trim()} x ${Number(it?.quantity) || 0}`)
    .join(" | ");

/** Sum of unit price × quantity across the line items — the value *of those units*. */
const fmtItemsValue = (val: unknown) =>
  fmtCurrency(
    itemList(val).reduce(
      (sum, it) => sum + (Number(it?.unitPrice) || 0) * (Number(it?.quantity) || 0),
      0,
    ),
  );

const lineItemValue = (it: ReportItem) => (Number(it?.unitPrice) || 0) * (Number(it?.quantity) || 0);

/** Single-item orders stay numeric; multi-item orders show each item's value separately. */
const fmtOrderAmount = (row: Record<string, unknown>) => {
  const items = itemList(row.items);
  if (items.length > 1) {
    return items
      .map((it) => {
        const name = (it?.name ?? "Item").toString().trim() || "Item";
        return `${name}: ${fmtCurrency(lineItemValue(it))}`;
      })
      .join(" | ");
  }
  return fmtCurrency(row.declaredValue);
};

/** For COD, reports must show the total collectable amount, not a per-piece value. */
const fmtCollectableCodAmount = (row: Record<string, unknown>) => {
  if (row.paymentMode !== "cod") return "0.00";
  const codAmount = Number(row.codAmount) || 0;
  return fmtCurrency(codAmount);
};

// Many legacy paths now live inside jsonb columns. The path resolver knows
// nothing about that — we just point at the right top-level key.
export const ALL_FIELDS: FieldDef[] = [
  // Seller / company — who the row belongs to. On an all-sellers export these
  // are the only columns that make the sheet sortable by account; business
  // names are not unique, the code is.
  { key: "sellerCode", label: "Company ID", path: "sellerCode" },
  { key: "sellerCompany", label: "Company Name", path: "sellerCompany" },
  { key: "sellerEmail", label: "Company Email", path: "sellerEmail" },

  // Order details
  { key: "orderId", label: "Seller Order ID", path: "orderId" },
  { key: "systemOrderId", label: "System Order ID", path: "systemOrderId" },
  { key: "orderDate", label: "Order Date", path: "displayCreatedAt", format: fmtDateTime },
  { key: "orderType", label: "Order Type", path: "orderType" },
  { key: "paymentType", label: "Payment Type", path: "paymentMode" },
  { key: "status", label: "Status", path: "status" },
  { key: "awb", label: "AWB Number", path: "awb" },
  { key: "serviceProvider", label: "Courier", path: "courierName" },

  // Delivery address (jsonb)
  { key: "customerName", label: "Customer Name", path: "deliveryAddress.contactName" },
  { key: "customerPhone", label: "Customer Phone", path: "deliveryAddress.phone" },
  { key: "customerEmail", label: "Customer Email", path: "deliveryAddress.email" },
  { key: "deliveryCity", label: "Delivery City", path: "deliveryAddress.city" },
  { key: "deliveryState", label: "Delivery State", path: "deliveryAddress.state" },
  { key: "deliveryPincode", label: "Delivery Pincode", path: "deliveryAddress.pincode" },
  { key: "deliveryAddress1", label: "Address Line 1", path: "deliveryAddress.addressLine1" },
  { key: "deliveryAddress2", label: "Address Line 2", path: "deliveryAddress.addressLine2" },

  // Line items — an order of 2 units must report 2, and the value of those 2.
  { key: "quantity", label: "Total Quantity", path: "items", format: fmtQuantity },
  { key: "items", label: "Items", path: "items", format: fmtItems },
  { key: "itemsValue", label: "Items Value", path: "items", format: fmtItemsValue },

  // Package
  { key: "weight", label: "Weight (g)", path: "weight" },
  { key: "length", label: "Length (cm)", path: "dimensions.length" },
  { key: "breadth", label: "Breadth (cm)", path: "dimensions.breadth" },
  { key: "height", label: "Height (cm)", path: "dimensions.height" },
  { key: "chargeableWeight", label: "Chargeable Weight (g)", path: "metadata.chargeableWeight" },

  // Financial (rateSnapshot jsonb)
  { key: "orderAmount", label: "Order Amount", path: "declaredValue", formatRow: fmtOrderAmount },
  { key: "codAmount", label: "COD Amount", path: "codAmount", formatRow: fmtCollectableCodAmount },
  { key: "forwardCharge", label: "Forward Charge", path: "rateSnapshot.forward", format: fmtCurrency },
  { key: "rtoCharge", label: "RTO Charge", path: "rateSnapshot.rto", format: fmtCurrency },
  { key: "codCharges", label: "COD Charges", path: "rateSnapshot.codCharges", format: fmtCurrency },
  { key: "freightCharge", label: "Freight Charge", path: "rateSnapshot.freightCharge", format: fmtCurrency },
  { key: "otherCharges", label: "Other Charges", path: "rateSnapshot.otherCharges", format: fmtCurrency },
  { key: "totalCharge", label: "Total Charge", path: "rateSnapshot.totalCharge", format: fmtCurrency },
  { key: "zone", label: "Zone", path: "rateSnapshot.zone" },

  // COD tracking (metadata jsonb)
  { key: "codCollected", label: "COD Collected", path: "metadata.codCollected", format: fmtBool },
  { key: "codCollectedAmount", label: "COD Collected Amount", path: "metadata.codCollectedAmount", format: fmtCurrency },

  // RTO tracking (metadata jsonb)
  { key: "rtoStatus", label: "RTO Status", path: "metadata.rtoStatus" },
  { key: "rtoRemarks", label: "RTO Remarks", path: "metadata.rtoRemarks" },

  // NDR (metadata jsonb)
  { key: "ndrReason", label: "NDR Reason", path: "metadata.ndrReason" },

  // Dates
  { key: "createdAt", label: "Created At", path: "createdAt", format: fmtDateTime },
  { key: "awbAssignedAt", label: "AWB Assigned At", path: "awbAssignedAt", format: fmtDateTime },
  { key: "shippedAt", label: "Shipped At", path: "metadata.shippedAt", format: fmtDateTime },
  { key: "deliveredAt", label: "Delivered At", path: "deliveredAt", format: fmtDateTime },
  { key: "cancelledAt", label: "Cancelled At", path: "cancelledAt", format: fmtDateTime },
  { key: "pickupRequestedAt", label: "Pickup Requested At", path: "metadata.pickupRequestedAt", format: fmtDateTime },

  // B2B (metadata jsonb)
  { key: "companyName", label: "Company Name", path: "metadata.companyName" },
  { key: "companyGst", label: "Company GST", path: "metadata.companyGst" },
];

export const FIELD_KEYS = new Set(ALL_FIELDS.map((f) => f.key));

export interface ReportFieldCategory {
  id: string;
  label: string;
  description: string;
  fields: Array<{ key: string; label: string }>;
}

export interface ReportPresetDef {
  id: string;
  label: string;
  description: string;
  keys: string[];
}

export interface AdminReportDefinition {
  id: string;
  label: string;
  description: string;
  sourceLabel: string;
  dateField?: string;
  merchantField?: string;
  fieldCategories: ReportFieldCategory[];
  presets: ReportPresetDef[];
}

const TABLE_REPORT_PREFIX = "table:";

const SENSITIVE_TABLES = new Set([
  "refresh_tokens",
  "otps",
  "store_webhook_events",
  "webhook_deliveries",
]);

const SENSITIVE_COLUMNS = new Set([
  "password_hash",
  "token",
  "credentials",
  "payload",
  "response",
  "raw_payload",
  "secret",
  "code",
]);

const TABLE_LABEL_OVERRIDES: Record<string, string> = {
  users: "Users / Sellers / Team Members",
  pickup_addresses: "Pickup Addresses",
  locations: "Pincode Locations",
  service_providers: "Service Providers",
  courier_brands: "Courier Brands",
  couriers: "Courier Services",
  b2c_zones: "B2C Zones",
  b2c_pricing: "B2C Pricing",
  orders: "Orders Database Table",
  plans: "Plans",
  wallets: "Wallet Balances",
  wallet_transactions: "Wallet Transactions",
  webhooks: "Webhook Subscriptions",
  kyc_documents: "KYC Documents",
  label_settings: "Label Settings",
  tracking_events: "Tracking Scans",
  ndr_events: "NDR Events",
  rto_events: "RTO Events",
  bank_accounts: "Bank / UPI Accounts",
  cod_remittances: "COD Remittances",
  invoice_cod_offsets: "Invoice COD Offsets",
  billing_invoices: "Billing Invoices",
  billing_preferences: "Billing Preferences",
  b2b_zones: "B2B Zones",
  b2b_pincodes: "B2B Pincodes",
  b2b_zone_rates: "B2B Zone Rates",
  b2b_additional_charges: "B2B Additional Charges",
  notifications: "Notifications",
  notification_preferences: "Notification Preferences",
  support_tickets: "Support Tickets",
  blogs: "Blogs",
  admin_role_presets: "Admin Role Presets",
  admin_audit_logs: "Admin Audit Logs",
  store_integrations: "Store Integrations",
  store_orders: "Store Orders",
  store_sync_runs: "Store Sync Runs",
};

const COLUMN_LABEL_OVERRIDES: Record<string, string> = {
  id: "ID",
  user_id: "Seller / User ID",
  order_id: "Order ID",
  awb: "AWB",
  rto_awb: "RTO AWB",
  ndr_reason: "NDR Reason",
  cod_amount: "COD Amount",
  remittance_status: "Remittance Status",
  created_at: "Created At",
  updated_at: "Updated At",
  deleted_at: "Deleted At",
  is_active: "Active",
  is_primary: "Primary",
  email: "Email",
  phone: "Phone",
  business_name: "Business Name",
  seller_code: "Company ID",
  service_provider: "Service Provider",
  courier_id: "Courier ID",
  courier_brand_id: "Courier Brand ID",
  rto_status: "RTO Status",
  ndr_status: "NDR Status",
  status: "Status",
};

interface InformationSchemaColumn {
  table_name: string;
  column_name: string;
  data_type: string;
  ordinal_position: number;
}

function humanizeIdentifier(value: string): string {
  return value
    .replace(/_/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function reportTableLabel(tableName: string): string {
  return TABLE_LABEL_OVERRIDES[tableName] ?? humanizeIdentifier(tableName);
}

function reportColumnLabel(columnName: string): string {
  return COLUMN_LABEL_OVERRIDES[columnName] ?? humanizeIdentifier(columnName);
}

function quoteIdentifier(identifier: string): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(identifier)) {
    throw new Error(`Invalid SQL identifier: ${identifier}`);
  }
  return `"${identifier.replace(/"/g, '""')}"`;
}

function isSensitiveColumn(tableName: string, columnName: string): boolean {
  if (SENSITIVE_COLUMNS.has(columnName)) return true;
  if (tableName === "users" && columnName === "password_hash") return true;
  if (tableName === "store_integrations" && ["access_token", "api_secret", "credentials"].includes(columnName)) return true;
  return false;
}

function pickDateField(columns: InformationSchemaColumn[]): string | undefined {
  const names = new Set(columns.map((column) => column.column_name));
  if (names.has("created_at")) return "created_at";
  if (names.has("updated_at")) return "updated_at";
  if (names.has("date")) return "date";
  return undefined;
}

function pickMerchantField(columns: InformationSchemaColumn[]): string | undefined {
  const names = new Set(columns.map((column) => column.column_name));
  if (names.has("user_id")) return "user_id";
  if (names.has("seller_id")) return "seller_id";
  return undefined;
}

function dbValueToCsv(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return fmtDateTime(value.toISOString());
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function tableReportDefinition(
  tableName: string,
  columns: InformationSchemaColumn[],
): AdminReportDefinition | null {
  if (SENSITIVE_TABLES.has(tableName)) return null;

  const fields = columns
    .filter((column) => !isSensitiveColumn(tableName, column.column_name))
    .map((column) => ({
      key: column.column_name,
      label: reportColumnLabel(column.column_name),
    }));

  if (!fields.length) return null;

  const firstFields = fields.slice(0, 12).map((field) => field.key);
  return {
    id: `${TABLE_REPORT_PREFIX}${tableName}`,
    label: reportTableLabel(tableName),
    description: `Direct database export from ${tableName}`,
    sourceLabel: `Database table: ${tableName}`,
    dateField: pickDateField(columns),
    merchantField: pickMerchantField(columns),
    fieldCategories: [
      {
        id: "table_fields",
        label: "Table Fields",
        description: `${fields.length} downloadable fields`,
        fields,
      },
    ],
    presets: [
      {
        id: "basic",
        label: "Basic Fields",
        description: "Core identifiers and common columns",
        keys: firstFields,
      },
      {
        id: "all_fields",
        label: "All Fields",
        description: "Every safe field in this table",
        keys: [],
      },
    ],
  };
}

export function orderSummaryReportDefinition(): AdminReportDefinition {
  return {
    id: "orders",
    label: "Orders Summary",
    description: "Cross-merchant order, courier, COD, NDR and RTO report",
    sourceLabel: "Operational report",
    dateField: "created_at",
    merchantField: "user_id",
    fieldCategories: FIELD_CATEGORIES_FOR_ADMIN_REPORTS,
    presets: ORDER_REPORT_PRESETS,
  };
}

const FIELD_CATEGORIES_FOR_ADMIN_REPORTS: ReportFieldCategory[] = [
  {
    id: "seller",
    label: "Company / Seller",
    description: "Which account each row belongs to",
    fields: ALL_FIELDS.filter((field) => ["sellerCode", "sellerCompany", "sellerEmail"].includes(field.key))
      .map((field) => ({ key: field.key, label: field.label })),
  },
  {
    id: "order",
    label: "Order Details",
    description: "Basic order information",
    fields: ALL_FIELDS.filter((field) => [
      "orderId", "systemOrderId", "orderDate", "orderType", "paymentType", "status", "awb", "serviceProvider",
    ].includes(field.key)).map((field) => ({ key: field.key, label: field.label })),
  },
  {
    id: "customer",
    label: "Customer & Delivery",
    description: "Customer info and delivery address",
    fields: ALL_FIELDS.filter((field) => [
      "customerName", "customerPhone", "customerEmail", "deliveryCity", "deliveryState", "deliveryPincode", "deliveryAddress1", "deliveryAddress2",
    ].includes(field.key)).map((field) => ({ key: field.key, label: field.label })),
  },
  {
    id: "items",
    label: "Items",
    description: "Units shipped and what they are worth",
    fields: ALL_FIELDS.filter((field) => ["quantity", "items", "itemsValue"].includes(field.key))
      .map((field) => ({ key: field.key, label: field.label })),
  },
  {
    id: "package",
    label: "Package Dimensions",
    description: "Weight and dimensions",
    fields: ALL_FIELDS.filter((field) => ["weight", "length", "breadth", "height", "chargeableWeight"].includes(field.key))
      .map((field) => ({ key: field.key, label: field.label })),
  },
  {
    id: "financial",
    label: "Financial",
    description: "Charges, amounts, and billing",
    fields: ALL_FIELDS.filter((field) => [
      "orderAmount", "codAmount", "forwardCharge", "rtoCharge", "codCharges", "freightCharge", "otherCharges", "totalCharge", "zone",
    ].includes(field.key)).map((field) => ({ key: field.key, label: field.label })),
  },
  {
    id: "cod_rto_ndr",
    label: "COD, RTO & NDR",
    description: "Collection, return, and failed-delivery details",
    fields: ALL_FIELDS.filter((field) => [
      "codCollected", "codCollectedAmount", "rtoStatus", "rtoRemarks", "ndrReason",
    ].includes(field.key)).map((field) => ({ key: field.key, label: field.label })),
  },
  {
    id: "dates",
    label: "Timestamps",
    description: "Key event dates",
    fields: ALL_FIELDS.filter((field) => [
      "createdAt", "awbAssignedAt", "shippedAt", "deliveredAt", "cancelledAt", "pickupRequestedAt",
    ].includes(field.key)).map((field) => ({ key: field.key, label: field.label })),
  },
  {
    id: "b2b",
    label: "B2B",
    description: "Business-to-business fields",
    fields: ALL_FIELDS.filter((field) => ["companyName", "companyGst"].includes(field.key))
      .map((field) => ({ key: field.key, label: field.label })),
  },
];

const ORDER_REPORT_PRESETS: ReportPresetDef[] = [
  {
    id: "platform_overview",
    label: "Platform Overview",
    description: "Cross-merchant order, status, courier and delivery snapshot",
    keys: [
      "sellerCode", "sellerCompany",
      "orderId", "systemOrderId", "orderDate", "status", "orderType", "paymentType",
      "awb", "serviceProvider",
      "deliveryCity", "deliveryState", "deliveryPincode",
      "shippedAt", "deliveredAt",
    ],
  },
  {
    id: "revenue_billing",
    label: "Revenue & Billing",
    description: "All charges, freight, COD, and totals across merchants",
    keys: [
      "sellerCode", "sellerCompany",
      "orderId", "systemOrderId", "orderDate", "status", "paymentType",
      "quantity", "items", "itemsValue",
      "orderAmount", "codAmount",
      "forwardCharge", "rtoCharge", "codCharges",
      "freightCharge", "otherCharges", "totalCharge", "zone",
      "codCollected", "codCollectedAmount",
    ],
  },
  {
    id: "courier_performance",
    label: "Courier Performance",
    description: "Track delivery times, NDR and RTO outcomes by courier",
    keys: [
      "sellerCode", "sellerCompany",
      "orderId", "awb", "serviceProvider", "status",
      "deliveryCity", "deliveryState",
      "createdAt", "shippedAt", "deliveredAt",
      "ndrReason", "rtoStatus",
    ],
  },
  {
    id: "ndr_rto_audit",
    label: "NDR & RTO Audit",
    description: "Failed deliveries and returns for ops review",
    keys: [
      "sellerCode", "sellerCompany",
      "orderId", "orderDate", "status", "awb", "serviceProvider",
      "customerName", "customerPhone",
      "deliveryCity", "deliveryState", "deliveryPincode",
      "ndrReason", "rtoStatus", "rtoRemarks", "rtoCharge",
    ],
  },
  {
    id: "all_fields",
    label: "All Fields",
    description: "Export everything in this report",
    keys: [],
  },
];

export async function getAdminReportDefinitions(): Promise<AdminReportDefinition[]> {
  const result = await db.execute(sql`
    SELECT table_name, column_name, data_type, ordinal_position
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'billing_invoices'
      AND table_name NOT LIKE 'drizzle%'
    ORDER BY table_name, ordinal_position
  `);
  const rows = ((result as unknown as { rows?: InformationSchemaColumn[] }).rows ?? result) as InformationSchemaColumn[];
  const grouped = new Map<string, InformationSchemaColumn[]>();
  for (const row of rows) {
    const list = grouped.get(row.table_name) ?? [];
    list.push(row);
    grouped.set(row.table_name, list);
  }

  const tableReports = Array.from(grouped.entries())
    .map(([tableName, columns]) => tableReportDefinition(tableName, columns))
    .filter((definition): definition is AdminReportDefinition => Boolean(definition))
    .sort((a, b) => a.label.localeCompare(b.label));

  return [orderSummaryReportDefinition(), ...businessReportDefinitions(), ...tableReports];
}

async function findAdminReportDefinition(reportType: string): Promise<AdminReportDefinition | undefined> {
  const definitions = await getAdminReportDefinitions();
  return definitions.find((definition) => definition.id === reportType);
}

function selectedTableFields(definition: AdminReportDefinition, fieldKeys: string[]) {
  const fields = definition.fieldCategories.flatMap((category) => category.fields);
  const fieldsByKey = new Map(fields.map((field) => [field.key, field]));
  return fieldKeys.map((key) => fieldsByKey.get(key)).filter((field): field is { key: string; label: string } => Boolean(field));
}

function reportDateRange(filters: ReportFilters): { from: Date; to: Date } | null {
  if (!filters.from || !filters.to) return null;
  const from = parseDateFilterBoundary(filters.from, "start");
  const to = parseDateFilterBoundary(filters.to, "end");
  return from && to && to >= from ? { from, to } : null;
}

function reportDateColumn(filters: ReportFilters) {
  return filters.dateField === "awbAssignedAt"
    ? sql<Date>`${orders.awbAssignedAt}`
    : effectiveOrderCreatedAt;
}

export async function countAdminReportRows(
  reportType: string,
  filters: ReportFilters,
): Promise<number> {
  if (isBusinessReport(reportType)) return businessReportCount(reportType, filters);
  if (reportType === "orders") return countMatchingOrders(null, filters);

  const definition = await findAdminReportDefinition(reportType);
  if (!definition || !reportType.startsWith(TABLE_REPORT_PREFIX)) {
    throw new Error("Invalid report type");
  }

  const tableName = reportType.slice(TABLE_REPORT_PREFIX.length);
  const conditions: SQL[] = [];
  const dateRange = reportDateRange(filters);
  if (definition.dateField && dateRange) {
    conditions.push(sql`${sql.raw(quoteIdentifier(definition.dateField))} >= ${dateRange.from}`);
    conditions.push(sql`${sql.raw(quoteIdentifier(definition.dateField))} <= ${dateRange.to}`);
  }
  if (definition.merchantField && filters.userId) {
    conditions.push(sql`${sql.raw(quoteIdentifier(definition.merchantField))} = ${filters.userId}`);
  }
  if (definition.merchantField && filters.scopedSellerIds != null) {
    conditions.push(filters.scopedSellerIds.length ? sql`${sql.raw(quoteIdentifier(definition.merchantField))} IN (${sql.join(filters.scopedSellerIds.map(id=>sql`${id}::uuid`),sql`,`)})` : sql`false`);
  }
  const whereClause = conditions.length ? sql`WHERE ${sql.join(conditions, sql` AND `)}` : sql``;
  const result = await db.execute(sql`
    SELECT COUNT(*)::int AS value
    FROM ${sql.raw(quoteIdentifier(tableName))}
    ${whereClause}
  `);
  const rows = ((result as unknown as { rows?: Array<{ value: number }> }).rows ?? result) as Array<{ value: number }>;
  return rows[0]?.value ?? 0;
}

export async function streamAdminReportAsCsv(opts: {
  reportType: string;
  fieldKeys: string[];
  filters: ReportFilters;
  res: Response;
}): Promise<void> {
  const { reportType, fieldKeys, filters, res } = opts;

  if (isBusinessReport(reportType)) {
    const definition = businessReportDefinitions().find(r=>r.id===reportType)!;
    const fields = selectedTableFields(definition,fieldKeys);
    if (!fields.length) throw new Error("At least one valid field is required");
    const rows = await businessReportRows(reportType,filters);
    res.setHeader("Content-Type","text/csv; charset=utf-8");
    res.setHeader("Content-Disposition",`attachment; filename="WOW_${reportType}_${istFileDate()}.csv"`);
    await write(res,"\uFEFF"+fields.map(f=>escapeCsv(f.label)).join(',')+'\n');
    for (const row of rows) await write(res,fields.map(f=>escapeCsv(dbValueToCsv(row[f.key]))).join(',')+'\n');
    res.end();return;
  }

  if (reportType === "orders") {
    await streamOrdersAsCsv({
      userId: null,
      fieldKeys,
      filters,
      res,
      issuedBy: "Admin Console",
    });
    return;
  }

  const definition = await findAdminReportDefinition(reportType);
  if (!definition || !reportType.startsWith(TABLE_REPORT_PREFIX)) {
    throw new Error("Invalid report type");
  }

  const selectedFields = selectedTableFields(definition, fieldKeys);
  if (!selectedFields.length) {
    throw new Error("At least one valid field is required");
  }

  const tableName = reportType.slice(TABLE_REPORT_PREFIX.length);
  const columnsSql = selectedFields.map((field) => quoteIdentifier(field.key)).join(", ");
  const conditions: SQL[] = [];
  const dateRange = reportDateRange(filters);
  if (definition.dateField && dateRange) {
    conditions.push(sql`${sql.raw(quoteIdentifier(definition.dateField))} >= ${dateRange.from}`);
    conditions.push(sql`${sql.raw(quoteIdentifier(definition.dateField))} <= ${dateRange.to}`);
  }
  if (definition.merchantField && filters.userId) {
    conditions.push(sql`${sql.raw(quoteIdentifier(definition.merchantField))} = ${filters.userId}`);
  }
  if (definition.merchantField && filters.scopedSellerIds != null) {
    conditions.push(filters.scopedSellerIds.length ? sql`${sql.raw(quoteIdentifier(definition.merchantField))} IN (${sql.join(filters.scopedSellerIds.map(id=>sql`${id}::uuid`),sql`,`)})` : sql`false`);
  }
  const whereClause = conditions.length ? sql`WHERE ${sql.join(conditions, sql` AND `)}` : sql``;
  const orderColumn = definition.dateField ?? selectedFields[0].key;

  const totalRows = await countAdminReportRows(reportType, filters);
  const fileStamp = istFileDate();
  const safeReportName = definition.label.replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "");

  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${brand.name}_${safeReportName}_${fileStamp}.csv"`,
  );

  await write(res, "ï»¿");
  const letterhead: Array<[string, string]> = [
    [`${brand.legalName} - ${definition.label}`, ""],
    ["Source", definition.sourceLabel],
    ["Issued By", "Admin Console"],
    ["Report Period", filters.from && filters.to ? `${filters.from} to ${filters.to}` : "All Dates"],
    ["Generated At", fmtDateTime(new Date())],
    ["Total Rows", String(totalRows)],
  ];
  for (const [label, value] of letterhead) {
    await write(res, `${escapeCsv(label)},${escapeCsv(value)}\n`);
  }
  await write(res, "\n");
  await write(res, selectedFields.map((field) => escapeCsv(field.label)).join(",") + "\n");

  const result = await db.execute(sql`
    SELECT ${sql.raw(columnsSql)}
    FROM ${sql.raw(quoteIdentifier(tableName))}
    ${whereClause}
    ORDER BY ${sql.raw(quoteIdentifier(orderColumn))} DESC
    LIMIT ${MAX_EXPORT_ROWS}
  `);
  const rows = ((result as unknown as { rows?: Record<string, unknown>[] }).rows ?? result) as Record<string, unknown>[];
  for (const row of rows) {
    const cells = selectedFields.map((field) => escapeCsv(dbValueToCsv(row[field.key])));
    await write(res, cells.join(",") + "\n");
  }

  logger.info(`[Reports] Admin table CSV streamed - reportType: ${reportType}, fields: ${fieldKeys.length}, rows: ${rows.length}`);
  res.end();
}

// ── Filter shape ──

export interface ReportFilters {
  /** Server-only: never accepted from the browser. Null means unrestricted. */
  scopedSellerIds?: string[] | null;
  orderViewStatus?: string;
  sellerConfirmation?: "confirmed" | "new";
  labelDownload?: "pending";
  from?: string; // optional, ISO date
  to?: string;   // optional, ISO date
  dateField?: "createdAt" | "awbAssignedAt";
  status?: string[];
  search?: string;
  paymentType?: string[];
  orderType?: string;
  courier?: string[];
  courierName?: string[];
  city?: string;
  state?: string;
  pincode?: string;
  weightMin?: number;
  weightMax?: number;
  amountMin?: number;
  amountMax?: number;
  /** Admin-only: scope to a specific merchant */
  userId?: string;
}

// ── Helpers ──

/** Resolve a dot-path like "deliveryAddress.city" from an object */
function resolvePath(obj: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce((acc: unknown, part) => {
    if (acc && typeof acc === "object") return (acc as Record<string, unknown>)[part];
    return undefined;
  }, obj);
}

function escapeCsv(val: string): string {
  // Values such as customer names must remain text when opened in a spreadsheet.
  if (/^[\s]*[=+@-]/.test(val) && !/^[+-]?\d+(?:\.\d+)?$/.test(val)) val = "'" + val;
  if (val.includes(",") || val.includes('"') || val.includes("\n")) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

/**
 * Build the SQL where clause for the order query from filters.
 */
export function buildOrderWhere(
  userId: string | null,
  filters: ReportFilters,
): SQL | undefined {
  const conditions: SQL[] = [orderNotDeleted];
  if (filters.scopedSellerIds != null) conditions.push(filters.scopedSellerIds.length ? inArray(orders.userId, filters.scopedSellerIds) : sql`false`);
  if (filters.labelDownload === "pending") conditions.push(pendingLabelDownload);
  if (filters.sellerConfirmation === "confirmed" || filters.sellerConfirmation === "new") {
    conditions.push(unbookedOrder, filters.sellerConfirmation === "confirmed" ? hasSellerConfirmation : sql`NOT (${hasSellerConfirmation})`);
  }
  if (userId) conditions.push(eq(orders.userId, userId));
  else if (filters.userId) conditions.push(eq(orders.userId, filters.userId));

  // Date range — optional; omitted dates mean "All Dates".
  const dateRange = reportDateRange(filters);
  if (filters.orderViewStatus !== undefined) {
    conditions.push(orderStatusFilter(filters.orderViewStatus, filters.from, filters.to));
  } else if (dateRange) {
    const dateColumn = reportDateColumn(filters);
    conditions.push(gte(dateColumn, dateRange.from));
    conditions.push(lte(dateColumn, dateRange.to));
  }

  if (filters.orderViewStatus === undefined && filters.status?.length) {
    const valid = filters.status.filter((s) => (ORDER_STATUSES as readonly string[]).includes(s));
    if (valid.length) conditions.push(inArray(orders.status, valid));
  }

  if (filters.search?.trim()) {
    const q = `%${filters.search.trim()}%`;
    const searchClause = or(
      ilike(orders.orderId, q),
      ilike(orders.systemOrderId, q),
      ilike(orders.awb, q),
      sql`(${orders.deliveryAddress}->>'contactName') ILIKE ${q}`,
      sql`(${orders.deliveryAddress}->>'city') ILIKE ${q}`,
      sql`(${orders.deliveryAddress}->>'email') ILIKE ${q}`,
      sql`(${orders.deliveryAddress}->>'phone') ILIKE ${q}`,
    );
    if (searchClause) conditions.push(searchClause);
  }

  if (filters.paymentType?.length) {
    const valid = filters.paymentType.filter((p) => (PAYMENT_TYPES as readonly string[]).includes(p));
    // schema's column is `paymentMode`, not `paymentType` — mapped here.
    if (valid.length) conditions.push(inArray(orders.paymentMode, valid));
  }

  if (filters.orderType && ["B2B", "B2C"].includes(filters.orderType)) {
    // Old data stored "B2B"/"B2C"; schema is lowercase varchar default "b2c".
    conditions.push(eq(orders.orderType, filters.orderType.toLowerCase()));
  }

  if (filters.courier?.length) {
    conditions.push(inArray(orders.serviceProvider, filters.courier));
  }

  if (filters.courierName?.length) {
    const names = filters.courierName.map((name) => name.trim()).filter(Boolean);
    if (names.length) {
      conditions.push(
        sql`${orders.courierId} IN (
          SELECT ${couriers.id}
          FROM ${couriers}
          WHERE ${couriers.name} IN (${sql.join(names.map((name) => sql`${name}`), sql`, `)})
        )`,
      );
    }
  }

  // Address fields live in the `deliveryAddress` jsonb — extract via ->>.
  if (filters.city) {
    conditions.push(
      sql`${orders.deliveryAddress}->>'city' ILIKE ${`${filters.city}%`}`,
    );
  }
  if (filters.state) {
    conditions.push(
      sql`${orders.deliveryAddress}->>'state' ILIKE ${`${filters.state}%`}`,
    );
  }
  if (filters.pincode) {
    conditions.push(sql`${orders.deliveryAddress}->>'pincode' = ${filters.pincode}`);
  }

  if (filters.weightMin !== undefined) conditions.push(gte(orders.weight, filters.weightMin));
  if (filters.weightMax !== undefined) conditions.push(lte(orders.weight, filters.weightMax));

  if (filters.amountMin !== undefined) {
    conditions.push(gte(orders.declaredValue, String(filters.amountMin)));
  }
  if (filters.amountMax !== undefined) {
    conditions.push(lte(orders.declaredValue, String(filters.amountMax)));
  }

  return conditions.length ? and(...conditions) : undefined;
}

/**
 * Back-compat wrapper that returns a {} object so older callers (if any) still
 * "build a query" — kept as a thin shim.
 */
export function buildOrderQuery(
  userId: string | null,
  filters: ReportFilters,
): Record<string, unknown> {
  // We no longer return a Mongo-style query object; callers should use
  // `buildOrderWhere`. Keep this around for any holdover imports.
  void buildOrderWhere(userId, filters);
  return {};
}

/**
 * Human-readable summary of the filters a report was run with, for the header
 * block. Only what was actually set — an empty filter is not worth a line.
 */
function describeFilters(filters: ReportFilters): Array<[string, string]> {
  const lines: Array<[string, string]> = [];
  if (filters.orderViewStatus !== undefined) lines.push(["Date Filter By", !filters.orderViewStatus || filters.orderViewStatus==='ready_to_ship' ? "Original order creation" : ['booked','pending_label'].includes(filters.orderViewStatus) ? "Successful booking / AWB assignment" : filters.orderViewStatus==='confirmed' ? "Confirmation time" : "Recorded courier event time"], ["Order View",filters.orderViewStatus || "All"]);
  if (filters.orderViewStatus === undefined && filters.dateField === "awbAssignedAt") lines.push(["Date Filter By", "AWB Assigned At"]);
  if (filters.status?.length) lines.push(["Status", filters.status.join(", ")]);
  if (filters.search) lines.push(["Search", filters.search]);
  if (filters.paymentType?.length) lines.push(["Payment Type", filters.paymentType.join(", ")]);
  if (filters.orderType) lines.push(["Order Type", filters.orderType]);
  if (filters.courier?.length) lines.push(["Courier", filters.courier.join(", ")]);
  if (filters.courierName?.length) lines.push(["Courier Name", filters.courierName.join(", ")]);
  if (filters.city) lines.push(["Delivery City", filters.city]);
  if (filters.state) lines.push(["Delivery State", filters.state]);
  if (filters.pincode) lines.push(["Delivery Pincode", filters.pincode]);
  if (filters.weightMin !== undefined) lines.push(["Weight From (g)", String(filters.weightMin)]);
  if (filters.weightMax !== undefined) lines.push(["Weight To (g)", String(filters.weightMax)]);
  if (filters.amountMin !== undefined) lines.push(["Amount From", String(filters.amountMin)]);
  if (filters.amountMax !== undefined) lines.push(["Amount To", String(filters.amountMax)]);
  return lines;
}

/** The account a report was scoped to, when it was scoped to exactly one. */
async function scopedCompany(
  userId: string | null,
  filters: ReportFilters,
): Promise<{ code: string | null; name: string | null } | null> {
  const id = userId ?? filters.userId;
  if (!id) return null;
  const row = await db.query.users.findFirst({
    where: eq(users.id, id),
    columns: { sellerCode: true, businessName: true, name: true, email: true },
  });
  if (!row) return null;
  return {
    code: row.sellerCode ?? null,
    name: row.businessName ?? row.name ?? row.email ?? null,
  };
}

/**
 * Stream matching orders to the response as CSV.
 *
 * The sheet opens with a short letterhead — who issued it, which account it
 * covers, the period, the filters and the row count — before the table itself.
 * An export that lands on someone's desk with no company on it cannot be filed,
 * which is exactly the complaint this answers. The blank line between the
 * letterhead and the header row is what lets Excel/Sheets still see the table
 * as a table when the user selects it.
 *
 * The Drizzle/pg driver doesn't expose a true cursor stream as cleanly as
 * Mongoose did, so we page in fixed-size batches of CURSOR_BATCH_SIZE ordered
 * by createdAt. Each batch is awaited + written, then we move on.
 */
export async function streamOrdersAsCsv(opts: {
  userId: string | null;
  fieldKeys: string[];
  filters: ReportFilters;
  res: Response;
  /** "Admin Console" or the seller's own panel — printed on the letterhead. */
  issuedBy?: string;
}): Promise<void> {
  const { userId, fieldKeys, filters, res, issuedBy } = opts;

  const selectedFields = fieldKeys
    .map((key) => ALL_FIELDS.find((field) => field.key === key))
    .filter((field): field is FieldDef => Boolean(field));
  if (selectedFields.length !== fieldKeys.length || selectedFields.length === 0) {
    throw new Error("At least one valid order report field is required");
  }
  const whereClause = buildOrderWhere(userId, filters);

  const [company, totalRows] = await Promise.all([
    scopedCompany(userId, filters),
    countMatchingOrders(userId, filters),
  ]);

  const fileStamp = istFileDate();
  const fileSuffix = company?.code ? `_${company.code}` : "";
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${brand.name}_Order_Report${fileSuffix}_${fileStamp}.csv"`,
  );

  // BOM for Excel compatibility
  await write(res, "﻿");

  // ── Letterhead ──
  const letterhead: Array<[string, string]> = [
    [`${brand.legalName} — Order Report`, ""],
    ["Company ID", company?.code ?? "ALL"],
    ["Company Name", company?.name ?? `All Sellers (${brand.legalName})`],
    ["Issued By", issuedBy ?? brand.name],
    ["Report Period", filters.from && filters.to ? `${filters.from} to ${filters.to}` : "All Dates"],
    ["Generated At", fmtDateTime(new Date())],
    ...describeFilters(filters),
    ["Total Orders", String(totalRows)],
  ];
  for (const [label, value] of letterhead) {
    await write(res, `${escapeCsv(label)},${escapeCsv(value)}\n`);
  }
  await write(res, "\n");

  await write(res, selectedFields.map((f) => escapeCsv(f.label)).join(",") + "\n");

  let exported = 0;
  let offset = 0;

  while (exported < MAX_EXPORT_ROWS) {
    // Joined rather than looked up per row: an all-sellers export otherwise
    // fires one users query per order just to print the company columns.
    const batch = await db
      .select({
        order: orders,
        displayCreatedAt: effectiveOrderCreatedAt.as("display_created_at"),
        sellerCode: users.sellerCode,
        sellerBusinessName: users.businessName,
        sellerName: users.name,
        sellerEmail: users.email,
      })
      .from(orders)
      .leftJoin(users, eq(users.id, orders.userId))
      .where(whereClause)
      .orderBy(desc(reportDateColumn(filters)), desc(orders.createdAt), desc(orders.id))
      .offset(offset)
      .limit(CURSOR_BATCH_SIZE);

    if (batch.length === 0) break;

    // Attach the actual courier name (never the provider slug) for display.
    const courierNames = await getCourierNameMap(batch.map((r) => r.order.courierId));

    for (const row of batch) {
      const order = row.order as Record<string, unknown>;
      order.displayCreatedAt = row.displayCreatedAt ?? row.order.createdAt;
      order.courierName = row.order.courierId
        ? courierNames.get(row.order.courierId) ?? null
        : null;
      order.sellerCode = row.sellerCode ?? null;
      order.sellerCompany = row.sellerBusinessName ?? row.sellerName ?? null;
      order.sellerEmail = row.sellerEmail ?? null;

      if (exported >= MAX_EXPORT_ROWS) {
        logger.warn(`[Reports] Hit MAX_EXPORT_ROWS cap (${MAX_EXPORT_ROWS}) — userId: ${userId ?? "admin"}`);
        break;
      }

      const cells = selectedFields.map((f) => {
        if (f.formatRow) return escapeCsv(f.formatRow(order));
        const raw = resolvePath(order, f.path);
        if (raw === undefined || raw === null) return "";
        if (f.format) return escapeCsv(f.format(raw));
        return escapeCsv(String(raw));
      });

      await write(res, cells.join(",") + "\n");
      exported++;
    }

    if (batch.length < CURSOR_BATCH_SIZE) break;
    offset += batch.length;
  }

  logger.info(`[Reports] CSV streamed — userId: ${userId ?? "admin"}, fields: ${fieldKeys.length}, rows: ${exported}`);
  res.end();
}

/**
 * Backpressure-aware write.
 */
async function write(res: Response, chunk: string): Promise<void> {
  if (!res.write(chunk)) {
    await once(res, "drain");
  }
}

/** Count matching orders for the preview endpoint */
export async function countMatchingOrders(
  userId: string | null,
  filters: ReportFilters,
): Promise<number> {
  const whereClause = buildOrderWhere(userId, filters);
  const [row] = await db.select({ value: count() }).from(orders).where(whereClause);
  return row?.value ?? 0;
}

/** Curated, scoped rows for the report tables. Never exposes arbitrary database columns. */
export async function previewAdminReportRows(reportType: string, filters: ReportFilters, page: number, pageSize = 25) {
  if (isBusinessReport(reportType)) {
    const { businessReportQuery, businessReportSearch } = await import('./businessReports.js');
    return (await db.execute(sql`SELECT * FROM (${businessReportQuery(reportType, filters)}) report WHERE ${businessReportSearch(filters)} LIMIT ${pageSize} OFFSET ${(page-1)*pageSize}`)).rows;
  }
  if (reportType === 'orders') {
    const batch = await db.select({ order: orders, displayCreatedAt: effectiveOrderCreatedAt, sellerCode: users.sellerCode, sellerCompany: users.businessName, sellerName: users.name, sellerEmail: users.email }).from(orders).leftJoin(users,eq(users.id,orders.userId)).where(buildOrderWhere(null,filters)).orderBy(desc(orders.createdAt),desc(orders.id)).limit(pageSize).offset((page-1)*pageSize);
    const names = await getCourierNameMap(batch.map(r => r.order.courierId));
    return batch.map(row => {
      const order: Record<string,unknown> = { ...row.order, displayCreatedAt:row.displayCreatedAt, sellerCode:row.sellerCode, sellerCompany:row.sellerCompany ?? row.sellerName, sellerEmail:row.sellerEmail, courierName:row.order.courierId ? names.get(row.order.courierId) : null };
      return Object.fromEntries(ALL_FIELDS.map(field => { const value=resolvePath(order,field.path); return [field.key,field.formatRow ? field.formatRow(order) : value == null ? '' : field.format ? field.format(value) : String(value)]; }));
    });
  }
  const definition = await findAdminReportDefinition(reportType);
  if (!definition || reportType !== 'table:billing_invoices') throw new Error('Invalid report type');
  const conditions: SQL[]=[];
  const dateRange=reportDateRange(filters);
  if(dateRange)conditions.push(sql`created_at>=${dateRange.from} AND created_at<=${dateRange.to}`);
  if(filters.userId)conditions.push(sql`user_id=${filters.userId}::uuid`);
  if(filters.scopedSellerIds!=null)conditions.push(filters.scopedSellerIds.length ? sql`user_id IN (${sql.join(filters.scopedSellerIds.map(id=>sql`${id}::uuid`),sql`,`)})` : sql`false`);
  const fields=definition.fieldCategories.flatMap(c=>c.fields).map(f=>sql.raw(quoteIdentifier(f.key)));
  return (await db.execute(sql`SELECT ${sql.join(fields,sql`, `)} FROM billing_invoices ${conditions.length ? sql`WHERE ${sql.join(conditions,sql` AND `)}` : sql``} ORDER BY created_at DESC,id LIMIT ${pageSize} OFFSET ${(page-1)*pageSize}`)).rows;
}

// keep some imports referenced
void asc;
void ilike;
