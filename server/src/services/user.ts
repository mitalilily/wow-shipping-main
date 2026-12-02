import { and, count, countDistinct, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import {
  users,
  kycDocuments,
  orders,
  codRemittances,
  wallets,
  walletTransactions,
  plans,
  orderNotDeleted,
} from "../db/schema.js";
import type { IUser } from "../models/User.js";
import { UserRole, TeamRole } from "../models/User.js";
import type { Pagination } from "../types/index.js";
import { AppError } from "../utils/AppError.js";
import { resynchronizePendingCodRemittanceBatches } from "./codRemittanceBatches.js";
import type { CodRemittanceCycleType } from "../utils/remittanceCycle.js";
import { parseDateFilterBoundary } from "../utils/dateFilters.js";
import { normalizeEmailInput } from "../utils/email.js";

export class UserError extends AppError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = "UserError";
  }
}

// Order statuses (previously lived in models/Order.ts). Inlined here so this
// file no longer depends on the deprecated Mongoose model.
const ORDER_STATUSES = [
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

// KYC statuses — schema enum is { not_submitted | pending | approved | rejected }
// but UI/code historically expects "not_started" / "verified". We map at the boundary.
const KYC_VERIFIED_STATUS = "approved" as const;

export interface UserListItem {
  id: string;
  /** Public company code ("WOW-10001") — the id admins sort and assort by. */
  sellerCode: string | null;
  name: string | null;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  businessName: string | null;
  website: string | null;
  supportEmail: string | null;
  contactNumber: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  sellsOn: string[];
  monthlyShipmentVolume: string | null;
  lastLogin: Date | null;
  isActive: boolean;
  onboardingComplete: boolean;
  isVerified: boolean;
  kycStatus: string;
  plan: string;
  codRemittanceCycleType: CodRemittanceCycleType;
  codRemittanceCycleDays: number;
  codRemittanceCycleWeekday: number;
  codRemittanceCycleHoldDays: number;
  createdAt: Date;
  updatedAt: Date;
}

function toListItem(doc: IUser & { kycStatus?: string | null }): UserListItem {
  return {
    id: doc.id,
    sellerCode: doc.sellerCode ?? null,
    name: doc.name ?? null,
    firstName: doc.firstName ?? null,
    lastName: doc.lastName ?? null,
    email: doc.email ?? null,
    phone: doc.phone ?? null,
    businessName: doc.businessName ?? null,
    website: doc.website ?? null,
    supportEmail: doc.supportEmail ?? null,
    contactNumber: doc.contactNumber ?? null,
    address: doc.address ?? null,
    city: doc.city ?? null,
    state: doc.state ?? null,
    pincode: doc.pincode ?? null,
    sellsOn: doc.sellsOn ?? [],
    monthlyShipmentVolume: doc.monthlyShipmentVolume ?? null,
    lastLogin: doc.lastLogin ?? null,
    isActive: doc.isActive ?? true,
    onboardingComplete: doc.onboardingComplete,
    isVerified: doc.isVerified,
    kycStatus: doc.kycStatus ?? "not_started",
    plan: doc.plan ?? "basic",
    codRemittanceCycleType: doc.codRemittanceCycleType === "weekly" ? "weekly" : "dplus",
    codRemittanceCycleDays: doc.codRemittanceCycleDays ?? 7,
    codRemittanceCycleWeekday: doc.codRemittanceCycleWeekday ?? 5,
    codRemittanceCycleHoldDays: doc.codRemittanceCycleHoldDays ?? 7,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export interface ListUsersResult {
  users: UserListItem[];
  pagination: Pagination;
  stats: {
    total: number;
    verified: number;
    onboarded: number;
    active: number;
    kycPending: number;
    kycVerified: number;
    inactive: number;
    notOnboarded: number;
    kycNotStarted: number;
  };
}

const SORTABLE_FIELDS = new Set(["createdAt", "lastLogin"]);

export async function listUsers(opts?: {
  search?: string;
  onboardingComplete?: boolean;
  isVerified?: boolean;
  isActive?: boolean;
  plan?: string;
  kycStatus?: string;
  page?: number;
  limit?: number;
  sortField?: string;
  sortOrder?: "asc" | "desc";
  dateFrom?: string;
  dateTo?: string;
  /**
   * Restricts the result to these seller ids. Pass the staff admin's scope;
   * `undefined`/`null` means unrestricted (superadmin).
   */
  sellerIds?: string[] | null;
}): Promise<ListUsersResult> {
  const page = opts?.page ?? 1;
  const limit = opts?.limit ?? 20;
  const skip = (page - 1) * limit;

  const sortField = opts?.sortField && SORTABLE_FIELDS.has(opts.sortField) ? opts.sortField : "createdAt";
  const sortDir = opts?.sortOrder === "asc" ? "asc" : "desc";

  // A staff admin only ever sees the sellers assigned to them.
  // Empty assignment → match nothing, never "everything".
  const scopedIds = opts?.sellerIds
    ? (opts.sellerIds.length ? opts.sellerIds : ["00000000-0000-0000-0000-000000000000"])
    : null;

  // Only show top-level sellers — team members are visible on the owner's
  // detail page. teamRole is NULL until the seller invites a team member,
  // so NULL counts as an owner here.
  const conditions: Array<ReturnType<typeof eq>> = [
    eq(users.role, UserRole.USER),
    or(isNull(users.teamRole), eq(users.teamRole, TeamRole.OWNER)) as unknown as ReturnType<typeof eq>,
  ];

  if (scopedIds) {
    conditions.push(inArray(users.id, scopedIds) as unknown as ReturnType<typeof eq>);
  }

  if (opts?.search) {
    const like = `%${opts.search}%`;
    const searchClause = or(
      sql`${users.name} ILIKE ${like}`,
      sql`${users.firstName} ILIKE ${like}`,
      sql`${users.lastName} ILIKE ${like}`,
      sql`${users.email} ILIKE ${like}`,
      sql`${users.phone} ILIKE ${like}`,
      sql`${users.businessName} ILIKE ${like}`,
      // Admins are given the company code on every report and support thread,
      // so it has to be something they can paste straight into this box.
      sql`${users.sellerCode} ILIKE ${like}`,
    );
    if (searchClause) conditions.push(searchClause as unknown as ReturnType<typeof eq>);
  }

  if (opts?.onboardingComplete !== undefined) {
    conditions.push(eq(users.onboardingComplete, opts.onboardingComplete));
  }
  if (opts?.isVerified !== undefined) {
    conditions.push(eq(users.isVerified, opts.isVerified));
  }
  if (opts?.isActive !== undefined) {
    conditions.push(eq(users.isActive, opts.isActive));
  }
  if (opts?.plan) {
    conditions.push(eq(users.plan, opts.plan));
  }
  const dateFrom = parseDateFilterBoundary(opts?.dateFrom, "start");
  const dateTo = parseDateFilterBoundary(opts?.dateTo, "end");
  if (dateFrom) conditions.push(gte(users.createdAt, dateFrom));
  if (dateTo) conditions.push(lte(users.createdAt, dateTo));

  // Build kyc-status filter: kycStatus column from joined kyc_documents,
  // coalesced to "not_started" when no record exists.
  const kycStatusExpr = sql<string>`COALESCE(${kycDocuments.status}::text, 'not_started')`;

  const whereClause = and(...conditions);

  // Optionally further restrict on kycStatus (comma-separated).
  // The multi-value branch has to build the parenthesised list itself — an
  // array interpolated into a sql`` template expands to bare `$1, $2`, which
  // makes `IN $1, $2` a syntax error rather than a filter.
  const kycFilterValues = opts?.kycStatus ? opts.kycStatus.split(",") : null;
  const havingClause = kycFilterValues
    ? (kycFilterValues.length === 1
        ? sql`${kycStatusExpr} = ${kycFilterValues[0]}`
        : sql`${kycStatusExpr} IN (${sql.join(kycFilterValues.map((v) => sql`${v}`), sql`, `)})`)
    : undefined;

  // For lastLogin sorting, push nulls to the end
  const orderByExpr =
    sortField === "lastLogin"
      ? sortDir === "asc"
        ? sql`${users.lastLogin} ASC NULLS LAST, ${users.id} ASC`
        : sql`${users.lastLogin} DESC NULLS LAST, ${users.id} DESC`
      : sortDir === "asc"
        ? sql`${users.createdAt} ASC`
        : sql`${users.createdAt} DESC`;

  const listQuery = db
    .select({
      id: users.id,
      sellerCode: users.sellerCode,
      email: users.email,
      phone: users.phone,
      name: users.name,
      firstName: users.firstName,
      lastName: users.lastName,
      passwordHash: users.passwordHash,
      role: users.role,
      parentUserId: users.parentUserId,
      teamRole: users.teamRole,
      pincode: users.pincode,
      city: users.city,
      state: users.state,
      businessName: users.businessName,
      website: users.website,
      supportEmail: users.supportEmail,
      contactNumber: users.contactNumber,
      address: users.address,
      sellsOn: users.sellsOn,
      monthlyShipmentVolume: users.monthlyShipmentVolume,
      integrationsOfInterest: users.integrationsOfInterest,
      lastLogin: users.lastLogin,
      isActive: users.isActive,
      onboardingComplete: users.onboardingComplete,
      isVerified: users.isVerified,
      plan: users.plan,
      codRemittanceCycleDays: users.codRemittanceCycleDays,
      createdAt: users.createdAt,
      updatedAt: users.updatedAt,
      kycStatus: kycStatusExpr,
    })
    .from(users)
    .leftJoin(kycDocuments, eq(kycDocuments.userId, users.id))
    .where(havingClause ? and(whereClause, havingClause) : whereClause)
    .orderBy(orderByExpr)
    .offset(skip)
    .limit(limit);

  const countQuery = db
    .select({ value: count() })
    .from(users)
    .leftJoin(kycDocuments, eq(kycDocuments.userId, users.id))
    .where(havingClause ? and(whereClause, havingClause) : whereClause);

  // Match the list query's owner definition: teamRole is NULL until the seller
  // invites a team member, so NULL counts as an owner. A staff admin's seller
  // scope applies here too — otherwise the tab badges advertise sellers the
  // list below them can never show.
  const ownerCond = and(
    eq(users.role, UserRole.USER),
    or(isNull(users.teamRole), eq(users.teamRole, TeamRole.OWNER)),
    ...(scopedIds ? [inArray(users.id, scopedIds)] : []),
  );

  const [
    docs,
    totalRow,
    totalUsersRow,
    verifiedRow,
    onboardedRow,
    activeRow,
    kycPendingRow,
    kycVerifiedRow,
    inactiveRow,
    notOnboardedRow,
    kycNotStartedRow,
  ] = await Promise.all([
    listQuery,
    countQuery.then((r) => r[0]?.value ?? 0),
    db.select({ value: count() }).from(users).where(ownerCond).then((r) => r[0]?.value ?? 0),
    db.select({ value: count() }).from(users).where(and(ownerCond, eq(users.isVerified, true))).then((r) => r[0]?.value ?? 0),
    db.select({ value: count() }).from(users).where(and(ownerCond, eq(users.onboardingComplete, true))).then((r) => r[0]?.value ?? 0),
    db.select({ value: count() }).from(users).where(and(ownerCond, ne(users.isActive, false))).then((r) => r[0]?.value ?? 0),
    // Every KYC count is a count of *sellers*, joined through the same owner
    // condition as the list. Counting kyc_documents rows directly (what these
    // used to do) also counted team members and admins, and double-counted any
    // seller with more than one document.
    db
      .select({ value: countDistinct(users.id) })
      .from(users)
      .innerJoin(kycDocuments, eq(kycDocuments.userId, users.id))
      .where(and(ownerCond, eq(kycDocuments.status, "pending")))
      .then((r) => r[0]?.value ?? 0),
    db
      .select({ value: countDistinct(users.id) })
      .from(users)
      .innerJoin(kycDocuments, eq(kycDocuments.userId, users.id))
      .where(and(ownerCond, eq(kycDocuments.status, KYC_VERIFIED_STATUS)))
      .then((r) => r[0]?.value ?? 0),
    db.select({ value: count() }).from(users).where(and(ownerCond, eq(users.isActive, false))).then((r) => r[0]?.value ?? 0),
    // Sellers who haven't finished onboarding. This used to also require the
    // seller to have no KYC document, which made the badge count something
    // narrower than the tab it labels.
    db
      .select({ value: count() })
      .from(users)
      .where(and(ownerCond, eq(users.onboardingComplete, false)))
      .then((r) => r[0]?.value ?? 0),
    // Sellers who have not started KYC — no kyc_documents row at all, or one
    // that is still "not_submitted". Counting only the missing-row case hid
    // every seller who had a row but never submitted, which is why the KYC
    // counts didn't add up to the total.
    db
      .select({ value: countDistinct(users.id) })
      .from(users)
      .leftJoin(kycDocuments, eq(kycDocuments.userId, users.id))
      .where(and(ownerCond, or(isNull(kycDocuments.id), eq(kycDocuments.status, "not_submitted"))))
      .then((r) => r[0]?.value ?? 0),
  ]);

  return {
    users: docs.map((d) => toListItem(d as unknown as IUser & { kycStatus: string })),
    pagination: {
      page,
      limit,
      total: totalRow,
      totalPages: Math.ceil(totalRow / limit),
    },
    stats: {
      total: totalUsersRow,
      verified: verifiedRow,
      onboarded: onboardedRow,
      active: activeRow,
      kycPending: kycPendingRow,
      kycVerified: kycVerifiedRow,
      inactive: inactiveRow,
      notOnboarded: notOnboardedRow,
      kycNotStarted: kycNotStartedRow,
    },
  };
}

export async function getUserById(id: string): Promise<UserListItem> {
  const doc = await db.query.users.findFirst({ where: eq(users.id, id) });
  if (!doc) throw new UserError(404, "User not found");

  const kyc = await db.query.kycDocuments.findFirst({
    where: eq(kycDocuments.userId, doc.id),
    columns: { status: true },
  });

  return toListItem({ ...doc, kycStatus: kyc?.status ?? "not_started" });
}

export interface UpdateCodRemittanceCycleInput {
  cycleType?: CodRemittanceCycleType;
  cycleDays?: number;
  weeklyDay?: number;
  holdDays?: number;
}

function normalizeCycleInput(input: UpdateCodRemittanceCycleInput): {
  cycleType: CodRemittanceCycleType;
  cycleDays: number;
  weeklyDay: number;
  holdDays: number;
} {
  const cycleType: CodRemittanceCycleType = input.cycleType === "weekly" ? "weekly" : "dplus";
  const cycleDays = Number(input.cycleDays ?? 7);
  const weeklyDay = Number(input.weeklyDay ?? 5);
  const holdDays = Number(input.holdDays ?? 7);
  if (!Number.isInteger(cycleDays) || cycleDays < 0 || cycleDays > 365) {
    throw new UserError(400, "COD remittance D+ cycle must be between 0 and 365 days");
  }
  if (!Number.isInteger(weeklyDay) || weeklyDay < 0 || weeklyDay > 6) {
    throw new UserError(400, "Weekly remittance day must be between Sunday and Saturday");
  }
  if (!Number.isInteger(holdDays) || holdDays < 0 || holdDays > 30) {
    throw new UserError(400, "Weekly COD hold must be between 0 and 30 days");
  }
  return { cycleType, cycleDays, weeklyDay, holdDays };
}

export async function updateUserCodRemittanceCycle(
  userId: string,
  input: UpdateCodRemittanceCycleInput,
): Promise<UserListItem> {
  const cycle = normalizeCycleInput(input);

  const [doc] = await db
    .update(users)
    .set({
      codRemittanceCycleType: cycle.cycleType,
      codRemittanceCycleDays: cycle.cycleDays,
      codRemittanceCycleWeekday: cycle.weeklyDay,
      codRemittanceCycleHoldDays: cycle.holdDays,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId))
    .returning();
  if (!doc) throw new UserError(404, "User not found");
  await resynchronizePendingCodRemittanceBatches([userId]);
  return toListItem(doc as IUser);
}

export async function updateAllSellerCodRemittanceCycles(
  input: UpdateCodRemittanceCycleInput,
): Promise<{ cycleType: CodRemittanceCycleType; cycleDays: number; weeklyDay: number; holdDays: number; updated: number }> {
  const cycle = normalizeCycleInput(input);

  const updatedRows = await db
    .update(users)
    .set({
      codRemittanceCycleType: cycle.cycleType,
      codRemittanceCycleDays: cycle.cycleDays,
      codRemittanceCycleWeekday: cycle.weeklyDay,
      codRemittanceCycleHoldDays: cycle.holdDays,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(users.role, UserRole.USER),
        isNull(users.parentUserId),
        or(isNull(users.teamRole), eq(users.teamRole, TeamRole.OWNER)),
      ),
    )
    .returning({ id: users.id });

  await resynchronizePendingCodRemittanceBatches(updatedRows.map((row) => row.id));
  return { ...cycle, updated: updatedRows.length };
}

export async function toggleUserActive(id: string): Promise<IUser> {
  const doc = await db.query.users.findFirst({ where: eq(users.id, id) });
  if (!doc) throw new UserError(404, "User not found");

  const [updated] = await db
    .update(users)
    .set({ isActive: !(doc.isActive ?? true), updatedAt: new Date() })
    .where(eq(users.id, id))
    .returning();
  return updated;
}

export async function updateUserPlan(
  userId: string,
  planSlug: string,
): Promise<IUser> {
  const plan = await db.query.plans.findFirst({
    where: and(eq(plans.slug, planSlug), eq(plans.isActive, true)),
  });
  if (!plan) throw new UserError(400, `Plan "${planSlug}" not found or inactive`);

  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user) throw new UserError(404, "User not found");

  const [updated] = await db
    .update(users)
    .set({ plan: plan.slug, updatedAt: new Date() })
    .where(eq(users.id, userId))
    .returning();
  return updated;
}

export interface UpdateUserCompanyProfileInput {
  name?: unknown;
  businessName?: unknown;
  plan?: unknown;
  website?: unknown;
  supportEmail?: unknown;
  email?: unknown;
  phone?: unknown;
  contactNumber?: unknown;
  address?: unknown;
  city?: unknown;
  state?: unknown;
  pincode?: unknown;
}

const COMPANY_PROFILE_TEXT_FIELDS = [
  "name",
  "businessName",
  "website",
  "supportEmail",
  "email",
  "phone",
  "contactNumber",
  "address",
  "city",
  "state",
  "pincode",
] as const;

function nullableText(value: unknown, field: string, maxLength = 2000): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") throw new UserError(400, `${field} must be a string`);
  const trimmed = value.trim();
  if (trimmed.length > maxLength) throw new UserError(400, `${field} is too long`);
  return trimmed || null;
}

function validateProfileEmail(value: string | null, field: string): string | null {
  if (value === null) {
    if (field === "email") throw new UserError(400, "Account email cannot be empty");
    return null;
  }
  // The same deliberately conservative shape used by the account validators.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    throw new UserError(400, `${field} must be a valid email address`);
  }
  return normalizeEmailInput(value);
}

function validateProfilePhone(value: string | null, field: string): string | null {
  if (value === null) return null;
  if (!/^\d{10}$/.test(value)) throw new UserError(400, `${field} must be a valid 10-digit phone number`);
  return value;
}

/**
 * Admin-only profile update. This is intentionally a whitelist: sellerCode,
 * role, credentials, remittance settings, wallet state and KYC state can never
 * be changed through the company-profile editor.
 */
export async function updateUserCompanyProfile(
  userId: string,
  input: UpdateUserCompanyProfileInput,
): Promise<UserListItem> {
  const current = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!current) throw new UserError(404, "User not found");

  const patch: Record<string, unknown> = {};
  for (const field of COMPANY_PROFILE_TEXT_FIELDS) {
    if (input[field] !== undefined) {
      patch[field] = nullableText(input[field], field);
    }
  }

  if (patch.email !== undefined) patch.email = validateProfileEmail(patch.email as string | null, "Account email");
  if (patch.supportEmail !== undefined) patch.supportEmail = validateProfileEmail(patch.supportEmail as string | null, "Support email");
  if (patch.phone !== undefined) patch.phone = validateProfilePhone(patch.phone as string | null, "Account phone");
  if (patch.contactNumber !== undefined) patch.contactNumber = validateProfilePhone(patch.contactNumber as string | null, "Contact number");
  if (patch.pincode !== undefined && patch.pincode !== null && !/^\d{6}$/.test(patch.pincode as string)) {
    throw new UserError(400, "Pincode must be a valid 6-digit pincode");
  }
  if (patch.website !== undefined && patch.website !== null) {
    try {
      const url = new URL(patch.website as string);
      if (!["http:", "https:"].includes(url.protocol)) throw new Error("protocol");
    } catch {
      throw new UserError(400, "Website must be a valid http or https URL");
    }
  }

  if (input.plan !== undefined) {
    const planSlug = nullableText(input.plan, "plan", 64)?.toLowerCase();
    if (!planSlug) throw new UserError(400, "Plan cannot be empty");
    const plan = await db.query.plans.findFirst({
      where: and(eq(plans.slug, planSlug), eq(plans.isActive, true)),
    });
    if (!plan) throw new UserError(400, `Plan "${planSlug}" not found or inactive`);
    patch.plan = plan.slug;
  }

  if (Object.keys(patch).length === 0) throw new UserError(400, "No profile fields were supplied");

  const email = patch.email as string | null | undefined;
  const phone = patch.phone as string | null | undefined;
  if (email && email !== current.email) {
    const existing = await db.query.users.findFirst({ where: eq(users.email, email), columns: { id: true } });
    if (existing && existing.id !== userId) throw new UserError(409, "That account email is already in use");
  }
  if (phone && phone !== current.phone) {
    const existing = await db.query.users.findFirst({ where: eq(users.phone, phone), columns: { id: true } });
    if (existing && existing.id !== userId) throw new UserError(409, "That account phone is already in use");
  }

  try {
    const [updated] = await db
      .update(users)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning();
    if (!updated) throw new UserError(404, "User not found");
    return toListItem(updated);
  } catch (error: any) {
    if (error instanceof UserError) throw error;
    if (error?.code === "23505") throw new UserError(409, "The account email or phone is already in use");
    throw error;
  }
}

export interface UserSummary {
  orders: {
    total: number;
    byStatus: Record<string, number>;
    byType: { B2B: number; B2C: number };
    byPayment: { prepaid: number; cod: number };
  };
  revenue: {
    total: number;
    freight: number;
    cod: number;
  };
  remittance: {
    totalCodCollected: number;
    totalRemitted: number;
    pendingRemittance: number;
    pendingCount: number;
    creditedCount: number;
  };
  wallet: {
    balance: number;
    totalCredits: number;
    totalDebits: number;
  };
  topProviders: { provider: string; count: number; revenue: number }[];
}

export async function getUserSummary(userId: string): Promise<UserSummary> {
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user) throw new UserError(404, "User not found");

  // Helper expression for extracting numeric fields from rate_snapshot jsonb.
  const rateTotalExpr = sql<number>`COALESCE((${orders.rateSnapshot} ->> 'totalCharge')::numeric, 0)`;
  const rateFreightExpr = sql<number>`COALESCE((${orders.rateSnapshot} ->> 'freightCharge')::numeric, 0)`;
  const rateCodExpr = sql<number>`COALESCE((${orders.rateSnapshot} ->> 'codCharges')::numeric, 0)`;

  // Order counts by status + revenue
  const statusCountsPromise = db
    .select({ status: orders.status, count: count() })
    .from(orders)
    .where(and(eq(orders.userId, userId), orderNotDeleted))
    .groupBy(orders.status);

  const revenuePromise = db
    .select({
      // Cancelled shipments remain for audit/history, but are never billable.
      // Use status as the guard so stale legacy rate snapshots cannot double
      // count revenue after a cancel-and-rebook flow.
      total: sql<number>`COALESCE(SUM(CASE WHEN ${orders.status} <> 'cancelled' THEN ${rateTotalExpr} ELSE 0 END), 0)`,
      freight: sql<number>`COALESCE(SUM(CASE WHEN ${orders.status} <> 'cancelled' THEN ${rateFreightExpr} ELSE 0 END), 0)`,
      cod: sql<number>`COALESCE(SUM(CASE WHEN ${orders.status} <> 'cancelled' THEN ${rateCodExpr} ELSE 0 END), 0)`,
      count: count(),
    })
    .from(orders)
    .where(and(eq(orders.userId, userId), orderNotDeleted));

  const typeCountsPromise = db
    .select({ orderType: orders.orderType, count: count() })
    .from(orders)
    .where(and(eq(orders.userId, userId), orderNotDeleted))
    .groupBy(orders.orderType);

  // schema field is paymentMode (was paymentType in legacy Mongoose)
  const paymentCountsPromise = db
    .select({ paymentMode: orders.paymentMode, count: count() })
    .from(orders)
    .where(and(eq(orders.userId, userId), orderNotDeleted))
    .groupBy(orders.paymentMode);

  const providerCountsPromise = db
    .select({
      provider: orders.serviceProvider,
      count: count(),
      revenue: sql<number>`COALESCE(SUM(CASE WHEN ${orders.status} <> 'cancelled' THEN ${rateTotalExpr} ELSE 0 END), 0)`,
    })
    .from(orders)
    .where(and(eq(orders.userId, userId), orderNotDeleted))
    .groupBy(orders.serviceProvider)
    .orderBy(desc(count()))
    .limit(5);

  // COD remittance — schema enum uses "remitted" for what legacy called "credited"
  const remittancePromise = db
    .select({
      totalCodCollected: sql<number>`COALESCE(SUM(${codRemittances.codAmount}), 0)`,
      totalRemitted: sql<number>`COALESCE(SUM(CASE WHEN ${codRemittances.status} = 'remitted' THEN ${codRemittances.remittableAmount} ELSE 0 END), 0)`,
      pendingRemittance: sql<number>`COALESCE(SUM(CASE WHEN ${codRemittances.status} = 'pending' THEN ${codRemittances.remittableAmount} ELSE 0 END), 0)`,
      pendingCount: sql<number>`COALESCE(SUM(CASE WHEN ${codRemittances.status} = 'pending' THEN 1 ELSE 0 END), 0)`,
      creditedCount: sql<number>`COALESCE(SUM(CASE WHEN ${codRemittances.status} = 'remitted' THEN 1 ELSE 0 END), 0)`,
    })
    .from(codRemittances)
    .where(eq(codRemittances.userId, userId));

  const walletPromise = db.query.wallets.findFirst({ where: eq(wallets.userId, userId) });

  const [
    statusRows,
    revenueRows,
    typeRows,
    paymentRows,
    providerRows,
    remittanceRows,
    walletRow,
  ] = await Promise.all([
    statusCountsPromise,
    revenuePromise,
    typeCountsPromise,
    paymentCountsPromise,
    providerCountsPromise,
    remittancePromise,
    walletPromise,
  ]);

  let walletTxStats = { totalCredits: 0, totalDebits: 0 };
  if (walletRow) {
    const txRows = await db
      .select({
        type: walletTransactions.type,
        total: sql<number>`COALESCE(SUM(${walletTransactions.amount}), 0)`,
      })
      .from(walletTransactions)
      .where(eq(walletTransactions.walletId, walletRow.id))
      .groupBy(walletTransactions.type);

    const credits = Number(txRows.find((t) => t.type === "credit")?.total ?? 0);
    const debits = Number(txRows.find((t) => t.type === "debit")?.total ?? 0);
    walletTxStats = { totalCredits: credits, totalDebits: debits };
  }

  const byStatus: Record<string, number> = {};
  for (const s of ORDER_STATUSES) byStatus[s] = 0;
  for (const r of statusRows) {
    if (r.status) byStatus[r.status] = Number(r.count);
  }

  const byType: Record<string, number> = {};
  for (const t of typeRows) {
    if (t.orderType) byType[t.orderType] = Number(t.count);
  }

  const byPayment: Record<string, number> = {};
  for (const p of paymentRows) {
    if (p.paymentMode) byPayment[p.paymentMode] = Number(p.count);
  }

  const revenue = revenueRows[0];

  return {
    orders: {
      total: Number(revenue?.count ?? 0),
      byStatus,
      byType: { B2B: byType.B2B ?? byType.b2b ?? 0, B2C: byType.B2C ?? byType.b2c ?? 0 },
      byPayment: { prepaid: byPayment.prepaid ?? 0, cod: byPayment.cod ?? 0 },
    },
    revenue: {
      total: Number(revenue?.total ?? 0),
      freight: Number(revenue?.freight ?? 0),
      cod: Number(revenue?.cod ?? 0),
    },
    remittance: {
      totalCodCollected: Number(remittanceRows[0]?.totalCodCollected ?? 0),
      totalRemitted: Number(remittanceRows[0]?.totalRemitted ?? 0),
      pendingRemittance: Number(remittanceRows[0]?.pendingRemittance ?? 0),
      pendingCount: Number(remittanceRows[0]?.pendingCount ?? 0),
      creditedCount: Number(remittanceRows[0]?.creditedCount ?? 0),
    },
    wallet: {
      balance: walletRow ? Number(walletRow.balance) : 0,
      totalCredits: walletTxStats.totalCredits,
      totalDebits: walletTxStats.totalDebits,
    },
    topProviders: providerRows.map((p) => ({
      provider: p.provider ?? "",
      count: Number(p.count),
      revenue: Number(p.revenue),
    })),
  };
}
