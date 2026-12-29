import { exchange } from "./inr.js";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { AppError } from "../utils/AppError.js";
import {
  internationalPlanMarkup,
  internationalSellerPlan,
} from "./internationalPricing.js";
import { m5cAccount } from "./m5cAccounts.js";
import {
  check,
  cleanArea,
  inDate,
  normalizeCode,
  purchaseQuote,
  validateCard,
} from "./purchaseMath.js";

export async function purchaseService(
  id: string,
  database: any = db,
  write = false,
) {
  check(
    typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id),
    "Select a courier from current rates",
  );
  const c = (
    await database.execute(
      sql`SELECT meta_data AS m,is_enabled,coalesce(nullif(meta_data->>'displayName',''),name) AS name FROM couriers WHERE id=${id}::uuid AND service_provider='m5c' AND business_type ? 'international' ${write ? sql`FOR UPDATE` : sql``}`,
    )
  ).rows[0];
  check(c?.m?.accountCode && c.m.serviceCode, "Select a configured courier");
  return { ...c, binding: JSON.stringify([c.m.accountCode, c.m.serviceCode]) };
}
export async function purchaseAccount(data: any) {
  if (!data.purchaseCourierId)
    throw new AppError(409, "Select an available courier and refresh rates.");
  const c = await purchaseService(data.purchaseCourierId);
  check(
    c.is_enabled && c.m.serviceCode === data.serviceCode,
    "Select a current service",
  );
  return c.m.accountCode as string;
}
export async function writeCard(
  tx: any,
  id: string,
  config: any,
  previous: string | null,
  actor: string | null,
) {
  const { binding } = await purchaseService(id, tx, true);
  const current = (
    await tx.execute(
      sql`SELECT revision FROM wow_purchase_cards WHERE courier_id=${id}::uuid`,
    )
  ).rows[0];
  if ((current?.revision ?? null) !== previous)
    throw new AppError(
      409,
      "Rates changed. Reopen this courier before updating.",
    );
  const revision = randomUUID(),
    json = JSON.stringify(validateCard(config));
  await tx.execute(sql`INSERT INTO wow_purchase_cards(courier_id,binding,revision,config) VALUES(${id},${binding},${revision},${json}::jsonb)
 ON CONFLICT(courier_id) DO UPDATE SET binding=excluded.binding,revision=excluded.revision,config=excluded.config,updated_at=now()`);
  await tx.execute(
    sql`INSERT INTO wow_purchase_history(courier_id,binding,revision,config,actor_id) VALUES(${id},${binding},${revision},${json}::jsonb,${actor})`,
  );
  return { revision };
}
export async function writeAreas(
  tx: any,
  id: string,
  rows: any[],
  remove?: { id: string; version: string },
) {
  await purchaseService(id, tx, true);
  if (remove) {
    check(
      /^\d+$/.test(remove.id) && /^[a-f0-9-]{36}$/i.test(remove.version),
      "Select an area",
    );
    const gone = await tx.execute(
      sql`DELETE FROM wow_purchase_areas WHERE id=${remove.id} AND version=${remove.version} AND courier_id=${id} RETURNING id`,
    );
    if (!gone.rows.length)
      throw new AppError(409, "Area changed. Refresh the list.");
  }
  check(
    Array.isArray(rows) && (rows.length || remove) && rows.length <= 30000,
    "Upload up to 30,000 rows at once",
  );
  const revision = randomUUID();
  if (rows.length) {
    const seen = new Set();
    const clean = rows.map((a, i) => {
      try {
        const r = cleanArea(a),
          key = JSON.stringify({ ...r, zone: "" });
        check(!seen.has(key), "Duplicate area");
        seen.add(key);
        return r;
      } catch (e) {
        throw new AppError(
          400,
          "Row " + (i + 1) + " · " + (e as Error).message,
        );
      }
    });
    const result =
      await tx.execute(sql`INSERT INTO wow_purchase_areas(courier_id,country,code,locality,mode,kind,zone,version)
 SELECT ${id}::uuid,t.*,${revision}::uuid FROM jsonb_to_recordset(${JSON.stringify(clean)}::jsonb) AS t(country text,code text,locality text,mode text,kind text,zone text)
 ON CONFLICT DO NOTHING RETURNING id`);
    if (result.rows.length !== clean.length)
      throw new AppError(
        409,
        "An area already exists. Edit it or remove duplicates before uploading.",
      );
  }
  await tx.execute(
    sql`INSERT INTO wow_area_revisions VALUES(${id},${revision}) ON CONFLICT(courier_id) DO UPDATE SET revision=excluded.revision`,
  );
  return { count: rows.length };
}
async function active(plan: string) {
  return (
    await db.execute<{id:string;name:string;logo:string|null;m:{accountCode:string;serviceCode:string};binding:string;from:string|null;until:string|null}>(sql`SELECT c.id,coalesce(c.logo,b.logo_url) AS logo,coalesce(nullif(c.meta_data->>'displayName',''),c.name) AS name,c.meta_data AS m,p.binding,p.config->>'from' AS "from",p.config->>'until' AS until
 FROM couriers c LEFT JOIN courier_brands b ON b.id=c.brand_id JOIN wow_purchase_cards p ON p.courier_id=c.id JOIN wowshipping_international_plan_couriers r ON r.courier_id=c.id
 WHERE c.is_enabled AND c.service_provider='m5c' AND r.plan_slug=${plan} AND r.markup_percent IS NOT NULL`)
  ).rows.filter(
    (r: any) =>
      inDate(r) &&
      r.binding === JSON.stringify([r.m.accountCode, r.m.serviceCode]),
  );
}
export async function hasPurchaseRates(user: string) {
  return !!(await active(await internationalSellerPlan(user))).length;
}
export async function pricePurchase(
  user: string,
  data: any,
  account: string,
  database: any = db,
  lock = false,
) {
  return pricePlanPurchase(await internationalSellerPlan(user, database, lock), data, account, database, lock);
}
async function pricePlanPurchase(
  plan: string,
  data: any,
  account: string,
  database: any = db,
  lock = false,
  allowCountryEstimate = false,
) {
  const id = data.purchaseCourierId;
  check(
    typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id),
    "Select a courier",
  );
  const policy = await internationalPlanMarkup("m5c", plan, id, database, lock);
  const c = await purchaseService(id, database);
  check(
    c.is_enabled &&
      c.m.accountCode === account &&
      c.m.serviceCode === data.serviceCode,
    "Select an available service",
  );
  const card = (
    await database.execute(
      sql`SELECT p.*,a.revision AS area_revision FROM wow_purchase_cards p LEFT JOIN wow_area_revisions a USING(courier_id) WHERE p.courier_id=${id}`,
    )
  ).rows[0];
  if (!card || card.binding !== c.binding)
    throw new AppError(409, "Rates unavailable for this service");
  const areas = !normalizeCode(data.postalCode) ? [] : (
    await database.execute(
      sql`SELECT country,code,mode,kind,zone,locality FROM wow_purchase_areas WHERE courier_id=${id} AND country=${data.country} AND (code=${normalizeCode(data.postalCode)} OR (country='US' AND code=left(${normalizeCode(data.postalCode)},5)) OR mode<>'exact')`,
    )
  ).rows;
  const config: any = card.config;
  const snapshot = await exchange();
  const result = purchaseQuote(
    { ...config, fx: { ...snapshot.rates, ...config.fx } },
    data,
    areas,
    policy,
    allowCountryEstimate,
  );
  return {
    ...result,
    revision:
      card.revision +
      "." +
      (card.area_revision || "") +
      "." +
      JSON.stringify(result.breakdown.fx),
    rateId: id,
    name: c.name,
  };
}
export async function purchaseOffers(user: string, data: any) {
  return purchaseOffersForPlan(await internationalSellerPlan(user), data);
}
export async function purchaseOffersForPlan(plan: string, data: any, allowCountryEstimate = false) {
  const quotes: any[] = [];
  let warning: string | undefined;
  const accounts = new Set();
  for (const row of await active(plan)) {
    try {
      const account = row.m.accountCode;
      if (!accounts.has(account)) {
        await m5cAccount(account);
        accounts.add(account);
      }
      const serviceCode = row.m.serviceCode;
      const result = await pricePlanPurchase(
        plan,
        { ...data, serviceCode, purchaseCourierId: row.id },
        account,
        db,
        false,
        allowCountryEstimate,
      );
      quotes.push({
        carrier: "m5c",
        bookable: !(allowCountryEstimate && !normalizeCode(data.postalCode)),
        ...(allowCountryEstimate && !normalizeCode(data.postalCode)
          ? { quoteBasis: "Country estimate. Postal-zone coverage and surcharges require a destination postcode." }
          : {}),
        id: row.id,
        name: row.name,
        logo: row.logo,
        serviceCode,
        total: result.price.sellingTotalMinor / 100,
        currency: "INR",
        chargeableWeight: result.chargeableWeight,
      });
    } catch (e) {
      if (e instanceof AppError && (e.message.includes("suburb")||e.message.includes("currency conversion")))
        warning = e.message;
      else if (!(e instanceof AppError) || e.status >= 500)
        warning = "Some courier rates are temporarily unavailable.";
    }
  }
  return { quotes, warning };
}
