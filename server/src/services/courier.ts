import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { courierBrands, couriers, serviceProviders } from "../db/schema.js";
import type { Pagination } from "../types/index.js";
import { brandFor } from "../config/courierBrands.js";
import { brand } from "../config/brand.js";
import { configuredProviderAccounts } from "./configuredProviders.js";
import { AppError } from "../utils/AppError.js";

export class CourierError extends AppError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = "CourierError";
  }
}

type CourierRow = typeof couriers.$inferSelect;

/** The brand fields a courier row carries when joined against courier_brands. */
export interface CourierBrandRef {
  brandId: string | null;
  brandName: string | null;
  brandLogo: string | null;
}

/**
 * The mark to render for a courier, in priority order:
 *   1. a logo pinned on the courier itself (per-service override)
 *   2. its brand's logo (courier_brands.logo_url) — the normal case
 *
 * Deliberately does NOT fall back to the aggregator's logo: sellers must never
 * see the provider behind a courier, so an unmapped courier resolves to null
 * and the UI renders the platform mark instead. Map it to a brand in
 * Admin → Couriers to give it a real logo.
 */
export function resolveCourierLogo(
  courierLogo: string | null | undefined,
  brandLogo: string | null | undefined,
  courierName?: string | null,
): string | null {
  if (courierLogo || brandLogo) return courierLogo || brandLogo || null;
  return /\bDHL\b/i.test(courierName || "") ? `${brand.apiUrl}/assets/dhl-logo.png` : null;
}

/** Keep the carrier's service name intact for routing and matching. */
export function courierDisplayName(courier: { name: string; metaData?: unknown }): string {
  const value = (courier.metaData as Record<string, unknown> | null)?.displayName;
  return typeof value === "string" && value.trim() ? value.trim() : courier.name;
}
export function courierRequiresInvoicePdf(courier: { metaData?: unknown }): boolean {
  return (courier.metaData as Record<string, unknown> | null)?.requiresInvoicePdf === true;
}

export const courierDisplayNameSql = sql<string>`coalesce(nullif(${couriers.metaData}->>'displayName',''),${couriers.name})`;

export interface CourierListItem extends CourierBrandRef {
  id: string;
  name: string;
  originalName?: string;
  requiresInvoicePdf?: boolean;
  serviceProvider: string;
  serviceProviderDisplayName: string;
  serviceProviderId?: string;
  courierType: "delivery";
  businessType: string[];
  isEnabled: boolean;
  logo: string | null;
  createdAt: Date;
  updatedAt: Date;
}

function toListItem(
  doc: CourierRow & Partial<CourierBrandRef>,
  accountName?: string,
): CourierListItem {
  const provider = brandFor(doc.serviceProvider);
  return {
    id: doc.id,
    name: courierDisplayName(doc),
    originalName: doc.name,
    requiresInvoicePdf: courierRequiresInvoicePdf(doc),
    serviceProvider: doc.serviceProvider,
    serviceProviderDisplayName: accountName || provider.name,
    serviceProviderId:
      typeof (doc.metaData as any)?.serviceProviderId === "string"
        ? (doc.metaData as any).serviceProviderId
        : undefined,
    brandId: doc.brandId ?? null,
    brandName: doc.brandName ?? null,
    brandLogo: doc.brandLogo ?? null,
    // courierType isn't a column on the new schema; default to "delivery".
    courierType: (doc.courierType as "delivery" | null) ?? "delivery",
    businessType: doc.businessType ?? [],
    isEnabled: doc.isEnabled,
    logo: resolveCourierLogo(doc.logo, doc.brandLogo, doc.name),
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export interface CourierStats {
  total: number;
  enabled: number;
  disabled: number;
  delivery: number;
}

export interface ListCouriersResult {
  filters?: {
    brands: Array<{ id: string; name: string }>;
    providers: Array<{ id: string; name: string; slug: string }>;
    businessTypes: string[];
    unmapped: boolean;
  };
  couriers: CourierListItem[];
  pagination: Pagination;
  stats: CourierStats;
}

export async function listCouriers(opts?: {
  serviceProvider?: string;
  businessType?: string;
  isEnabled?: boolean;
  brandId?: string;
  page?: number;
  limit?: number;
  configured?: boolean;
}): Promise<ListCouriersResult> {
  const page = opts?.page ?? 1;
  const limit = opts?.limit ?? 50;
  const skip = (page - 1) * limit;

  const accounts = await configuredProviderAccounts();
  const accountMap = new Map(accounts.map((a) => [a.id, a]));
  const configuredIds = accounts.filter((a) => a.saved).map((a) => a.id);
  const configuredScope = opts?.configured
    ? configuredIds.length
      ? sql`${couriers.metaData}->>'serviceProviderId' IN (${sql.join(
          configuredIds.map((id) => sql`${id}`),
          sql`,`,
        )}) AND EXISTS (SELECT 1 FROM service_providers p WHERE p.id::text=${couriers.metaData}->>'serviceProviderId' AND p.slug=${couriers.serviceProvider})`
      : sql`false`
    : sql`true`;
  const conditions = [configuredScope] as ReturnType<typeof eq>[];
  if (opts?.serviceProvider)
    conditions.push(
      /^[a-f0-9-]{36}$/i.test(opts.serviceProvider)
        ? sql`${couriers.metaData}->>'serviceProviderId'=${opts.serviceProvider}`
        : eq(couriers.serviceProvider, opts.serviceProvider),
    );
  if (opts?.brandId) {
    conditions.push(
      opts.brandId === "unmapped"
        ? (sql`${couriers.brandId} is null` as unknown as ReturnType<typeof eq>)
        : eq(couriers.brandId, opts.brandId),
    );
  }
  if (opts?.businessType) {
    // businessType is jsonb<string[]> — use `?` containment operator.
    conditions.push(
      sql`${couriers.businessType} ? ${opts.businessType}` as unknown as ReturnType<
        typeof eq
      >,
    );
  }
  if (opts?.isEnabled !== undefined)
    conditions.push(eq(couriers.isEnabled, opts.isEnabled));

  const whereClause = conditions.length ? and(...conditions) : undefined;
  const enabledWhere = conditions.length
    ? and(...conditions, eq(couriers.isEnabled, true))
    : eq(couriers.isEnabled, true);

  const [totalRow, docs, enabledCountRow, scopeRows] = await Promise.all([
    db
      .select({ value: count() })
      .from(couriers)
      .where(whereClause)
      .then((r) => r[0]?.value ?? 0),
    db
      .select({
        courier: couriers,
        brandName: courierBrands.name,
        brandLogo: courierBrands.logoUrl,
      })
      .from(couriers)
      .leftJoin(courierBrands, eq(courierBrands.id, couriers.brandId))
      .where(whereClause)
      .orderBy(asc(couriers.serviceProvider), asc(couriers.name), asc(couriers.id))
      .offset(skip)
      .limit(limit)
      .then((rows) =>
        rows.map((r) => ({
          ...r.courier,
          brandName: r.brandName,
          brandLogo: r.brandLogo,
        })),
      ),
    db
      .select({ value: count() })
      .from(couriers)
      .where(enabledWhere)
      .then((r) => r[0]?.value ?? 0),
    db
      .select({
        brandId: couriers.brandId,
        brandName: courierBrands.name,
        metadata: couriers.metaData,
        businessType: couriers.businessType,
      })
      .from(couriers)
      .leftJoin(courierBrands, eq(courierBrands.id, couriers.brandId))
      .where(configuredScope),
  ]);

  const total = totalRow;
  const enabledCount = enabledCountRow;

  return {
    couriers: docs.map((doc) =>
      toListItem(
        doc,
        accountMap.get(String((doc.metaData as any)?.serviceProviderId))?.name,
      ),
    ),
    filters: {
      brands: [
        ...new Map(
          scopeRows
            .filter((row) => row.brandId && row.brandName)
            .map((row) => [
              row.brandId!,
              { id: row.brandId!, name: row.brandName! },
            ]),
        ).values(),
      ].sort((a, b) => a.name.localeCompare(b.name)),
      providers: [
        ...new Set(
          scopeRows.map((row) =>
            String((row.metadata as any)?.serviceProviderId),
          ),
        ),
      ]
        .flatMap((id) => {
          const a = accountMap.get(id);
          return a ? [{ id: a.id, name: a.name, slug: a.slug }] : [];
        })
        .sort((a, b) => a.name.localeCompare(b.name)),
      businessTypes: [
        ...new Set(scopeRows.flatMap((row) => row.businessType || [])),
      ].sort(),
      unmapped: scopeRows.some((row) => !row.brandId),
    },
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
    stats: {
      total,
      enabled: enabledCount,
      disabled: total - enabledCount,
      delivery: total,
    },
  };
}

/**
 * Resolve courier display names for a set of courier ids in one query.
 * Returns a Map of courierId → couriers.name (the seller-facing courier name).
 */
export async function getCourierNameMap(
  ids: Array<string | null | undefined>,
): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!unique.length) return new Map();
  const rows = await db
    .select({ id: couriers.id, name: courierDisplayNameSql })
    .from(couriers)
    .where(inArray(couriers.id, unique));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/**
 * Seller-facing label for a single order's courier.
 *
 * Always prefers couriers.name; the provider slug is only ever a fallback for
 * manual orders that have no courier row. Anything a seller reads — wallet
 * ledger, toasts, labels — has to go through this rather than
 * `order.serviceProvider`, which is the aggregator ("shiprocket").
 */
export async function resolveCourierLabel(
  courierId: string | null | undefined,
  fallback: string | null | undefined,
): Promise<string> {
  if (courierId) {
    const names = await getCourierNameMap([courierId]);
    const name = names.get(courierId);
    if (name) return name;
  }
  return fallback ?? "";
}

/**
 * Same as {@link getCourierNameMap} but also resolves the brand mark, for the
 * order lists that render a logo next to the courier name.
 */
export async function getCourierDisplayMap(
  ids: Array<string | null | undefined>,
): Promise<Map<string, { name: string; logo: string | null }>> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!unique.length) return new Map();
  const rows = await db
    .select({
      id: couriers.id,
      name: courierDisplayNameSql,
      originalName: couriers.name,
      logo: couriers.logo,
      brandLogo: courierBrands.logoUrl,
    })
    .from(couriers)
    .leftJoin(courierBrands, eq(courierBrands.id, couriers.brandId))
    .where(inArray(couriers.id, unique));
  return new Map(
    rows.map((r) => [
      r.id,
      { name: r.name, logo: resolveCourierLogo(r.logo, r.brandLogo, r.originalName) },
    ]),
  );
}

export async function createCourier(data: {
  name: string;
  serviceProvider: string;
  brandId?: string | null;
  businessType?: string[];
  isEnabled?: boolean;
  logo?: string | null;
}): Promise<CourierRow> {
  const matches = await db
    .select()
    .from(serviceProviders)
    .where(
      /^[a-f0-9-]{36}$/i.test(data.serviceProvider)
        ? eq(serviceProviders.id, data.serviceProvider)
        : eq(serviceProviders.slug, data.serviceProvider),
    );
  if (matches.length > 1)
    throw new CourierError(
      400,
      "Select the specific provider account for this courier",
    );
  const sp = matches[0];
  if (!sp)
    throw new CourierError(
      400,
      `Service provider "${data.serviceProvider}" does not exist`,
    );

  if (data.brandId) await assertBrandExists(data.brandId);

  const [doc] = await db
    .insert(couriers)
    .values({
      name: data.name,
      serviceProvider: sp.slug,
      metaData: { serviceProviderId: sp.id },
      brandId: data.brandId ?? null,
      courierType: "delivery",
      businessType: data.businessType ?? ["b2c"],
      isEnabled: data.isEnabled ?? true,
      logo: data.logo ?? null,
    })
    .returning();

  return doc;
}

async function assertBrandExists(brandId: string): Promise<void> {
  const brand = await db.query.courierBrands.findFirst({
    where: eq(courierBrands.id, brandId),
  });
  if (!brand) throw new CourierError(400, "Courier brand does not exist");
}

/** Partial update — currently the brand mapping, name and per-courier logo override. */
export async function updateCourier(
  id: string,
  data: { displayName?: string | null; requiresInvoicePdf?: boolean; brandId?: string | null; logo?: string | null },
): Promise<CourierRow> {
  if (data.brandId) await assertBrandExists(data.brandId);

  const patch: Partial<typeof couriers.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (data.displayName !== undefined || data.requiresInvoicePdf !== undefined) {
    const existing = await db.query.couriers.findFirst({ where: eq(couriers.id, id) });
    if (!existing) throw new CourierError(404, "Courier not found");
    patch.metaData = { ...(existing.metaData as Record<string, unknown> || {}),
      ...(data.displayName !== undefined ? { displayName: data.displayName?.trim() || null } : {}),
      ...(data.requiresInvoicePdf !== undefined ? { requiresInvoicePdf: data.requiresInvoicePdf } : {}) };
  }
  if (data.brandId !== undefined) patch.brandId = data.brandId;
  if (data.logo !== undefined) patch.logo = data.logo;

  const [doc] = await db
    .update(couriers)
    .set(patch)
    .where(eq(couriers.id, id))
    .returning();
  if (!doc) throw new CourierError(404, "Courier not found");
  return doc;
}

export async function deleteCourier(id: string): Promise<void> {
  const [doc] = await db
    .delete(couriers)
    .where(eq(couriers.id, id))
    .returning();
  if (!doc) throw new CourierError(404, "Courier not found");
}

export async function toggleCourier(id: string): Promise<CourierRow> {
  const doc = await db.query.couriers.findFirst({ where: eq(couriers.id, id) });
  if (!doc) throw new CourierError(404, "Courier not found");

  const [updated] = await db
    .update(couriers)
    .set({ isEnabled: !doc.isEnabled, updatedAt: new Date() })
    .where(eq(couriers.id, id))
    .returning();
  return updated;
}
