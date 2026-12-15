/** Downloads published GeoNames data, never carrier coverage. Run outside API startup. */
import "dotenv/config";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createInterface } from "node:readline";
import yauzl from "yauzl";
import { sql } from "drizzle-orm";
import { connectDB, disconnectDB, db } from "../config/db.js";
import {
  ensureGlobalPostcodeSchema,
  parseGeonamesPostcode,
  normalizePostcode,
  PARTIAL_POSTCODE_COUNTRIES,
  PREFIX_POSTCODE_COUNTRIES,
} from "../services/globalPostcodes.js";

const SOURCE = "https://download.geonames.org/export/zip/";
const temp = await mkdtemp(join(tmpdir(), "wow-postcodes-"));
const only = process.env.POSTCODE_IMPORT_COUNTRIES?.split(",")
  .map((s) => s.trim().toUpperCase())
  .filter(Boolean);
if (only?.some((c) => !/^[A-Z]{2}$/.test(c)))
  throw new Error(
    "POSTCODE_IMPORT_COUNTRIES must contain comma-separated ISO codes",
  );

async function download(name: string) {
  const response = await fetch(SOURCE + name, {
    signal: AbortSignal.timeout(180000),
  });
  if (!response.ok || !response.body)
    throw new Error(
      `Postcode download failed: ${name} HTTP ${response.status}`,
    );
  const path = join(temp, name);
  await pipeline(
    Readable.fromWeb(response.body as any),
    createWriteStream(path),
  );
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return { path, sha256: hash.digest("hex") };
}

async function eachLine(
  path: string,
  consume: (line: string) => Promise<void>,
) {
  const zip = await new Promise<yauzl.ZipFile>((resolve, reject) =>
    yauzl.open(path, { lazyEntries: true }, (error, archive) =>
      error || !archive ? reject(error) : resolve(archive),
    ),
  );
  try {
    await new Promise<void>((resolve, reject) => {
      zip.on("error", reject);
      zip.on("end", resolve);
      zip.on("entry", (entry: yauzl.Entry) => {
        if (
          !/\.(txt|csv)$/.test(entry.fileName) ||
          /readme/i.test(entry.fileName)
        ) {
          zip.readEntry();
          return;
        }
        if (entry.uncompressedSize > 2_000_000_000) {
          reject(new Error("Unexpected postcode archive size"));
          return;
        }
        zip.openReadStream(entry, (error, stream) => {
          if (error || !stream) {
            reject(error);
            return;
          }
          void (async () => {
            for await (const line of createInterface({
              input: stream,
              crlfDelay: Infinity,
            }))
              await consume(line);
            zip.readEntry();
          })().catch(reject);
        });
      });
      zip.readEntry();
    });
  } finally {
    zip.close();
  }
}

await connectDB();
try {
  await ensureGlobalPostcodeSchema();
  const listing = await fetch(SOURCE, { signal: AbortSignal.timeout(30000) });
  if (!listing.ok) throw new Error("Cannot read postcode source index");
  const index = await listing.text();
  const full = ["CA", "GB", "NL"].filter(
    (c) => index.includes(`${c}_full.csv.zip`) && (!only || only.includes(c)),
  );
  const baseName = only?.length === 1 ? `${only[0]}.zip` : "allCountries.zip";
  const files = [baseName, ...full.map((c) => `${c}_full.csv.zip`)];
  // One atomic replacement per archive. Existing production directory survives download/parse failures.
  for (const file of files) {
    const archive = await download(file);
    const fullCountry = file.match(/^([A-Z]{2})_full/)?.[1];
    const partial = new Set<string>();
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended('wowshipping-global-postcode-import',0))`,
      );
      await tx.execute(
        sql`CREATE TEMP TABLE wow_postcodes_stage (LIKE wowshipping_global_postcodes INCLUDING DEFAULTS) ON COMMIT DROP`,
      );
      let batch: any[] = [];
      const flush = async () => {
        if (!batch.length) return;
        await tx.execute(sql`INSERT INTO wow_postcodes_stage(country_code,postal_code,normalized_code,locality,region,district,precision,source)
          SELECT country,postcode,normalized,locality,region,district,precision,'GeoNames'
          FROM jsonb_to_recordset(${JSON.stringify(batch)}::jsonb) AS x(country text,postcode text,normalized text,locality text,region text,district text,precision text)`);
        batch = [];
      };
      await eachLine(archive.path, async (line) => {
        const row = parseGeonamesPostcode(line, fullCountry);
        if (!row || (only && !only.includes(row.country))) return;
        if (row.precision === "prefix") partial.add(row.country);
        batch.push({ ...row, normalized: normalizePostcode(row.postcode) });
        if (batch.length >= 2000) await flush();
      });
      await flush();
      const countries = (
        await tx.execute(
          sql`SELECT country_code,count(*)::int AS n FROM wow_postcodes_stage GROUP BY country_code`,
        )
      ).rows;
      if (!countries.length)
        throw new Error(
          `No international postcode records in ${file}; existing directory retained`,
        );
      await tx.execute(
        sql`DELETE FROM wowshipping_global_postcodes WHERE country_code IN (SELECT DISTINCT country_code FROM wow_postcodes_stage)`,
      );
      await tx.execute(
        sql`INSERT INTO wowshipping_global_postcodes SELECT DISTINCT * FROM wow_postcodes_stage ON CONFLICT DO NOTHING`,
      );
      for (const record of countries) {
        const country = String(record.country_code);
        const count = (
          await tx.execute(
            sql`SELECT count(*)::int AS n FROM wowshipping_global_postcodes WHERE country_code=${country}`,
          )
        ).rows[0].n;
        const coverage =
          partial.has(country) ||
          PARTIAL_POSTCODE_COUNTRIES.has(country) ||
          (PREFIX_POSTCODE_COUNTRIES.has(country) && fullCountry !== country)
            ? "partial"
            : "available";
        await tx.execute(sql`INSERT INTO wowshipping_postcode_imports(country_code,record_count,coverage,source_url,source_sha256)
          VALUES(${country},${Number(count)},${coverage},${SOURCE + file},${archive.sha256})
          ON CONFLICT(country_code) DO UPDATE SET record_count=excluded.record_count,coverage=excluded.coverage,source_url=excluded.source_url,source_sha256=excluded.source_sha256,imported_at=now()`);
      }
    });
    console.log(JSON.stringify({ imported: file, sha256: archive.sha256 }));
  }
  const summary = (
    await db.execute(
      sql`SELECT count(*)::int AS countries,sum(record_count)::bigint AS locality_records FROM wowshipping_postcode_imports`,
    )
  ).rows[0];
  console.log(
    JSON.stringify({
      directory: summary,
      serviceability: "Not checked; courier confirms coverage",
    }),
  );
} finally {
  await disconnectDB();
  await rm(temp, { recursive: true, force: true });
}
