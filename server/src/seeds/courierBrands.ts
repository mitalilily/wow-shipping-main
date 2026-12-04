import { isDirectExecution } from "../utils/isDirectExecution.js";
/**
 * Seeds `courier_brands` and maps every existing courier onto a brand.
 *
 * Couriers arrive from aggregators as service labels ("Delhivery Surface 5kg",
 * "Blue Dart Air", "SRX Priority Pro") — the brand is buried in the name. The
 * `match` patterns below pull it back out; anything unmatched is left with a
 * null brand_id and can be mapped by hand from the admin panel.
 *
 * Idempotent: brands upsert on slug, and courier mapping only fills rows whose
 * brand_id is still null, so an admin's manual mapping is never overwritten.
 *
 * Run:  npm run seed:courier-brands
 *       npm run seed:courier-brands -- --remap    (also re-maps already-mapped rows)
 */
import "dotenv/config";
import { eq, isNull, sql } from "drizzle-orm";
import { connectDB, disconnectDB, db } from "../config/db.js";
import { courierBrands, couriers } from "../db/schema.js";
import logger from "../config/logger.js";

const TAG = "[SeedCourierBrands]";

/** Google's favicon service — a dependable square logo for any brand domain. */
function favicon(domain: string): string {
  return `https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://${domain}&size=128`;
}

export interface BrandSeed {
  slug: string;
  name: string;
  logoUrl: string;
  /** Lower-cased substrings of `couriers.name` that identify this brand. */
  match: string[];
}

/**
 * Order matters — the first brand whose pattern hits wins. Keep the more
 * specific names above the generic ones (e.g. "shiprocket cargo" is matched by
 * cargox's "cargox" only because shiprocket's patterns don't include "cargo").
 */
export const BRAND_SEEDS: BrandSeed[] = [
  {
    slug: "delhivery",
    name: "Delhivery",
    logoUrl: "https://images.seeklogo.com/logo-png/35/2/delhivery-logo-png_seeklogo-356432.png",
    match: ["delhivery"],
  },
  {
    slug: "bluedart",
    name: "Blue Dart",
    // bluedart.com only publishes a 16×16 favicon, so favicon() returned an
    // unrecognisable blue smudge. This is the official wordmark as an SVG —
    // crisp at any mark size.
    logoUrl: "https://upload.wikimedia.org/wikipedia/commons/6/6c/Blue_Dart_Express_logo.svg",
    match: ["blue dart", "bluedart"],
  },
  {
    slug: "dtdc",
    name: "DTDC",
    logoUrl: "https://www.dtdc.com/wp-content/uploads/2025/08/favicon.png",
    match: ["dtdc"],
  },
  {
    slug: "ecom-express",
    name: "Ecom Express",
    logoUrl: favicon("www.ecomexpress.in"),
    match: ["ecom express", "ecom air", "ecom premium"],
  },
  {
    slug: "ekart",
    name: "Ekart Logistics",
    logoUrl:
      "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcRK3lx8d1DCKOUDLv7JcswXAYCAXLPbiGS4gw&s",
    match: ["ekart"],
  },
  {
    slug: "xpressbees",
    name: "Xpressbees",
    logoUrl:
      "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcR5DIXyf1ksuooW7rnfX-uTaCVtR-nM4Zpfqg&s",
    match: ["xpressbees", "expressbees"],
  },
  {
    slug: "shadowfax",
    name: "Shadowfax",
    logoUrl: favicon("shadowfax.in"),
    match: ["shadowfax"],
  },
  {
    slug: "amazon",
    name: "Amazon Shipping",
    logoUrl: favicon("www.amazon.in"),
    match: ["amazon"],
  },
  {
    slug: "aramex",
    name: "Aramex",
    logoUrl: favicon("www.aramex.com"),
    match: ["aramex"],
  },
  {
    slug: "fedex",
    name: "FedEx",
    logoUrl: favicon("www.fedex.com"),
    match: ["fedex"],
  },
  {
    slug: "india-post",
    name: "India Post",
    logoUrl: favicon("www.indiapost.gov.in"),
    match: ["india post"],
  },
  {
    slug: "ups",
    name: "UPS",
    logoUrl: favicon("www.ups.com"),
    match: ["ups "],
  },
  {
    slug: "cargox",
    name: "CargoX",
    logoUrl: favicon("www.shiprocket.in"),
    match: ["cargox", "air cargo x"],
  },
  {
    slug: "shiprocket",
    name: "Shiprocket",
    logoUrl:
      "https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://www.shiprocket.in&size=128",
    match: ["shiprocket", "srx ", "sr international"],
  },
  {
    slug: "rapido",
    name: "Rapido",
    logoUrl: favicon("www.rapido.bike"),
    match: ["rapido"],
  },
  {
    slug: "ola",
    name: "Ola",
    logoUrl: favicon("www.olacabs.com"),
    match: ["ola_quick", "srola"],
  },
  {
    slug: "uber",
    name: "Uber",
    logoUrl: favicon("www.uber.com"),
    match: ["uber"],
  },
  {
    slug: "qwqer",
    name: "Qwqer",
    logoUrl: favicon("qwqer.in"),
    match: ["qwqer"],
  },
  {
    slug: "loadshare",
    name: "Loadshare",
    logoUrl: favicon("www.loadshare.net"),
    match: ["loadshare"],
  },
  {
    slug: "yulu",
    name: "Yulu",
    logoUrl: favicon("www.yulu.bike"),
    match: ["yulu"],
  },
  {
    slug: "bounce",
    name: "Bounce",
    logoUrl: favicon("bounceshare.com"),
    match: ["bounce"],
  },
  {
    slug: "blitz",
    name: "Blitz",
    logoUrl: favicon("blitznow.in"),
    match: ["blitz"],
  },
  {
    slug: "skynet",
    name: "SkyNet",
    logoUrl: favicon("www.skynetworldwide.com"),
    match: ["sky net", "skynet"],
  },
  {
    slug: "dpworld",
    name: "DP World",
    logoUrl:
      "https://cdn.brandfetch.io/idDcPWYKZz/w/400/h/400/theme/dark/icon.jpeg?c=1bxid64Mup7aczewSAYMX&t=1772442687464",
    match: ["dp world", "dpworld"],
  },
  {
    slug: "shipexindia",
    name: "Shipex India",
    logoUrl:
      "https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://shipexindia.com&size=128",
    match: ["shipex"],
  },
  {
    slug: "porter",
    name: "Porter",
    logoUrl: favicon("porter.in"),
    match: ["porter"],
  },
  {
    slug: "dunzo",
    name: "Dunzo",
    logoUrl: favicon("www.dunzo.com"),
    match: ["dunzo"],
  },
];

/** First brand whose pattern appears in the courier name, or null. */
export function matchBrandSlug(courierName: string): string | null {
  const name = courierName.trim().toLowerCase();
  for (const brand of BRAND_SEEDS) {
    if (brand.match.some((p) => name.includes(p))) return brand.slug;
  }
  return null;
}

async function seed() {
  const remap = process.argv.includes("--remap");
  await connectDB();

  // 1. Upsert brands (name/logo refresh on re-run, slug is the key).
  for (const b of BRAND_SEEDS) {
    await db
      .insert(courierBrands)
      .values({ slug: b.slug, name: b.name, logoUrl: b.logoUrl })
      .onConflictDoUpdate({
        target: courierBrands.slug,
        set: { name: b.name, logoUrl: b.logoUrl, updatedAt: new Date() },
      });
  }
  logger.info(`${TAG} Upserted ${BRAND_SEEDS.length} brands`);

  const brandRows = await db.select().from(courierBrands);
  const idBySlug = new Map(brandRows.map((r) => [r.slug, r.id]));

  // 2. Map couriers. Without --remap only unmapped rows are touched, so manual
  //    admin assignments survive re-seeding.
  const targets = await db
    .select({ id: couriers.id, name: couriers.name })
    .from(couriers)
    .where(remap ? sql`true` : isNull(couriers.brandId));

  let mapped = 0;
  const unmatched: string[] = [];
  for (const c of targets) {
    const slug = matchBrandSlug(c.name);
    const brandId = slug ? idBySlug.get(slug) : undefined;
    if (!brandId) {
      unmatched.push(c.name);
      continue;
    }
    await db.update(couriers).set({ brandId, updatedAt: new Date() }).where(eq(couriers.id, c.id));
    mapped++;
  }

  logger.info(`${TAG} Mapped ${mapped}/${targets.length} courier(s) to a brand`);
  if (unmatched.length) {
    logger.warn(
      `${TAG} ${unmatched.length} courier(s) have no brand — map them from Admin → Couriers: ${unmatched.join(", ")}`,
    );
  }

  await disconnectDB();
}

if (isDirectExecution(import.meta.url)) seed().catch((err) => {
  logger.error(`${TAG} Failed`, err);
  process.exit(1);
});
