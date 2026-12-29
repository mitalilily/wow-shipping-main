import { randomUUID, createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { platformSettings, wallets } from "../db/schema.js";
import { AppError } from "../utils/AppError.js";
import { openInternational } from "./international.js";
import {
  createWalletTransactionInTransaction,
  TransactionType,
} from "./wallet.js";

export const INTERNATIONAL_PRICING_VERSION = 3;
export type InternationalPrice = {
  version: 3;
  courierId: string;
  plan: string;
  currency: "INR";
  providerCostMinor: number;
  markupMinor: number;
  sellingTotalMinor: number;
  markupPercent: number;
  policyId: string;
  preTax?: { freightMinor:number; taxPercent:number };
};

/** Integer minor units: never accept prices or markup from the browser. */
export function internationalPrice(
  value: unknown,
  policy: MarkupPolicy,
  currency = "INR",
  preTax?: InternationalPrice["preTax"],
): InternationalPrice {
  validateMarkup(policy.percent);
  if (!policy.id || !policy.plan || !policy.courierId)
    throw new AppError(409, "Configure international pricing before quoting.");
  // Carrier JSON numbers may include IEEE-754 addition tails (e.g.
  // 3532.6400000000003). Normalize numeric precision before decimal-to-paise
  // parsing; preserve strict validation of string amounts and currencies.
  const text = typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1_000_000_000
    ? value.toFixed(6)
    : String(value ?? "").trim();
  if (currency !== "INR" || !/^\d+(?:\.\d{1,6})?$/.test(text))
    throw new AppError(
      502,
      "Courier returned an unsupported or invalid quote. Request fresh rates.",
    );
  const [whole, fraction = ""] = text.split(".");
  const minor =
    BigInt(whole) * 100n +
    BigInt((fraction + "00").slice(0, 2)) +
    (Number(fraction[2] || 0) >= 5 ? 1n : 0n);
  if (minor <= 0n || minor > 100_000_000_000n)
    throw new AppError(
      502,
      "Courier returned an invalid quote amount. Request fresh rates.",
    );
  const percentOf = (base: bigint, pct: number) => (base * BigInt(Math.round(pct * 100)) + 5000n) / 10000n;
  if (preTax) {
    validateMarkup(preTax.taxPercent);
    if (!Number.isSafeInteger(preTax.freightMinor) || preTax.freightMinor <= 0 || preTax.taxPercent > 100)
      throw new AppError(409, "Invalid pre-tax price");
  }
  const freight = preTax ? BigInt(preTax.freightMinor) : minor;
  if (preTax && freight + percentOf(freight,preTax.taxPercent) !== minor)
    throw new AppError(409, "Purchase tax changed. Refresh rates.");
  const markup = percentOf(freight,policy.percent);
  const selling = freight + markup + (preTax ? percentOf(freight + markup,preTax.taxPercent) : 0n);
  return {
    version: 3,
    courierId: policy.courierId,
    plan: policy.plan,
    currency: "INR",
    providerCostMinor: Number(minor),
    markupMinor: Number(markup),
    sellingTotalMinor: Number(selling),
    ...(preTax ? {preTax} : {}),
    markupPercent: policy.percent,
    policyId: policy.id,
  };
}

export function assertAcceptedPrice(
  price: InternationalPrice | undefined,
  accepted: unknown,
  policy: MarkupPolicy,
) {
  if (
    !price ||
    price.policyId !== policy.id ||
    price.plan !== policy.plan ||
    price.courierId !== policy.courierId ||
    price.markupPercent !== policy.percent ||
    price.version !== INTERNATIONAL_PRICING_VERSION ||
    internationalPrice(price.providerCostMinor / 100, {
      plan: price.plan,
      courierId: price.courierId,
      percent: price.markupPercent,
      id: price.policyId,
    }, "INR", price.preTax).sellingTotalMinor !== price.sellingTotalMinor
  )
    throw new AppError(
      409,
      "Pricing has changed. Load a fresh quote before booking.",
    );
  if (
    typeof accepted !== "number" ||
    !Number.isFinite(accepted) ||
    accepted !== price.sellingTotalMinor / 100
  )
    throw new AppError(
      409,
      "Confirm the current displayed shipping price before booking.",
    );
  return price;
}

/** Explicit allowlists keep provider charge breakdowns and notes off seller APIs. */
export function sellerShipmozoOffer(offer: any, price: InternationalPrice) {
  return {
    id: String(offer.id),
    name: String(offer.name || "Courier service"),
    total: price.sellingTotalMinor / 100,
    currency: price.currency,
    automaticPickup: offer.pickups_automatically_scheduled,
    estimatedDelivery: offer.estimated_delivery,
  };
}
export function sellerSkynetRate(rate: any, price: InternationalPrice) {
  return {
    id: rate.id,
    code: rate.code,
    serviceCode: rate.serviceCode,
    name: rate.name,
    bookable: rate.bookable,
    quoteBasis: "Country and actual-weight quote. Postal-code coverage, volumetric weight and remote-area surcharges are confirmed by the courier at booking/billing.",
    total: price.sellingTotalMinor / 100,
    currency: price.currency,
  };
}

export type MarkupPolicy = {
  id: string;
  percent: number;
  plan: string;
  courierId: string;
};
export function validateMarkup(percent: unknown): asserts percent is number {
  if (
    typeof percent !== "number" ||
    !Number.isFinite(percent) ||
    percent < 0 ||
    percent > 1000 ||
    Math.abs(percent * 100 - Math.round(percent * 100)) > 0.000001
  )
    throw new AppError(
      400,
      "Enter a markup percentage from 0 to 1000 with at most two decimals.",
    );
}
export const INTERNATIONAL_PRICING_PROVIDERS = ["shipmozo", "skynet", "m5c"];
export async function internationalSellerPlan(
  userId: string,
  database: any = db,
  lock = false,
) {
  const seller = (
    await database.execute(
      sql`SELECT coalesce(plan,'basic') AS plan FROM users WHERE id=${userId}::uuid ${lock ? sql`FOR SHARE` : sql``}`,
    )
  ).rows[0];
  if (!seller) throw new AppError(404, "Seller not found");
  const active = (
    await database.execute(
      sql`SELECT slug FROM plans WHERE slug=${seller.plan} AND is_active=true ${lock ? sql`FOR SHARE` : sql``}`,
    )
  ).rows[0];
  if (!active)
    throw new AppError(
      409,
      "Your pricing plan is unavailable. Contact your account manager.",
    );
  return String(seller.plan);
}
function policyFromRow(row: any, plan: string): MarkupPolicy {
  validateMarkup(Number(row.markup_percent));
  const m = row.meta_data || {};
  const binding = createHash("sha256")
    .update(
      JSON.stringify([
        m.serviceProviderId,
        m.courierId,
        m.serviceCode,
        m.accountCode,
        m.customerCode,
      ]),
    )
    .digest("hex");
  return {
    id: `${row.revision}.${binding}`,
    percent: Number(row.markup_percent),
    plan,
    courierId: row.courier_id,
  };
}
export async function internationalPlanMarkup(
  carrier: string,
  plan: string,
  courierId: string,
  database: any = db,
  lock = false,
): Promise<MarkupPolicy> {
  const row = (
    await database.execute(sql`SELECT r.*,c.meta_data FROM wowshipping_international_plan_couriers r JOIN couriers c ON c.id=r.courier_id
    JOIN plans p ON p.slug=r.plan_slug WHERE r.plan_slug=${plan} AND r.courier_id=${courierId}::uuid
      AND c.service_provider=${carrier} AND c.is_enabled=true AND p.is_active=true AND r.markup_percent IS NOT NULL
      ${lock ? sql`FOR SHARE OF r,c,p` : sql``}`)
  ).rows[0];
  if (!row)
    throw new AppError(
      409,
      "This courier has no configured rate on your assigned plan. Contact your account manager.",
    );
  return policyFromRow(row, plan);
}
export async function internationalMarkup(
  carrier: string,
  userId: string,
  courierId: string,
  database: any = db,
  lock = false,
) {
  return internationalPlanMarkup(
    carrier,
    await internationalSellerPlan(userId, database, lock),
    courierId,
    database,
    lock,
  );
}
export async function addInternationalPlanCourier(
  plan: string,
  courierId: string,
  database: any = db,
) {
  if (!/^[a-f0-9-]{36}$/i.test(courierId || ""))
    throw new AppError(400, "Select a courier");
  await database.transaction(async (tx: any) => {
    if (
      !(
        await tx.execute(
          sql`SELECT id FROM plans WHERE slug=${plan} AND is_active=true FOR SHARE`,
        )
      ).rows.length
    )
      throw new AppError(400, "Select an active plan");
    if (
      !(
        await tx.execute(
          sql`SELECT id FROM couriers WHERE id=${courierId}::uuid AND business_type ? 'international' FOR SHARE`,
        )
      ).rows.length
    )
      throw new AppError(400, "Select an international courier");
    await tx.execute(
      sql`INSERT INTO wowshipping_international_plan_couriers(plan_slug,courier_id,revision) VALUES(${plan},${courierId}::uuid,${randomUUID()}::uuid) ON CONFLICT DO NOTHING`,
    );
  });
  return { added: true };
}
export async function removeInternationalPlanCourier(
  plan: string,
  courierId: string,
  database: any = db,
) {
  if (!/^[a-f0-9-]{36}$/i.test(courierId || ""))
    throw new AppError(400, "Invalid courier");
  await database.execute(
    sql`DELETE FROM wowshipping_international_plan_couriers WHERE plan_slug=${plan} AND courier_id=${courierId}::uuid`,
  );
  return { removed: true };
}
export async function setInternationalMarkup(
  carrier: string,
  percent: unknown,
  plan: string,
  courierId: string,
) {
  validateMarkup(percent);
  if (
    !INTERNATIONAL_PRICING_PROVIDERS.includes(carrier) ||
    !/^[a-f0-9-]{36}$/i.test(courierId || "")
  )
    throw new AppError(400, "Select an added courier");
  const result =
    await db.execute(sql`UPDATE wowshipping_international_plan_couriers r SET markup_percent=${percent},revision=${randomUUID()}::uuid,updated_at=now()
    FROM couriers c,plans p WHERE r.plan_slug=${plan} AND r.courier_id=${courierId}::uuid AND c.id=r.courier_id AND c.service_provider=${carrier} AND p.slug=r.plan_slug AND p.is_active=true RETURNING r.courier_id`);
  if (!result.rows.length)
    throw new AppError(
      409,
      "Add this courier to the selected plan before setting its rate",
    );
  return { saved: true };
}
export async function internationalOfferRules(
  carrier: string,
  userId: string,
  account: { accountId?: string; customerCode?: string },
) {
  return internationalPlanOfferRules(carrier, await internationalSellerPlan(userId), account);
}
export async function internationalPlanOfferRules(
  carrier: string,
  plan: string,
  account: { accountId?: string; customerCode?: string },
) {
  const rows = (
    await db.execute(sql`SELECT r.*,c.meta_data,coalesce(c.logo,b.logo_url) AS logo,coalesce(nullif(c.meta_data->>'displayName',''),c.name) AS display_name FROM wowshipping_international_plan_couriers r JOIN couriers c ON c.id=r.courier_id LEFT JOIN courier_brands b ON b.id=c.brand_id
    JOIN plans p ON p.slug=r.plan_slug
    WHERE r.plan_slug=${plan} AND p.is_active AND c.service_provider=${carrier} AND c.is_enabled=true AND r.markup_percent IS NOT NULL`)
  ).rows;
  return rows
    .filter((r: any) =>
      carrier === "shipmozo"
        ? r.meta_data?.serviceProviderId === account.accountId
        : r.meta_data?.customerCode === account.customerCode,
    )
    .map((r: any) => ({
      displayName: String(r.display_name),
      logo: r.logo || null,
      remoteId: String(
        carrier === "shipmozo"
          ? r.meta_data?.courierId
          : r.meta_data?.serviceCode,
      ),
      policy: policyFromRow(r, plan),
    }));
}
export async function hasInternationalPlanPricing(
  carrier: string,
  userId: string,
) {
  if (carrier === "m5c") return (await import("./purchaseRates.js")).hasPurchaseRates(userId);
  if (!["shipmozo", "skynet"].includes(carrier)) return false;
  const plan = await internationalSellerPlan(userId);
  return !!(
    await db.execute(
      sql`SELECT r.courier_id FROM wowshipping_international_plan_couriers r JOIN couriers c ON c.id=r.courier_id WHERE r.plan_slug=${plan} AND c.service_provider=${carrier} AND c.is_enabled=true AND r.markup_percent IS NOT NULL LIMIT 1`,
    )
  ).rows.length;
}

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export async function reserveInternationalCharge(
  tx: Transaction,
  input: {
    orderId: string;
    userId: string;
    carrier: string;
    quoteId: string;
    price: InternationalPrice;
  },
) {
  assertAcceptedPrice(
    input.price,
    input.price.sellingTotalMinor / 100,
    await internationalMarkup(
      input.carrier,
      input.userId,
      input.price.courierId,
      tx,
      true,
    ),
  );
  const wallet = await tx.query.wallets.findFirst({
    where: eq(wallets.userId, input.userId),
  });
  if (!wallet || wallet.currency !== "INR")
    throw new AppError(
      400,
      "An INR shipping wallet is required. Contact support.",
    );
  const shippingTotal = input.price.sellingTotalMinor / 100;
  if (Number(wallet.balance) < shippingTotal) {
    const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
    throw new AppError(400, `Insufficient wallet balance for the ${inr.format(shippingTotal)} shipping charge.`);
  }
  // This is committed together with the existing single-submission booking journal.
  // A timeout keeps the debit pending for reconciliation, never an automatic retry/refund.
  await tx.execute(sql`INSERT INTO wowshipping_international_charges
    (order_id,user_id,carrier,quote_id,provider_cost,selling_price,markup_percent,status,plan_slug)
    VALUES(${input.orderId}::uuid,${input.userId}::uuid,${input.carrier},${input.quoteId},
      ${input.price.providerCostMinor / 100},${input.price.sellingTotalMinor / 100},${input.price.markupPercent},'reserved',${input.price.plan})`);
  await createWalletTransactionInTransaction(tx, {
    walletId: wallet.id,
    amount: input.price.sellingTotalMinor / 100,
    type: TransactionType.DEBIT,
    reason: "International shipping",
    ref: input.orderId,
    idempotencyKey: `international:${input.orderId}`,
    meta: {
      source: "international_booking",
      internationalOrderId: input.orderId,
      carrier: input.carrier,
    },
  });
}
export async function confirmInternationalCharge(
  tx: Transaction,
  orderId: string,
) {
  await tx.execute(
    sql`UPDATE wowshipping_international_charges SET status='confirmed',updated_at=now() WHERE order_id=${orderId}::uuid AND status='reserved'`,
  );
}

/** Protected admin route only. No raw provider response or credentials. */
export async function internationalOrderPricing(
  orderId: string,
  carrier: string,
) {
  const charge = (
    await db.execute(
      sql`SELECT provider_cost,selling_price,markup_percent,status,quote_id,plan_slug FROM wowshipping_international_charges WHERE order_id=${orderId}::uuid`,
    )
  ).rows[0];
  if (charge) return { accepted: charge };
  if (!["shipmozo", "skynet"].includes(carrier)) return null;
  const key = `${carrier}.quote.${orderId}`;
  const record = await db.query.platformSettings.findFirst({
    where: eq(platformSettings.key, key),
  });
  if (!(record?.value as any)?.encrypted) return null;
  const quote = JSON.parse(
    openInternational((record!.value as any).encrypted, key),
  );
  return {
    quoteId: quote.id,
    expiresAt: quote.expires ?? quote.expiresAt,
    offers: (quote.offers || quote.rates || []).map((rate: any) => {
      const price = rate.wowPrice;
      return {
        service: rate.name,
        id: String(rate.id),
        providerCost: price ? price.providerCostMinor / 100 : null,
        sellingPrice: price ? price.sellingTotalMinor / 100 : null,
        markupPercent: price?.markupPercent ?? null,
      };
    }),
  };
}
