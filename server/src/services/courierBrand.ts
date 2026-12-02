import { asc, count, eq, inArray, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { courierBrands, couriers } from "../db/schema.js";
import { AppError } from "../utils/AppError.js";

export class CourierBrandError extends AppError {
  constructor(status: number, message: string) {
    super(status, message);
    this.name = "CourierBrandError";
  }
}

export interface CourierBrandListItem {
  id: string;
  slug: string;
  name: string;
  logoUrl: string | null;
  isActive: boolean;
  /** How many couriers currently point at this brand. */
  courierCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export async function listCourierBrands(opts?: {
  activeOnly?: boolean;
}): Promise<{ brands: CourierBrandListItem[] }> {
  const rows = await db
    .select({
      id: courierBrands.id,
      slug: courierBrands.slug,
      name: courierBrands.name,
      logoUrl: courierBrands.logoUrl,
      isActive: courierBrands.isActive,
      createdAt: courierBrands.createdAt,
      updatedAt: courierBrands.updatedAt,
      courierCount: sql<number>`count(${couriers.id})::int`,
    })
    .from(courierBrands)
    .leftJoin(couriers, eq(couriers.brandId, courierBrands.id))
    .where(opts?.activeOnly ? eq(courierBrands.isActive, true) : undefined)
    .groupBy(courierBrands.id)
    .orderBy(asc(courierBrands.name));

  return { brands: rows };
}

/**
 * brandId → { name, logoUrl } for the given ids, in one query.
 * Used wherever courier payloads need their brand mark resolved.
 */
export async function getBrandMap(
  ids: Array<string | null | undefined>,
): Promise<Map<string, { name: string; logoUrl: string | null }>> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!unique.length) return new Map();
  const rows = await db
    .select({ id: courierBrands.id, name: courierBrands.name, logoUrl: courierBrands.logoUrl })
    .from(courierBrands)
    .where(inArray(courierBrands.id, unique));
  return new Map(rows.map((r) => [r.id, { name: r.name, logoUrl: r.logoUrl }]));
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

export async function createCourierBrand(data: {
  name: string;
  slug?: string;
  logoUrl?: string | null;
  isActive?: boolean;
}) {
  const slug = slugify(data.slug || data.name);
  if (!slug) throw new CourierBrandError(400, "Brand slug could not be derived from the name");

  const existing = await db.query.courierBrands.findFirst({ where: eq(courierBrands.slug, slug) });
  if (existing) throw new CourierBrandError(409, `Brand "${slug}" already exists`);

  const [doc] = await db
    .insert(courierBrands)
    .values({
      slug,
      name: data.name.trim(),
      logoUrl: data.logoUrl?.trim() || null,
      isActive: data.isActive ?? true,
    })
    .returning();
  return doc;
}

export async function updateCourierBrand(
  id: string,
  data: { name?: string; logoUrl?: string | null; isActive?: boolean },
) {
  const patch: Partial<typeof courierBrands.$inferInsert> = { updatedAt: new Date() };
  if (data.name !== undefined) patch.name = data.name.trim();
  if (data.logoUrl !== undefined) patch.logoUrl = data.logoUrl?.trim() || null;
  if (data.isActive !== undefined) patch.isActive = data.isActive;

  const [doc] = await db
    .update(courierBrands)
    .set(patch)
    .where(eq(courierBrands.id, id))
    .returning();
  if (!doc) throw new CourierBrandError(404, "Courier brand not found");
  return doc;
}

/** Deleting a brand un-maps its couriers (FK is ON DELETE SET NULL) rather than removing them. */
export async function deleteCourierBrand(id: string): Promise<{ unmappedCouriers: number }> {
  const [{ value: mapped } = { value: 0 }] = await db
    .select({ value: count() })
    .from(couriers)
    .where(eq(couriers.brandId, id));

  const [doc] = await db.delete(courierBrands).where(eq(courierBrands.id, id)).returning();
  if (!doc) throw new CourierBrandError(404, "Courier brand not found");
  return { unmappedCouriers: mapped };
}
