import { sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { postalCountries } from "../data/postalCountries.js";
import { AppError } from "../utils/AppError.js";

export const POSTCODE_SOURCE = "GeoNames";
export const PARTIAL_POSTCODE_COUNTRIES = new Set([
  "AR",
  "BR",
  "CL",
  "CN",
  "IE",
  "MT",
]);
export const PREFIX_POSTCODE_COUNTRIES = new Set(["CA", "GB", "NL"]);
export const normalizePostcode = (value: string) =>
  value
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "");
export type PostcodeRow = {
  country: string;
  postcode: string;
  locality: string;
  region: string;
  district: string;
  precision: "postcode" | "prefix";
};

export function parseGeonamesPostcode(
  line: string,
  fullCountry?: string,
): PostcodeRow | null {
  const fields = line.replace(/^\uFEFF/, "").split("\t");
  const [country, postcode, locality, region, , district] = fields;
  if (
    !/^[A-Z]{2}$/.test(country || "") ||
    country === "IN" ||
    !postcode?.trim() ||
    !locality?.trim()
  )
    return null;
  if (
    !postalCountries.some((c) => c.code === country) ||
    (fullCountry && country !== fullCountry)
  )
    return null;
  if (
    postcode.length > 32 ||
    locality.length > 300 ||
    (region || "").length > 300
  )
    throw new Error("Unexpected postcode data format");
  const prefix =
    PARTIAL_POSTCODE_COUNTRIES.has(country) ||
    (PREFIX_POSTCODE_COUNTRIES.has(country) && fullCountry !== country);
  return {
    country,
    postcode: postcode.trim(),
    locality: locality.trim(),
    region: (region || "").trim(),
    district: (district || "").trim(),
    precision: prefix ? "prefix" : "postcode",
  };
}

export async function ensureGlobalPostcodeSchema(database: any = db) {
  await database.transaction(async (tx: any) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended('wowshipping-global-postcodes-v1',0))`,
    );
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wowshipping_global_postcodes (
      country_code varchar(2) NOT NULL, postal_code text NOT NULL, normalized_code text NOT NULL,
      locality text NOT NULL, region text NOT NULL DEFAULT '', district text NOT NULL DEFAULT '',
      precision text NOT NULL CHECK(precision IN ('postcode','prefix')), source text NOT NULL,
      imported_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(country_code,postal_code,locality,region,district))`);
    await tx.execute(
      sql`CREATE INDEX IF NOT EXISTS wowshipping_global_postcodes_lookup ON wowshipping_global_postcodes(country_code,normalized_code text_pattern_ops)`,
    );
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wowshipping_manual_postcodes (
      country_code varchar(2) NOT NULL, postal_code text NOT NULL, normalized_code text NOT NULL,
      locality text NOT NULL, region text NOT NULL DEFAULT '', district text NOT NULL DEFAULT '',
      created_by uuid NOT NULL, imported_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(country_code,normalized_code,locality,region,district))`);
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS wowshipping_postcode_imports (
      country_code varchar(2) PRIMARY KEY, record_count integer NOT NULL,
      coverage text NOT NULL, source_url text NOT NULL, source_sha256 text NOT NULL,
      imported_at timestamptz NOT NULL DEFAULT now())`);
  });
}

export async function globalPostcodeCountries(database: any = db) {
  const result = await database.execute(
    sql`SELECT country_code,record_count,coverage,imported_at FROM wowshipping_postcode_imports`,
  );
  const imports = new Map(result.rows.map((r: any) => [r.country_code, r]));
  const manual = new Map(
    (
      await database.execute(
        sql`SELECT m.country_code,count(*)::int AS n,sum(CASE WHEN EXISTS (SELECT 1 FROM wowshipping_global_postcodes p WHERE p.country_code=m.country_code AND p.normalized_code=m.normalized_code AND p.locality=m.locality AND p.region=m.region AND p.district=m.district) THEN 1 ELSE 0 END)::int AS overlaps FROM wowshipping_manual_postcodes m GROUP BY m.country_code`,
      )
    ).rows.map((r: any) => [r.country_code, r]),
  );
  return postalCountries
    .filter((c) => c.code !== "IN")
    .map((country) => {
      const record = imports.get(country.code) as any;
      return {
        ...country,
        count:
          (record?.record_count || 0) +
          Number((manual.get(country.code) as any)?.n || 0) -
          Number((manual.get(country.code) as any)?.overlaps || 0),
        manualCount: Number((manual.get(country.code) as any)?.n || 0),
        coverage:
          record?.coverage ||
          (manual.has(country.code) ? "manual" : "not_loaded"),
        updatedAt: record?.imported_at || null,
      };
    });
}

export function postcodeSearchInput(query: Record<string, any>) {
  const country = String(query.country || "").toUpperCase();
  if (country === "IN" || !postalCountries.some((c) => c.code === country))
    throw new AppError(400, "Select an international country or territory");
  const search = String(query.search || "").trim();
  if (search.length > 100)
    throw new AppError(400, "Search must be at most 100 characters");
  const page = Number(query.page || 1),
    limit = Number(query.limit || 50);
  if (
    !Number.isInteger(page) ||
    page < 1 ||
    page > 100000 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 200
  )
    throw new AppError(400, "Invalid directory page");
  return { country, search, page, limit };
}

export async function searchGlobalPostcodes(
  query: Record<string, any>,
  database: any = db,
) {
  const { country, search, page, limit } = postcodeSearchInput(query);
  const escapeLike = (value: string) => value.replace(/[\\%_]/g, "\\$&");
  const code = escapeLike(normalizePostcode(search)) + "%";
  const locality = "%" + escapeLike(search) + "%";
  const filter = search
    ? sql`AND (normalized_code LIKE ${code} OR locality ILIKE ${locality} OR region ILIKE ${locality})`
    : sql``;
  const directory = sql`WITH directory AS (
    SELECT postal_code,normalized_code,locality,region,district,'postcode' AS precision,'Manual' AS source,imported_at
      FROM wowshipping_manual_postcodes WHERE country_code=${country}
    UNION ALL
    SELECT p.postal_code,p.normalized_code,p.locality,p.region,p.district,p.precision,p.source,p.imported_at
      FROM wowshipping_global_postcodes p WHERE p.country_code=${country}
      AND NOT EXISTS (SELECT 1 FROM wowshipping_manual_postcodes m WHERE m.country_code=p.country_code AND m.normalized_code=p.normalized_code AND m.locality=p.locality AND m.region=p.region AND m.district=p.district))`;
  const count = (
    await database.execute(
      sql`${directory} SELECT count(*)::int AS total FROM directory WHERE true ${filter}`,
    )
  ).rows[0];
  const result = await database.execute(
    sql`${directory} SELECT postal_code AS postcode,locality,region,district,precision,source,imported_at FROM directory WHERE true ${filter} ORDER BY postal_code,locality,region,district LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
  );
  return {
    records: result.rows,
    pagination: { page, limit, total: count.total },
    serviceability: "not_checked",
    message:
      "Address directory only. Courier coverage is checked separately; a missing postcode does not mean delivery is unavailable.",
  };
}

export function validateManualPostcode(input: any) {
  const result: Record<string, string> = {};
  for (const key of ["country", "postcode", "locality", "region", "district"]) {
    if (input?.[key] !== undefined && typeof input[key] !== "string")
      throw new AppError(400, "Enter valid postcode address fields");
    result[key] = String(input?.[key] || "").trim();
    if (
      result[key].length > (key === "postcode" ? 32 : 300) ||
      /[\x00-\x1f\x7f]/.test(result[key])
    )
      throw new AppError(400, `Invalid ${key}`);
  }
  result.country = result.country.toUpperCase();
  if (
    result.country === "IN" ||
    !postalCountries.some((c) => c.code === result.country)
  )
    throw new AppError(400, "Select an international country");
  if (
    !/^[\p{L}\p{N}][\p{L}\p{N} /-]*$/u.test(result.postcode) ||
    !result.locality
  )
    throw new AppError(400, "Postcode and city/locality are required");
  return result;
}
export async function addManualPostcode(
  input: any,
  actorId: string,
  database: any = db,
) {
  const row = validateManualPostcode(input);
  const record =
    await database.execute(sql`INSERT INTO wowshipping_manual_postcodes(country_code,postal_code,normalized_code,locality,region,district,created_by)
    VALUES(${row.country},${row.postcode},${normalizePostcode(row.postcode)},${row.locality},${row.region},${row.district},${actorId}::uuid)
    ON CONFLICT(country_code,normalized_code,locality,region,district) DO NOTHING RETURNING postal_code`);
  return { created: record.rows.length === 1, record: row };
}
