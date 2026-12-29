/**
 * Drizzle Postgres schema for WOW Shipping.
 * Derived from ../../../ER_DIAGRAM.md. RBAC tables (admin_role_presets,
 * admin_audit_logs) and manual courier tables are intentionally omitted.
 */

import { relations, isNull, sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  text,
  varchar,
  boolean,
  integer,
  bigint,
  doublePrecision,
  numeric,
  date,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
  pgEnum,
} from "drizzle-orm/pg-core";

/* ───────────────────────────── Enums ───────────────────────────── */

export const userRoleEnum = pgEnum("user_role", ["user", "admin", "superadmin"]);
export const planFrequencyEnum = pgEnum("plan_frequency", ["weekly", "monthly", "custom"]);
export const remittanceStatusEnum = pgEnum("remittance_status", [
  "pending",
  "in_transit",
  "remitted",
  "on_hold",
  "failed",
]);
export const invoiceStatusEnum = pgEnum("invoice_status", ["draft", "issued", "paid", "void"]);
export const bankAccountTypeEnum = pgEnum("bank_account_type", ["bank_account", "upi"]);
export const kycStatusEnum = pgEnum("kyc_status", [
  "not_submitted",
  "pending",
  "approved",
  "rejected",
]);

/** Storefront platforms a seller can connect. Add a value + an adapter class. */
export const storePlatformEnum = pgEnum("store_platform", ["woocommerce", "shopify"]);
export const storeIntegrationStatusEnum = pgEnum("store_integration_status", [
  "connecting",
  "active",
  "disconnected",
  "error",
  "reauth_required",
]);

/* ───────────────────────────── Users ───────────────────────────── */

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    email: varchar("email", { length: 255 }),
    phone: varchar("phone", { length: 32 }),
    name: text("name"),
    firstName: text("first_name"),
    lastName: text("last_name"),
    passwordHash: text("password_hash"),
    role: userRoleEnum("role").notNull().default("user"),

    /**
     * Public company / seller identifier — "WOW-10001". Allocated once per
     * *owner* seller account from the `seller_code_seq` sequence (see
     * services/identifiers.ts) and never reused, so it is safe to print on
     * reports, invoices and support tickets as the account's short id.
     *
     * Null for admins, admin-staff and team sub-users: a team member is part of
     * the owner's company and inherits the owner's code for display.
     */
    sellerCode: varchar("seller_code", { length: 32 }),

    // Team / seller hierarchy (kept; RBAC scoping/permissions removed)
    parentUserId: uuid("parent_user_id"),
    teamRole: text("team_role"),

    // Admin-staff RBAC (role === "admin"). A staff admin is scoped to a set of
    // owner sellers via `assignedSellerIds` and granted a subset of the admin
    // permission catalogue (../config/adminPermissions.ts) via `permissions`.
    // `roleLabel`/`designation` are display-only. Superadmins ignore all of
    // these — they have unrestricted access.
    permissions: jsonb("permissions").$type<string[]>(),
    assignedSellerIds: jsonb("assigned_seller_ids").$type<string[]>().default([]),
    roleLabel: text("role_label"),
    designation: text("designation"),

    // Seller profile
    pincode: varchar("pincode", { length: 16 }),
    city: text("city"),
    state: text("state"),
    businessName: text("business_name"),
    website: text("website"),
    supportEmail: text("support_email"),
    contactNumber: varchar("contact_number", { length: 32 }),
    address: text("address"),
    sellsOn: jsonb("sells_on").$type<string[]>().default([]),
    monthlyShipmentVolume: text("monthly_shipment_volume"),
    integrationsOfInterest: jsonb("integrations_of_interest").$type<string[]>().default([]),

    lastLogin: timestamp("last_login", { withTimezone: true }),
    isActive: boolean("is_active").notNull().default(true),
    onboardingComplete: boolean("onboarding_complete").notNull().default(false),
    isVerified: boolean("is_verified").notNull().default(false),

    plan: varchar("plan", { length: 64 }),
    codRemittanceCycleType: varchar("cod_remittance_cycle_type", { length: 16 }).notNull().default("dplus"),
    codRemittanceCycleDays: integer("cod_remittance_cycle_days").notNull().default(7),
    codRemittanceCycleWeekday: integer("cod_remittance_cycle_weekday").notNull().default(5),
    codRemittanceCycleHoldDays: integer("cod_remittance_cycle_hold_days").notNull().default(7),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    emailUq: uniqueIndex("users_email_uq").on(t.email),
    phoneUq: uniqueIndex("users_phone_uq").on(t.phone),
    parentIdx: index("users_parent_idx").on(t.parentUserId),
    sellerCodeUq: uniqueIndex("users_seller_code_uq").on(t.sellerCode),
  }),
);

export const refreshTokens = pgTable(
  "refresh_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    token: text("token").notNull(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "cascade" }),
    role: userRoleEnum("role").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    tokenUq: uniqueIndex("refresh_tokens_token_uq").on(t.token),
    userIdx: index("refresh_tokens_user_idx").on(t.userId),
    expiresIdx: index("refresh_tokens_expires_idx").on(t.expiresAt),
  }),
);

export const otps = pgTable(
  "otps",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    identifier: text("identifier").notNull(),
    code: text("code").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    identifierIdx: index("otps_identifier_idx").on(t.identifier),
    expiresIdx: index("otps_expires_idx").on(t.expiresAt),
  }),
);

/* ─────────────────────── Pickup Addresses ─────────────────────── */

export const pickupAddresses = pgTable(
  "pickup_addresses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    nickname: text("nickname"),
    contactName: text("contact_name"),
    phone: varchar("phone", { length: 32 }),
    email: text("email"),
    role: text("role"),
    landmark: text("landmark"),
    addressLine1: text("address_line_1"),
    addressLine2: text("address_line_2"),
    city: text("city"),
    state: text("state"),
    country: text("country").default("India"),
    pincode: varchar("pincode", { length: 16 }),
    gstNumber: text("gst_number"),
    isPrimary: boolean("is_primary").notNull().default(false),
    addressType: text("address_type"),
    isSameAsRto: boolean("is_same_as_rto").notNull().default(true),
    rtoAddress: jsonb("rto_address"),
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    userIdx: index("pickup_user_idx").on(t.userId),
    userPrimaryIdx: index("pickup_user_primary_idx").on(t.userId, t.isPrimary),
  }),
);

/* ───────────────────────── Locations ──────────────────────────── */

export const locations = pgTable(
  "locations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    pincode: varchar("pincode", { length: 16 }).notNull(),
    city: text("city"),
    state: text("state"),
    tags: jsonb("tags").$type<string[]>().default([]),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    pincodeUq: uniqueIndex("locations_pincode_uq").on(t.pincode),
    stateCityIdx: index("locations_state_city_idx").on(t.state, t.city),
    activeIdx: index("locations_active_idx").on(t.isActive),
  }),
);

/* ────────────────── Service Providers / Couriers ──────────────── */

export const serviceProviders = pgTable("service_providers", {
  id: uuid("id").defaultRandom().primaryKey(),
  slug: varchar("slug", { length: 64 }).notNull(),
  /**
   * Identifies the integration class that handles this row.
   * Multiple rows can share a brand (e.g. one account per franchise) while
   * still resolving to the same provider implementation. Nullable so legacy
   * rows can be backfilled without blocking the migration.
   */
  name: text("name").notNull(),
  baseUrl: text("base_url"),
  logoUrl: text("logo_url"),
  credentials: jsonb("credentials"),
  isActive: boolean("is_active").notNull().default(true),
  /**
   * Whether the tracking cron pulls this provider's status API on a schedule.
   *
   * Providers that push reliable webhooks need no polling at all — every poll
   * is then a wasted API call against a rate limit, and a second writer racing
   * the webhook for the same scan. Providers with no push integration (or a
   * flaky one) still need it. Default on, so an integration is never silently
   * left with no status source; an admin turns it off per provider once its
   * webhooks are proven.
   */
  pollTracking: boolean("poll_tracking").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Real-world courier brands (Delhivery, Blue Dart, DTDC …).
 *
 * `couriers.name` is a *service* label the aggregator returns ("Delhivery
 * Surface 5kg", "Blue Dart Air"), and `couriers.service_provider` is the
 * aggregator account. Neither is a brand, so neither has a logo. This table
 * holds the brand identity — canonical name + logo — and every courier points
 * at one, which is what admin and seller panels render.
 */
export const courierBrands = pgTable(
  "courier_brands",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: varchar("slug", { length: 64 }).notNull(),
    name: text("name").notNull(),
    logoUrl: text("logo_url"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ slugUq: uniqueIndex("courier_brands_slug_uq").on(t.slug) }),
);

export const couriers = pgTable(
  "couriers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    serviceProvider: varchar("service_provider", { length: 64 }).notNull(),
    /** Brand this courier service belongs to. Null until an admin maps it. */
    brandId: uuid("brand_id").references(() => courierBrands.id, { onDelete: "set null" }),
    courierType: text("courier_type"),
    businessType: jsonb("business_type").$type<string[]>().default([]),
    isEnabled: boolean("is_enabled").notNull().default(true),
    logo: text("logo"),
    metaData: jsonb("meta_data"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    providerIdx: index("couriers_provider_idx").on(t.serviceProvider),
    brandIdx: index("couriers_brand_idx").on(t.brandId),
  }),
);

/**
 * A seller's preferred ordering of the courier services currently available on
 * their plan. This is deliberately separate from pricing: administrators keep
 * controlling which rate cards a plan can see, while a seller only controls
 * the order in which those already-available services are considered.
 */
export const sellerCourierPriorities = pgTable(
  "seller_courier_priorities",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    courierId: uuid("courier_id").notNull().references(() => couriers.id, { onDelete: "cascade" }),
    priority: integer("priority").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    sellerCourierUq: uniqueIndex("seller_courier_priorities_user_courier_uq").on(t.userId, t.courierId),
    sellerPriorityIdx: index("seller_courier_priorities_user_priority_idx").on(t.userId, t.priority),
  }),
);

/* ───────────────────────── B2C Pricing ────────────────────────── */

export const b2cZones = pgTable(
  "b2c_zones",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 16 }).notNull(),
    name: text("name").notNull(),
    description: text("description"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ codeUq: uniqueIndex("b2c_zones_code_uq").on(t.code) }),
);

/**
 * b2c_pricing keeps the original "weightSlabs[] + zoneRates[].slabRates" shape
 * inside JSONB for fidelity with the rate-calculation logic. If you ever need
 * relational reporting on slabs, split into two child tables.
 */
export const b2cPricing = pgTable(
  "b2c_pricing",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    courierId: uuid("courier_id").notNull().references(() => couriers.id, { onDelete: "cascade" }),
    plan: varchar("plan", { length: 64 }).notNull(),
    mode: varchar("mode", { length: 32 }),
    otherCharges: numeric("other_charges", { precision: 12, scale: 2 }),
    liveMarginPercent: numeric("live_margin_percent", { precision: 6, scale: 2 }),
    liveRtoMarginPercent: numeric("live_rto_margin_percent", { precision: 6, scale: 2 }),
    liveRtoSameAsForward: boolean("live_rto_same_as_forward").notNull().default(true),
    weightSlabs: jsonb("weight_slabs").$type<Array<{ minWeight: number; maxWeight: number | null }>>(),
    zoneRates: jsonb("zone_rates").$type<
      Array<{
        zone: string;
        additionalWeight?: number | null;
        additionalRate?: number | null;
        additionalRtoRate?: number | null;
        slabRates: Array<{ forward: number; rto: number; codCharges: number; codPercent: number }>;
      }>
    >(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    courierPlanUq: uniqueIndex("b2c_pricing_courier_plan_uq").on(t.courierId, t.plan),
  }),
);

/* ───────────────────────────── Orders ─────────────────────────── */

export const commercialPricingVersions = pgTable("commercial_pricing_versions", {
  id: uuid("id").defaultRandom().primaryKey(), kind: text("kind").notNull(), sourceId: uuid("source_id").notNull(),
  revision: integer("revision").notNull(), payload: jsonb("payload").notNull(), fingerprint: text("fingerprint").notNull(),
  event: text("event").notNull(), effectiveAt: timestamp("effective_at", { withTimezone: true }).notNull().defaultNow(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(), databaseActor: text("database_actor").notNull().default(sql`current_user`),
}, (t) => ({ sourceRevisionUq: uniqueIndex("commercial_versions_revision_uq").on(t.kind, t.sourceId, t.revision), sourceIdx: index("commercial_versions_source_idx").on(t.kind, t.sourceId, t.revision) }));

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /**
     * The seller's own reference — their Shopify / channel / manually typed
     * order number. Sellers track by this, it is only unique per seller, and a
     * cancelled order keeps it, so it must never be what we hand a courier.
     */
    orderId: varchar("order_id", { length: 128 }).notNull(),
    /**
     * Our internal, globally unique shipment number — "WOWO-00000123", drawn
     * from `system_order_seq` at booking time (services/identifiers.ts).
     *
     * This is the id sent to the aggregator as its `order_id`. Aggregator
     * accounts are shared by every seller on the platform and reject a repeat
     * of an order number they have already seen — including one a *different*
     * seller used, and one the same seller cancelled — so booking keyed on
     * `orderId` failed for reasons no seller could see or fix.
     *
     * Null on drafts and on orders booked before this column existed.
     */
    systemOrderId: varchar("system_order_id", { length: 64 }),
    orderType: varchar("order_type", { length: 16 }).notNull().default("b2c"),
    awb: varchar("awb", { length: 64 }),
    courierId: uuid("courier_id").references(() => couriers.id),
    serviceProvider: varchar("service_provider", { length: 64 }),
    pickupAddressId: uuid("pickup_address_id").references(() => pickupAddresses.id),

    // Customer / consignee
    customer: jsonb("customer"),
    deliveryAddress: jsonb("delivery_address"),
    items: jsonb("items"),

    // Package + payment
    weight: doublePrecision("weight"),
    dimensions: jsonb("dimensions"),
    paymentMode: varchar("payment_mode", { length: 16 }),
    codAmount: numeric("cod_amount", { precision: 12, scale: 2 }),
    declaredValue: numeric("declared_value", { precision: 12, scale: 2 }),

    // Snapshots
    rateSnapshot: jsonb("rate_snapshot"),
    labelUrl: text("label_url"),
    manifestUrl: text("manifest_url"),

    status: varchar("status", { length: 32 }).notNull().default("draft"),
    courierStatus: varchar("courier_status", { length: 64 }),

    /**
     * Soft delete. Only ever set on drafts — a booked order is cancelled, never
     * deleted — so the row behind it has no AWB, no wallet transaction and no
     * tracking. That's why flows keyed on an AWB or a booked status (labels,
     * manifests, NDR/RTO, tracking, webhooks, cancellation) need no filter:
     * a deleted row can't reach them. Anything that lists or COUNTS a seller's
     * orders does need `orderNotDeleted`.
     */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),

    pickedUpAt: timestamp("picked_up_at", { withTimezone: true }),
    /** The instant the courier booking succeeded and returned the AWB. */
    awbAssignedAt: timestamp("awb_assigned_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),

    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    userCreatedIdx: index("orders_user_created_idx").on(t.userId, t.createdAt),
    awbUq: uniqueIndex("orders_awb_uq").on(t.awb),
    // Per-seller order numbers are unique among *live* rows only. Deleting a
    // draft has to release its number — otherwise "delete the draft and
    // re-upload the corrected CSV" fails on a row nobody can see any more.
    orderUserUq: uniqueIndex("orders_order_user_uq")
      .on(t.orderId, t.userId)
      .where(sql`${t.deletedAt} is null`),
    // Globally unique — that is the whole point of the column. Postgres allows
    // any number of NULLs here, which is what drafts and legacy rows carry.
    systemOrderUq: uniqueIndex("orders_system_order_uq").on(t.systemOrderId),
    statusIdx: index("orders_status_idx").on(t.status),
    providerIdx: index("orders_provider_idx").on(t.serviceProvider),
  }),
);

/**
 * Rows a seller (or admin) should still see. Every query that lists or counts
 * orders must carry this — see the note on `orders.deletedAt` for why the
 * AWB-keyed flows don't.
 */
export const orderNotDeleted = isNull(orders.deletedAt);

/** Courier-account charges, deliberately separate from seller-facing rates. */
export const providerShipmentCosts = pgTable(
  "provider_shipment_costs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
    provider: varchar("provider", { length: 64 }).notNull(),
    providerShipmentId: varchar("provider_shipment_id", { length: 128 }),
    awb: varchar("awb", { length: 64 }).notNull(),
    forwardCost: numeric("forward_cost", { precision: 14, scale: 2 }).notNull().default("0"),
    rtoCost: numeric("rto_cost", { precision: 14, scale: 2 }).notNull().default("0"),
    codCost: numeric("cod_cost", { precision: 14, scale: 2 }).notNull().default("0"),
    otherCost: numeric("other_cost", { precision: 14, scale: 2 }).notNull().default("0"),
    totalCost: numeric("total_cost", { precision: 14, scale: 2 }).notNull().default("0"),
    availability: varchar("availability", { length: 24 }).notNull().default("unavailable"),
    source: varchar("source", { length: 64 }).notNull(),
    providerInvoiceNo: text("provider_invoice_no"),
    providerInvoiceDate: timestamp("provider_invoice_date", { withTimezone: true }),
    providerUpdatedAt: timestamp("provider_updated_at", { withTimezone: true }),
    rawPayload: jsonb("raw_payload"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    orderUq: uniqueIndex("provider_shipment_costs_order_uq").on(t.orderId),
    providerAwbIdx: index("provider_shipment_costs_provider_awb_idx").on(t.provider, t.awb),
  }),
);

/* ── Weight management ──────────────────────────────────────────────────── */

export const weightDiscrepancies = pgTable(
  "weight_discrepancies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    awb: varchar("awb", { length: 64 }).notNull(),
    orderNumber: varchar("order_number", { length: 128 }),
    courierPartner: text("courier_partner"),
    productName: text("product_name"),
    sku: text("sku"),
    quantity: integer("quantity").notNull().default(1),
    appliedWeight: doublePrecision("applied_weight"),
    courierDeadWeight: doublePrecision("courier_dead_weight"),
    courierVolumetricWeight: doublePrecision("courier_volumetric_weight"),
    courierChargedWeight: doublePrecision("courier_charged_weight"),
    dimensions: jsonb("dimensions").$type<{ length?: number; breadth?: number; height?: number }>(),
    excessWeight: doublePrecision("excess_weight"),
    excessCharge: numeric("excess_charge", { precision: 14, scale: 2 }).notNull().default("0"),
    status: varchar("status", { length: 32 }).notNull().default("new"),
    autoSubmitAt: timestamp("auto_submit_at", { withTimezone: true }),
    disputeReason: text("dispute_reason"),
    disputeRemarks: text("dispute_remarks"),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    acceptedBy: uuid("accepted_by").references(() => users.id, { onDelete: "set null" }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    evidenceKeys: jsonb("evidence_keys").$type<string[]>().notNull().default([]),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    userStatusIdx: index("weight_discrepancies_user_status_idx").on(t.userId, t.status, t.updatedAt),
    awbIdx: index("weight_discrepancies_awb_idx").on(t.awb),
    autoSubmitIdx: index("weight_discrepancies_auto_submit_idx").on(t.autoSubmitAt),
  }),
);

export const weightDiscrepancyHistory = pgTable(
  "weight_discrepancy_history",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    discrepancyId: uuid("discrepancy_id").notNull().references(() => weightDiscrepancies.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    action: varchar("action", { length: 48 }).notNull(),
    remarks: text("remarks"),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ discrepancyCreatedIdx: index("weight_discrepancy_history_idx").on(t.discrepancyId, t.createdAt) }),
);

export const weightFreezes = pgTable(
  "weight_freezes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    productId: varchar("product_id", { length: 128 }),
    productName: text("product_name"),
    sku: text("sku"),
    channel: text("channel"),
    orderCount: integer("order_count").notNull().default(0),
    currentWeight: doublePrecision("current_weight"),
    status: varchar("status", { length: 32 }).notNull().default("not_requested"),
    autoSubmitAt: timestamp("auto_submit_at", { withTimezone: true }),
    requestedAt: timestamp("requested_at", { withTimezone: true }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    defreezeAt: timestamp("defreeze_at", { withTimezone: true }),
    evidenceKeys: jsonb("evidence_keys").$type<string[]>().notNull().default([]),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    userStatusIdx: index("weight_freezes_user_status_idx").on(t.userId, t.status, t.updatedAt),
    productIdx: index("weight_freezes_product_idx").on(t.userId, t.productId),
  }),
);

/* ────────────────────────────── Plans ─────────────────────────── */

export const plans = pgTable(
  "plans",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: varchar("slug", { length: 64 }).notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    features: jsonb("features"),
    sortOrder: integer("sort_order").notNull().default(0),
    isDefault: boolean("is_default").notNull().default(false),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    slugUq: uniqueIndex("plans_slug_uq").on(t.slug),
    sortIdx: index("plans_sort_idx").on(t.sortOrder),
  }),
);

/* ─────────────────────────── Wallets ──────────────────────────── */

export const platformSettings = pgTable("platform_settings", {
  key: varchar("key", { length: 120 }).primaryKey(),
  value: jsonb("value").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const wallets = pgTable(
  "wallets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    balance: numeric("balance", { precision: 14, scale: 2 }).notNull().default("0"),
    currency: varchar("currency", { length: 8 }).notNull().default("INR"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ userUq: uniqueIndex("wallets_user_uq").on(t.userId) }),
);

export const walletTransactions = pgTable(
  "wallet_transactions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    walletId: uuid("wallet_id").notNull().references(() => wallets.id, { onDelete: "cascade" }),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    currency: varchar("currency", { length: 8 }).notNull().default("INR"),
    type: varchar("type", { length: 16 }).notNull(), // credit | debit
    reason: text("reason"),
    ref: text("ref"),
    meta: jsonb("meta"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    walletCreatedIdx: index("wallet_tx_wallet_created_idx").on(t.walletId, t.createdAt),
    refIdx: index("wallet_tx_ref_idx").on(t.ref),
  }),
);

export const creditAccounts = pgTable(
  "credit_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    creditLimit: numeric("credit_limit", { precision: 14, scale: 2 }).notNull().default("0"),
    usedCredit: numeric("used_credit", { precision: 14, scale: 2 }).notNull().default("0"),
    isActive: boolean("is_active").notNull().default(true),
    dueDate: timestamp("due_date", { withTimezone: true }),
    statementFrequency: varchar("statement_frequency", { length: 16 }).notNull().default("monthly"),
    statementDay: integer("statement_day").notNull().default(1),
    usageAlertThresholdPercent: integer("usage_alert_threshold_percent").notNull().default(80),
    settlementModes: jsonb("settlement_modes").$type<string[]>().notNull().default(["cod_deduction", "manual"]),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ userUq: uniqueIndex("credit_accounts_user_uq").on(t.userId) }),
);

export const creditTransactions = pgTable(
  "credit_transactions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    accountId: uuid("account_id").notNull().references(() => creditAccounts.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    type: varchar("type", { length: 32 }).notNull(), // draw | cod_adjustment | reversal | manual_adjustment
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    balanceBefore: numeric("balance_before", { precision: 14, scale: 2 }).notNull(),
    balanceAfter: numeric("balance_after", { precision: 14, scale: 2 }).notNull(),
    referenceType: varchar("reference_type", { length: 32 }),
    referenceId: text("reference_id"),
    reason: text("reason"),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ accountCreatedIdx: index("credit_tx_account_created_idx").on(t.accountId, t.createdAt) }),
);

export const codSettlementAllocations = pgTable(
  "cod_settlement_allocations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    remittanceIds: jsonb("remittance_ids").$type<string[]>().notNull().default([]),
    totalRemittance: numeric("total_remittance", { precision: 14, scale: 2 }).notNull(),
    creditAdjusted: numeric("credit_adjusted", { precision: 14, scale: 2 }).notNull().default("0"),
    bankPayout: numeric("bank_payout", { precision: 14, scale: 2 }).notNull().default("0"),
    utrNumber: text("utr_number"),
    mode: varchar("mode", { length: 32 }).notNull().default("credit_adjustment"),
    adminId: uuid("admin_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ userCreatedIdx: index("cod_settlement_allocations_user_created_idx").on(t.userId, t.createdAt) }),
);

/* ────────────────────────── Webhooks ──────────────────────────── */

export const webhooks = pgTable(
  "webhooks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    secret: text("secret"),
    events: jsonb("events").$type<string[]>().notNull().default([]),
    isActive: boolean("is_active").notNull().default(true),
    description: text("description"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    userActiveIdx: index("webhooks_user_active_idx").on(t.userId, t.isActive),
    userUrlUq: uniqueIndex("webhooks_user_url_uq").on(t.userId, t.url),
  }),
);

export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    webhookId: uuid("webhook_id").notNull().references(() => webhooks.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    event: text("event").notNull(),
    url: text("url").notNull(),
    payload: jsonb("payload"),
    responseStatus: integer("response_status"),
    responseBody: text("response_body"),
    attempts: integer("attempts").notNull().default(0),
      replayCount: integer("replay_count").notNull().default(0),
      attemptHistory: jsonb("attempt_history").$type<Array<{
        cycle: number;
        attempt: number;
        startedAt: string;
        completedAt: string;
        durationMs: number;
        outcome: "success" | "retrying" | "failed";
        responseStatus: number | null;
        responseBody: string | null;
        error: string | null;
      }>>().notNull().default([]),
    status: varchar("status", { length: 32 }).notNull().default("pending"),
    nextRetryAt: timestamp("next_retry_at", { withTimezone: true }),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    webhookCreatedIdx: index("wd_webhook_created_idx").on(t.webhookId, t.createdAt),
    userCreatedIdx: index("wd_user_created_idx").on(t.userId, t.createdAt),
    retryIdx: index("wd_retry_idx").on(t.status, t.nextRetryAt),
  }),
);

/* ─────────────────────── KYC + Label Settings ─────────────────── */

export const kycDocuments = pgTable(
  "kyc_documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    businessStructure: text("business_structure"),
    companyType: text("company_type"),
    status: kycStatusEnum("status").notNull().default("not_submitted"),
    selfie: jsonb("selfie"),
    panCard: jsonb("pan_card"),
    aadhaar: jsonb("aadhaar"),
    cancelledCheque: jsonb("cancelled_cheque"),
    boardResolution: jsonb("board_resolution"),
    partnershipDeed: jsonb("partnership_deed"),
    llpAgreement: jsonb("llp_agreement"),
    companyAddressProof: jsonb("company_address_proof"),
    businessPan: jsonb("business_pan"),
    gstCertificate: jsonb("gst_certificate"),
    gstin: text("gstin"),
    cin: text("cin"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    userUq: uniqueIndex("kyc_user_uq").on(t.userId),
    statusIdx: index("kyc_status_idx").on(t.status),
  }),
);

export const labelSettings = pgTable(
  "label_settings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    showLogo: boolean("show_logo").notNull().default(true),
    logoUrl: text("logo_url"),
    hideCustomerMobile: boolean("hide_customer_mobile").notNull().default(false),
    hideCustomerOrderBar: boolean("hide_customer_order_bar").notNull().default(false),
    hideGstNumber: boolean("hide_gst_number").notNull().default(false),
    hidePickupAddress: boolean("hide_pickup_address").notNull().default(false),
    hideRtoAddress: boolean("hide_rto_address").notNull().default(false),
    hideRtoName: boolean("hide_rto_name").notNull().default(false),
    hidePickupMobile: boolean("hide_pickup_mobile").notNull().default(false),
    hideRtoMobile: boolean("hide_rto_mobile").notNull().default(false),
    hidePickupName: boolean("hide_pickup_name").notNull().default(false),
    hideHsn: boolean("hide_hsn").notNull().default(false),
    hideSku: boolean("hide_sku").notNull().default(false),
    hideQty: boolean("hide_qty").notNull().default(false),
    hideTotalAmount: boolean("hide_total_amount").notNull().default(false),
    hideOrderAmount: boolean("hide_order_amount").notNull().default(false),
    hideProduct: boolean("hide_product").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ userUq: uniqueIndex("label_settings_user_uq").on(t.userId) }),
);

/* ─────────────── Tracking / NDR / RTO event tables ────────────── */

export const trackingEvents = pgTable(
  "tracking_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    awb: varchar("awb", { length: 64 }),
    statusCode: varchar("status_code", { length: 32 }),
    statusText: text("status_text"),
    location: text("location"),
    remarks: text("remarks"),
    source: varchar("source", { length: 64 }),
    rawPayload: jsonb("raw_payload"),
    courierEventCode: varchar("courier_event_code", { length: 64 }),
    eventTimestamp: timestamp("event_timestamp", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    orderCreatedIdx: index("te_order_created_idx").on(t.orderId, t.createdAt),
    awbCreatedIdx: index("te_awb_created_idx").on(t.awb, t.createdAt),
    userCreatedIdx: index("te_user_created_idx").on(t.userId, t.createdAt),
  }),
);

export const ndrEvents = pgTable(
  "ndr_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    awb: varchar("awb", { length: 64 }),
    status: varchar("status", { length: 32 }),
    reason: text("reason"),
    remarks: text("remarks"),
    nextAction: text("next_action"),
    location: text("location"),
    attemptDate: timestamp("attempt_date", { withTimezone: true }),
    attemptCount: integer("attempt_count"),
    actionTaken: text("action_taken"),
    actionTakenAt: timestamp("action_taken_at", { withTimezone: true }),
    actionResult: text("action_result"),
    source: varchar("source", { length: 64 }),
    rawPayload: jsonb("raw_payload"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    orderCreatedIdx: index("ndr_order_created_idx").on(t.orderId, t.createdAt),
    userCreatedIdx: index("ndr_user_created_idx").on(t.userId, t.createdAt),
    awbIdx: index("ndr_awb_idx").on(t.awb),
  }),
);

export const rtoEvents = pgTable(
  "rto_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    awb: varchar("awb", { length: 64 }),
    status: varchar("status", { length: 32 }),
    phase: varchar("phase", { length: 32 }),
    reason: text("reason"),
    remarks: text("remarks"),
    rtoCharges: numeric("rto_charges", { precision: 12, scale: 2 }),
    source: varchar("source", { length: 64 }),
    rawPayload: jsonb("raw_payload"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    orderCreatedIdx: index("rto_order_created_idx").on(t.orderId, t.createdAt),
    userCreatedIdx: index("rto_user_created_idx").on(t.userId, t.createdAt),
    awbIdx: index("rto_awb_idx").on(t.awb),
  }),
);

/* ──────────────────── Bank Accounts + COD ─────────────────────── */

export const bankAccounts = pgTable(
  "bank_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    type: bankAccountTypeEnum("type").notNull(),
    accountHolderName: text("account_holder_name"),
    accountNumber: text("account_number"),
    ifscCode: text("ifsc_code"),
    bankName: text("bank_name"),
    branchName: text("branch_name"),
    accountType: text("account_type"),
    cancelledCheque: jsonb("cancelled_cheque"),
    upiId: text("upi_id"),
    upiVerified: boolean("upi_verified").notNull().default(false),
    isPrimary: boolean("is_primary").notNull().default(false),
    status: varchar("status", { length: 32 }).notNull().default("pending"),
    rejectionReason: text("rejection_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ userIdx: index("bank_accounts_user_idx").on(t.userId) }),
);

export const codRemittanceBatchStatusEnum = pgEnum("cod_remittance_batch_status", [
  "upcoming",
  "initiated",
  "remitted",
  "on_hold",
]);

export const codRemittanceBatches = pgTable(
  "cod_remittance_batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    batchNumber: varchar("batch_number", { length: 64 }).notNull(),
    expectedDate: timestamp("expected_date", { withTimezone: true }),
    remittanceDate: timestamp("remittance_date", { withTimezone: true }),
    utrNumber: text("utr_number"),
    codAvailable: numeric("cod_available", { precision: 14, scale: 2 }).notNull().default("0"),
    deductions: numeric("deductions", { precision: 14, scale: 2 }).notNull().default("0"),
    remittedAmount: numeric("remitted_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    remittanceMethod: varchar("remittance_method", { length: 32 }).notNull().default("Manual"),
    status: codRemittanceBatchStatusEnum("status").notNull().default("upcoming"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    userBatchUq: uniqueIndex("cod_remittance_batch_user_number_uq").on(t.userId, t.batchNumber),
    userExpectedIdx: index("cod_remittance_batch_user_expected_idx").on(t.userId, t.expectedDate),
    statusExpectedIdx: index("cod_remittance_batch_status_expected_idx").on(t.status, t.expectedDate),
  }),
);

export const codRemittances = pgTable(
  "cod_remittances",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    batchId: uuid("batch_id").references(() => codRemittanceBatches.id, { onDelete: "set null" }),
    orderId: uuid("order_id").references(() => orders.id),
    orderType: varchar("order_type", { length: 16 }),
    orderNumber: varchar("order_number", { length: 128 }),
    awbNumber: varchar("awb_number", { length: 64 }),
    courierPartner: text("courier_partner"),
    codAmount: numeric("cod_amount", { precision: 12, scale: 2 }),
    remittableAmount: numeric("remittable_amount", { precision: 12, scale: 2 }),
    status: remittanceStatusEnum("status").notNull().default("pending"),
    collectedAt: timestamp("collected_at", { withTimezone: true }),
    creditedAt: timestamp("credited_at", { withTimezone: true }),
    walletTransactionId: uuid("wallet_transaction_id").references(() => walletTransactions.id),
    utrNumber: text("utr_number"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    batchIdx: index("cod_batch_idx").on(t.batchId),
    userStatusCreatedIdx: index("cod_user_status_created_idx").on(t.userId, t.status, t.createdAt),
    awbUq: uniqueIndex("cod_awb_uq").on(t.awbNumber),
    orderUq: uniqueIndex("cod_order_uq").on(t.orderId),
    statusCollectedIdx: index("cod_status_collected_idx").on(t.status, t.collectedAt),
  }),
);

export const invoiceCodOffsets = pgTable("invoice_cod_offsets", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  meta: jsonb("meta"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/* ────────────────────── Billing Invoices ──────────────────────── */

export const billingInvoices = pgTable(
  "billing_invoices",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    invoiceNumber: varchar("invoice_number", { length: 64 }).notNull(),
    periodStart: timestamp("period_start", { withTimezone: true }),
    periodEnd: timestamp("period_end", { withTimezone: true }),
    status: invoiceStatusEnum("status").notNull().default("draft"),
    type: varchar("type", { length: 32 }),
    taxableValue: numeric("taxable_value", { precision: 14, scale: 2 }),
    cgst: numeric("cgst", { precision: 14, scale: 2 }),
    sgst: numeric("sgst", { precision: 14, scale: 2 }),
    igst: numeric("igst", { precision: 14, scale: 2 }),
    gstRate: numeric("gst_rate", { precision: 6, scale: 2 }),
    totalAmount: numeric("total_amount", { precision: 14, scale: 2 }),
    orderCount: integer("order_count"),
    orderNumbers: jsonb("order_numbers").$type<string[]>().default([]),
    remarks: text("remarks"),
    pdfUrl: text("pdf_url"),
    csvUrl: text("csv_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    userCreatedIdx: index("invoices_user_created_idx").on(t.userId, t.createdAt),
    numberUq: uniqueIndex("invoices_number_uq").on(t.invoiceNumber),
    userPeriodIdx: index("invoices_user_period_idx").on(t.userId, t.periodEnd),
  }),
);

export const billingPreferences = pgTable(
  "billing_preferences",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    frequency: planFrequencyEnum("frequency").notNull().default("monthly"),
    autoGenerate: boolean("auto_generate").notNull().default(true),
    customFrequencyDays: integer("custom_frequency_days"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ userUq: uniqueIndex("billing_prefs_user_uq").on(t.userId) }),
);

/* ────────────────────────── B2B Pricing ───────────────────────── */

export const b2bZones = pgTable(
  "b2b_zones",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 16 }).notNull(),
    name: text("name").notNull(),
    description: text("description"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({ codeUq: uniqueIndex("b2b_zones_code_uq").on(t.code) }),
);

export const b2bPincodes = pgTable(
  "b2b_pincodes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    pincode: varchar("pincode", { length: 16 }).notNull(),
    city: text("city"),
    state: text("state"),
    zoneId: uuid("zone_id").notNull().references(() => b2bZones.id),
    courierId: uuid("courier_id").notNull().references(() => couriers.id, { onDelete: "cascade" }),
    serviceProvider: varchar("service_provider", { length: 64 }),
    flags: jsonb("flags"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    pincodeCourierUq: uniqueIndex("b2b_pincodes_pincode_courier_uq").on(t.pincode, t.courierId),
    providerIdx: index("b2b_pincodes_provider_idx").on(t.serviceProvider),
    zoneIdx: index("b2b_pincodes_zone_idx").on(t.zoneId),
  }),
);

export const b2bZoneRates = pgTable(
  "b2b_zone_rates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    plan: varchar("plan", { length: 64 }).notNull(),
    originZoneId: uuid("origin_zone_id").notNull().references(() => b2bZones.id),
    destinationZoneId: uuid("destination_zone_id").notNull().references(() => b2bZones.id),
    courierId: uuid("courier_id").notNull().references(() => couriers.id, { onDelete: "cascade" }),
    serviceProvider: varchar("service_provider", { length: 64 }),
    ratePerKg: numeric("rate_per_kg", { precision: 12, scale: 2 }),
    rtoRatePerKg: numeric("rto_rate_per_kg", { precision: 12, scale: 2 }),
    volumetricDivisor: integer("volumetric_divisor"),
    effectiveFrom: timestamp("effective_from", { withTimezone: true }),
    effectiveTo: timestamp("effective_to", { withTimezone: true }),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    rateUq: uniqueIndex("b2b_rate_uq").on(t.plan, t.courierId, t.originZoneId, t.destinationZoneId),
    activeEffectiveIdx: index("b2b_rate_active_effective_idx").on(t.isActive, t.effectiveFrom),
  }),
);

export const b2bAdditionalCharges = pgTable(
  "b2b_additional_charges",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    plan: varchar("plan", { length: 64 }).notNull(),
    courierId: uuid("courier_id").notNull().references(() => couriers.id, { onDelete: "cascade" }),
    serviceProvider: varchar("service_provider", { length: 64 }),
    awbCharges: numeric("awb_charges", { precision: 12, scale: 2 }),
    minimumChargeableWeight: numeric("minimum_chargeable_weight", { precision: 12, scale: 2 }),
    minimumChargeableAmount: numeric("minimum_chargeable_amount", { precision: 12, scale: 2 }),
    codChargesFlat: numeric("cod_charges_flat", { precision: 12, scale: 2 }),
    codPercent: numeric("cod_percent", { precision: 6, scale: 2 }),
    fuelSurchargePercent: numeric("fuel_surcharge_percent", { precision: 6, scale: 2 }),
    greenTax: numeric("green_tax", { precision: 12, scale: 2 }),
    odaCharges: numeric("oda_charges", { precision: 12, scale: 2 }),
    handlingCharges: jsonb("handling_charges").$type<Array<{ min: number; max: number; charge: number }>>(),
    rovPercent: numeric("rov_percent", { precision: 6, scale: 2 }),
    forwardMarginPercent: numeric("forward_margin_percent", { precision: 6, scale: 2 }).notNull().default("0"),
    rtoMarginPercent: numeric("rto_margin_percent", { precision: 6, scale: 2 }).notNull().default("0"),
    rtoSameAsForward: boolean("rto_same_as_forward").notNull().default(true),
    extras: jsonb("extras"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    planCourierUq: uniqueIndex("b2b_charges_plan_courier_uq").on(t.plan, t.courierId),
  }),
);

/* ───────────────────────── Notifications ──────────────────────── */

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    event: varchar("event", { length: 64 }).notNull(),
    title: text("title"),
    body: text("body"),
    data: jsonb("data"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    userCreatedIdx: index("notifications_user_created_idx").on(t.userId, t.createdAt),
  }),
);

export const notificationPreferences = pgTable("notification_preferences", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  prefs: jsonb("prefs").$type<Record<string, { email?: boolean; push?: boolean; sms?: boolean }>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({ userUq: uniqueIndex("notification_prefs_user_uq").on(t.userId) }));

/**
 * Durable seller shipment-email digest queue. Shipment updates are collected
 * here and sent once per seller per IST calendar day at 20:00, while the
 * regular notifications table continues to power the in-app bell.
 */
export const shipmentDigestRuns = pgTable(
  "shipment_digest_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    digestDate: date("digest_date").notNull(),
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    userDateUq: uniqueIndex("shipment_digest_runs_user_date_uq").on(t.userId, t.digestDate),
    statusDateIdx: index("shipment_digest_runs_status_date_idx").on(t.status, t.digestDate),
  }),
);

export const shipmentDigestEvents = pgTable(
  "shipment_digest_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    runId: uuid("run_id").notNull().references(() => shipmentDigestRuns.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    orderId: uuid("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
    event: varchar("event", { length: 64 }).notNull(),
    orderNumber: varchar("order_number", { length: 128 }),
    awb: varchar("awb", { length: 64 }),
    courier: text("courier"),
    previousStatus: varchar("previous_status", { length: 32 }),
    newStatus: varchar("new_status", { length: 32 }),
    location: text("location"),
    reason: text("reason"),
    eventTimestamp: timestamp("event_timestamp", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    eventUq: uniqueIndex("shipment_digest_events_dedupe_uq").on(t.runId, t.orderId, t.event, t.eventTimestamp),
    runCreatedIdx: index("shipment_digest_events_run_created_idx").on(t.runId, t.createdAt),
  }),
);

/* ─────────────────────── Support Tickets ──────────────────────── */

export const supportTickets = pgTable("support_tickets", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  subject: text("subject").notNull(),
  category: varchar("category", { length: 64 }),
  priority: varchar("priority", { length: 16 }).notNull().default("normal"),
  status: varchar("status", { length: 32 }).notNull().default("open"),
  messages: jsonb("messages"),
  metadata: jsonb("metadata"),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/* ───────────────────────────── Blogs ──────────────────────────── */

export const blogs = pgTable(
  "blogs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: varchar("slug", { length: 256 }).notNull(),
    title: text("title").notNull(),
    excerpt: text("excerpt").notNull(),
    content: text("content").notNull(),
    category: varchar("category", { length: 64 }).notNull(),
    author: text("author").notNull(),
    readTime: text("read_time").notNull().default("5 min read"),
    coverImageKey: text("cover_image_key"),
    accentColor: varchar("accent_color", { length: 7 }),
    status: varchar("status", { length: 16 }).notNull().default("draft"),
    isFeatured: boolean("is_featured").notNull().default(false),
    seoTitle: text("seo_title"),
    seoDescription: text("seo_description"),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    slugUq: uniqueIndex("blogs_slug_uq").on(t.slug),
    statusPublishedIdx: index("blogs_status_published_idx").on(t.status, t.publishedAt),
    categoryPublishedIdx: index("blogs_category_published_idx").on(t.category, t.publishedAt),
    featuredPublishedIdx: index("blogs_featured_published_idx").on(t.isFeatured, t.publishedAt),
  }),
);

/* ─────────────────────── Admin staff / RBAC ────────────────────── */

/**
 * Reusable permission templates a superadmin can apply to staff admins.
 * Built-in presets (`isBuiltIn=true`) are seeded on server start and cannot be
 * edited or deleted. Applying a preset copies its permissions into the admin's
 * `permissions` array — it is a snapshot, editing the preset later does not
 * retroactively change anyone.
 */
export const adminRolePresets = pgTable(
  "admin_role_presets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    description: text("description"),
    permissions: jsonb("permissions").$type<string[]>().notNull().default([]),
    isBuiltIn: boolean("is_built_in").notNull().default(false),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    nameUq: uniqueIndex("admin_role_presets_name_uq").on(t.name),
    builtInIdx: index("admin_role_presets_built_in_idx").on(t.isBuiltIn),
  }),
);

/**
 * Append-only audit trail of every admin mutation (and a few sensitive reads).
 * `actorName`/`sellerName` are denormalized at write time so entries still
 * render even if the referenced user is later renamed or deleted.
 */
export const adminAuditLogs = pgTable(
  "admin_audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    actorAdminId: uuid("actor_admin_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    actorRole: text("actor_role").notNull(), // "admin" | "superadmin"
    actorName: text("actor_name").notNull(),
    action: text("action").notNull(), // permission key or "staff.*" / "presets.*" op
    targetType: text("target_type").notNull(),
    targetId: uuid("target_id").notNull(),
    sellerId: uuid("seller_id").references(() => users.id, { onDelete: "set null" }),
    sellerName: text("seller_name"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    actorCreatedIdx: index("admin_audit_actor_created_idx").on(t.actorAdminId, t.createdAt),
    sellerCreatedIdx: index("admin_audit_seller_created_idx").on(t.sellerId, t.createdAt),
    actionIdx: index("admin_audit_action_idx").on(t.action),
    targetIdx: index("admin_audit_target_idx").on(t.targetType, t.targetId),
  }),
);

/* ───────────────────── Store integrations ─────────────────────── */
/*
 * A seller's connected storefront (WooCommerce, Shopify, …). Deliberately
 * platform-agnostic: everything a specific platform needs lives either in the
 * encrypted `credentials` envelope or in `settings`, so adding Magento/Wix is a
 * new adapter class plus one enum value — no new tables, no core changes.
 */

export const storeIntegrations = pgTable(
  "store_integrations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    /** Owning seller. Every read path filters on this — see services/stores/integration.ts. */
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    platform: storePlatformEnum("platform").notNull(),
    /** Seller-visible label ("My Shopify store"). Defaults to the shop name. */
    name: text("name").notNull(),
    /**
     * Canonical store host — "example.com" for WooCommerce (origin, no path),
     * "example.myshopify.com" for Shopify. Normalized on write so webhook
     * routing and duplicate detection can key off it.
     */
    storeUrl: text("store_url").notNull(),
    status: storeIntegrationStatusEnum("status").notNull().default("connecting"),

    /**
     * AES-256-GCM envelope (utils/secretBox.ts) holding the platform
     * credentials: consumer key/secret + webhook secret for WooCommerce, access
     * token + scopes for Shopify. NEVER selected into an API response — the
     * serializer in services/stores/integration.ts drops it.
     */
    credentials: text("credentials"),

    /** Non-secret connection facts: shop id, currency, timezone, api version… */
    storeInfo: jsonb("store_info").$type<Record<string, unknown>>().default({}),
    /** Ids of the webhooks we registered at the platform, so we can remove them. */
    webhookIds: jsonb("webhook_ids").$type<string[]>().default([]),
    /** Per-integration behaviour toggles (import window, status filter, …). */
    settings: jsonb("settings").$type<Record<string, unknown>>().default({}),

    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastSuccessfulSyncAt: timestamp("last_successful_sync_at", { withTimezone: true }),
    lastFailedSyncAt: timestamp("last_failed_sync_at", { withTimezone: true }),
    /** Set while a sync is running — the guard that makes "Sync Now" spam a no-op. */
    syncStartedAt: timestamp("sync_started_at", { withTimezone: true }),
    /** Last seller-facing failure reason (never contains credentials). */
    lastError: text("last_error"),
    lastErrorAt: timestamp("last_error_at", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    userIdx: index("store_integrations_user_idx").on(t.userId, t.createdAt),
    platformStoreIdx: index("store_integrations_platform_store_idx").on(t.platform, t.storeUrl),
    // One live connection per store, globally: two sellers pointing at the same
    // storefront would both import its orders and both try to fulfil them.
    // Disconnected rows are kept for history and don't hold the store hostage.
    liveStoreUq: uniqueIndex("store_integrations_live_store_uq")
      .on(t.platform, t.storeUrl)
      .where(sql`status <> 'disconnected'`),
  }),
);

/**
 * Link row between an external storefront order and the internal `orders` row
 * it produced. `(integration_id, external_order_id)` is the idempotency
 * boundary for every path that can create an order: initial sync, manual sync,
 * a webhook, or the same webhook redelivered.
 */
export const storeOrders = pgTable(
  "store_orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    integrationId: uuid("integration_id")
      .notNull()
      .references(() => storeIntegrations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    platform: storePlatformEnum("platform").notNull(),
    /** The platform's own order id ("10452", "gid"-free numeric id for Shopify). */
    externalOrderId: varchar("external_order_id", { length: 128 }).notNull(),
    /** The human order number shown in the store admin ("#1002", "10452"). */
    externalOrderNumber: varchar("external_order_number", { length: 128 }),
    /** Internal order this maps to. Null while an import is pending/failed. */
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    /** Last normalized snapshot — what the adapters agreed the order looks like. */
    normalized: jsonb("normalized").$type<Record<string, unknown>>(),
    externalStatus: varchar("external_status", { length: 64 }),
    financialStatus: varchar("financial_status", { length: 64 }),
    fulfillmentStatus: varchar("fulfillment_status", { length: 64 }),
    /** `updated_at` as reported by the store — lets us drop out-of-order events. */
    externalUpdatedAt: timestamp("external_updated_at", { withTimezone: true }),
    syncStatus: varchar("sync_status", { length: 32 }).notNull().default("imported"),
    lastError: text("last_error"),
    /** Set once tracking has been pushed back to the store for this order. */
    trackingPushedAt: timestamp("tracking_pushed_at", { withTimezone: true }),
    trackingPushError: text("tracking_push_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    externalUq: uniqueIndex("store_orders_external_uq").on(t.integrationId, t.externalOrderId),
    orderIdx: index("store_orders_order_idx").on(t.orderId),
    userIdx: index("store_orders_user_idx").on(t.userId, t.createdAt),
  }),
);

/**
 * Every inbound store webhook, recorded before it is processed.
 * `(integration_id, external_event_id)` is unique, so a redelivery of the same
 * delivery id is recognised and skipped instead of re-importing the order.
 */
export const storeWebhookEvents = pgTable(
  "store_webhook_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    integrationId: uuid("integration_id")
      .notNull()
      .references(() => storeIntegrations.id, { onDelete: "cascade" }),
    platform: storePlatformEnum("platform").notNull(),
    topic: varchar("topic", { length: 64 }).notNull(),
    /** Platform delivery id (`X-WC-Webhook-Delivery-ID`, `X-Shopify-Webhook-Id`). */
    externalEventId: varchar("external_event_id", { length: 191 }).notNull(),
    externalOrderId: varchar("external_order_id", { length: 128 }),
    payload: jsonb("payload"),
    status: varchar("status", { length: 32 }).notNull().default("received"),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (t) => ({
    eventUq: uniqueIndex("store_webhook_events_event_uq").on(t.integrationId, t.externalEventId),
    integrationReceivedIdx: index("store_webhook_events_integration_idx").on(
      t.integrationId,
      t.receivedAt,
    ),
    statusIdx: index("store_webhook_events_status_idx").on(t.status),
  }),
);

/** One row per sync attempt (initial, manual "Sync Now", or webhook backfill). */
export const storeSyncRuns = pgTable(
  "store_sync_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    integrationId: uuid("integration_id")
      .notNull()
      .references(() => storeIntegrations.id, { onDelete: "cascade" }),
    trigger: varchar("trigger", { length: 32 }).notNull(), // initial | manual | webhook | cron
    status: varchar("status", { length: 32 }).notNull().default("running"),
    ordersFetched: integer("orders_fetched").notNull().default(0),
    ordersCreated: integer("orders_created").notNull().default(0),
    ordersUpdated: integer("orders_updated").notNull().default(0),
    ordersSkipped: integer("orders_skipped").notNull().default(0),
    ordersFailed: integer("orders_failed").notNull().default(0),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => ({
    integrationStartedIdx: index("store_sync_runs_integration_idx").on(
      t.integrationId,
      t.startedAt,
    ),
  }),
);

/* ─────────────────────────── Relations ─────────────────────────── */
/* Defined here so `db.query.X.findFirst({ with: { ... } })` works for
   every populate-style join the old Mongoose code did. */

export const usersRelations = relations(users, ({ many, one }) => ({
  pickupAddresses: many(pickupAddresses),
  orders: many(orders),
  wallet: one(wallets, { fields: [users.id], references: [wallets.userId] }),
  kyc: one(kycDocuments, { fields: [users.id], references: [kycDocuments.userId] }),
  labelSettings: one(labelSettings, { fields: [users.id], references: [labelSettings.userId] }),
  bankAccounts: many(bankAccounts),
  billingPreference: one(billingPreferences, { fields: [users.id], references: [billingPreferences.userId] }),
  billingInvoices: many(billingInvoices),
  notifications: many(notifications),
  notificationPreference: one(notificationPreferences, { fields: [users.id], references: [notificationPreferences.userId] }),
  supportTickets: many(supportTickets),
  webhooks: many(webhooks),
  codRemittances: many(codRemittances),
  blogs: many(blogs),
  courierPriorities: many(sellerCourierPriorities),
}));

export const pickupAddressesRelations = relations(pickupAddresses, ({ one }) => ({
  user: one(users, { fields: [pickupAddresses.userId], references: [users.id] }),
}));

export const ordersRelations = relations(orders, ({ one, many }) => ({
  user: one(users, { fields: [orders.userId], references: [users.id] }),
  courier: one(couriers, { fields: [orders.courierId], references: [couriers.id] }),
  pickupAddress: one(pickupAddresses, { fields: [orders.pickupAddressId], references: [pickupAddresses.id] }),
  trackingEvents: many(trackingEvents),
  ndrEvents: many(ndrEvents),
  rtoEvents: many(rtoEvents),
}));

export const courierBrandsRelations = relations(courierBrands, ({ many }) => ({
  couriers: many(couriers),
}));

export const couriersRelations = relations(couriers, ({ one, many }) => ({
  brand: one(courierBrands, { fields: [couriers.brandId], references: [courierBrands.id] }),
  b2cPricing: many(b2cPricing),
  b2bPincodes: many(b2bPincodes),
  b2bZoneRates: many(b2bZoneRates),
  b2bAdditionalCharges: many(b2bAdditionalCharges),
  orders: many(orders),
  sellerPriorities: many(sellerCourierPriorities),
}));

export const sellerCourierPrioritiesRelations = relations(sellerCourierPriorities, ({ one }) => ({
  user: one(users, { fields: [sellerCourierPriorities.userId], references: [users.id] }),
  courier: one(couriers, { fields: [sellerCourierPriorities.courierId], references: [couriers.id] }),
}));

export const walletsRelations = relations(wallets, ({ one, many }) => ({
  user: one(users, { fields: [wallets.userId], references: [users.id] }),
  transactions: many(walletTransactions),
}));

export const walletTransactionsRelations = relations(walletTransactions, ({ one }) => ({
  wallet: one(wallets, { fields: [walletTransactions.walletId], references: [wallets.id] }),
}));

export const webhooksRelations = relations(webhooks, ({ one, many }) => ({
  user: one(users, { fields: [webhooks.userId], references: [users.id] }),
  deliveries: many(webhookDeliveries),
}));

export const webhookDeliveriesRelations = relations(webhookDeliveries, ({ one }) => ({
  webhook: one(webhooks, { fields: [webhookDeliveries.webhookId], references: [webhooks.id] }),
  user: one(users, { fields: [webhookDeliveries.userId], references: [users.id] }),
}));

export const kycDocumentsRelations = relations(kycDocuments, ({ one }) => ({
  user: one(users, { fields: [kycDocuments.userId], references: [users.id] }),
}));

export const labelSettingsRelations = relations(labelSettings, ({ one }) => ({
  user: one(users, { fields: [labelSettings.userId], references: [users.id] }),
}));

export const bankAccountsRelations = relations(bankAccounts, ({ one }) => ({
  user: one(users, { fields: [bankAccounts.userId], references: [users.id] }),
}));

export const codRemittancesRelations = relations(codRemittances, ({ one }) => ({
  user: one(users, { fields: [codRemittances.userId], references: [users.id] }),
  batch: one(codRemittanceBatches, { fields: [codRemittances.batchId], references: [codRemittanceBatches.id] }),
  order: one(orders, { fields: [codRemittances.orderId], references: [orders.id] }),
  walletTransaction: one(walletTransactions, { fields: [codRemittances.walletTransactionId], references: [walletTransactions.id] }),
}));

export const billingInvoicesRelations = relations(billingInvoices, ({ one }) => ({
  user: one(users, { fields: [billingInvoices.userId], references: [users.id] }),
}));

export const billingPreferencesRelations = relations(billingPreferences, ({ one }) => ({
  user: one(users, { fields: [billingPreferences.userId], references: [users.id] }),
}));

export const notificationsRelations = relations(notifications, ({ one }) => ({
  user: one(users, { fields: [notifications.userId], references: [users.id] }),
}));

export const notificationPreferencesRelations = relations(notificationPreferences, ({ one }) => ({
  user: one(users, { fields: [notificationPreferences.userId], references: [users.id] }),
}));

export const supportTicketsRelations = relations(supportTickets, ({ one }) => ({
  user: one(users, { fields: [supportTickets.userId], references: [users.id] }),
}));

export const trackingEventsRelations = relations(trackingEvents, ({ one }) => ({
  order: one(orders, { fields: [trackingEvents.orderId], references: [orders.id] }),
  user: one(users, { fields: [trackingEvents.userId], references: [users.id] }),
}));

export const ndrEventsRelations = relations(ndrEvents, ({ one }) => ({
  order: one(orders, { fields: [ndrEvents.orderId], references: [orders.id] }),
  user: one(users, { fields: [ndrEvents.userId], references: [users.id] }),
}));

export const rtoEventsRelations = relations(rtoEvents, ({ one }) => ({
  order: one(orders, { fields: [rtoEvents.orderId], references: [orders.id] }),
  user: one(users, { fields: [rtoEvents.userId], references: [users.id] }),
}));

export const blogsRelations = relations(blogs, ({ one }) => ({
  creator: one(users, { fields: [blogs.createdBy], references: [users.id] }),
}));

export const b2cPricingRelations = relations(b2cPricing, ({ one }) => ({
  courier: one(couriers, { fields: [b2cPricing.courierId], references: [couriers.id] }),
}));

export const b2bZonesRelations = relations(b2bZones, ({ many }) => ({
  pincodes: many(b2bPincodes),
  originRates: many(b2bZoneRates, { relationName: "originZone" }),
  destinationRates: many(b2bZoneRates, { relationName: "destinationZone" }),
}));

export const b2bPincodesRelations = relations(b2bPincodes, ({ one }) => ({
  zone: one(b2bZones, { fields: [b2bPincodes.zoneId], references: [b2bZones.id] }),
  courier: one(couriers, { fields: [b2bPincodes.courierId], references: [couriers.id] }),
}));

export const b2bZoneRatesRelations = relations(b2bZoneRates, ({ one }) => ({
  originZone: one(b2bZones, { fields: [b2bZoneRates.originZoneId], references: [b2bZones.id], relationName: "originZone" }),
  destinationZone: one(b2bZones, { fields: [b2bZoneRates.destinationZoneId], references: [b2bZones.id], relationName: "destinationZone" }),
  courier: one(couriers, { fields: [b2bZoneRates.courierId], references: [couriers.id] }),
}));

export const b2bAdditionalChargesRelations = relations(b2bAdditionalCharges, ({ one }) => ({
  courier: one(couriers, { fields: [b2bAdditionalCharges.courierId], references: [couriers.id] }),
}));

export const storeIntegrationsRelations = relations(storeIntegrations, ({ one, many }) => ({
  user: one(users, { fields: [storeIntegrations.userId], references: [users.id] }),
  storeOrders: many(storeOrders),
  syncRuns: many(storeSyncRuns),
}));

export const storeOrdersRelations = relations(storeOrders, ({ one }) => ({
  integration: one(storeIntegrations, {
    fields: [storeOrders.integrationId],
    references: [storeIntegrations.id],
  }),
  order: one(orders, { fields: [storeOrders.orderId], references: [orders.id] }),
  user: one(users, { fields: [storeOrders.userId], references: [users.id] }),
}));

export const storeWebhookEventsRelations = relations(storeWebhookEvents, ({ one }) => ({
  integration: one(storeIntegrations, {
    fields: [storeWebhookEvents.integrationId],
    references: [storeIntegrations.id],
  }),
}));

export const storeSyncRunsRelations = relations(storeSyncRuns, ({ one }) => ({
  integration: one(storeIntegrations, {
    fields: [storeSyncRuns.integrationId],
    references: [storeIntegrations.id],
  }),
}));

export const refreshTokensRelations = relations(refreshTokens, ({ one }) => ({
  user: one(users, { fields: [refreshTokens.userId], references: [users.id] }),
  actor: one(users, { fields: [refreshTokens.actorId], references: [users.id] }),
}));
