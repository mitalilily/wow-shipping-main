import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { platformSettings, wallets, plans } from "../db/schema.js";
import { AppError } from "../utils/AppError.js";
import { openInternational } from "./international.js";
import {
  createWalletTransactionInTransaction,
  TransactionType,
} from "./wallet.js";

export const INTERNATIONAL_PRICING_VERSION = 2;
export type InternationalPrice = {
  version: 2;
  plan: string;
  currency: "INR";
  providerCostMinor: number;
  markupMinor: number;
  sellingTotalMinor: number;
  markupPercent: number;
  policyId: string;
};

/** Integer minor units: never accept prices or markup from the browser. */
export function internationalPrice(
  value: unknown,
  policy: MarkupPolicy,
  currency = "INR",
): InternationalPrice {
  validateMarkup(policy.percent);
  if (!policy.id || !policy.plan)
    throw new AppError(409, "Configure international pricing before quoting.");
  const text = String(value ?? "").trim();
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
  const markup =
    (minor * BigInt(Math.round(policy.percent * 100)) + 5000n) / 10000n;
  return {
    version: 2,
    plan: policy.plan,
    currency: "INR",
    providerCostMinor: Number(minor),
    markupMinor: Number(markup),
    sellingTotalMinor: Number(minor + markup),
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
    price.markupPercent !== policy.percent ||
    price.version !== INTERNATIONAL_PRICING_VERSION ||
    internationalPrice(price.providerCostMinor / 100, {
      plan: price.plan,
      percent: price.markupPercent,
      id: price.policyId,
    }).sellingTotalMinor !== price.sellingTotalMinor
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
    total: price.sellingTotalMinor / 100,
    currency: price.currency,
  };
}

export type MarkupPolicy = { id: string; percent: number; plan: string };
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
export const markupKey = (carrier: string, plan: string) =>
  `international.markup.plan:${plan}:${carrier}`;
export async function internationalPlanMarkup(
  carrier: string,
  plan: string,
  database: any = db,
  lock = false,
): Promise<MarkupPolicy> {
  const planRow = (
    await database.execute(
      sql`SELECT slug,is_active FROM plans WHERE slug=${plan} ${lock ? sql`FOR SHARE` : sql``}`,
    )
  ).rows[0];
  if (!planRow?.is_active)
    throw new AppError(
      409,
      "The assigned pricing plan is unavailable. Contact your account manager.",
    );
  const row = (
    await database.execute(
      sql`SELECT value FROM platform_settings WHERE key=${markupKey(carrier, plan)} ${lock ? sql`FOR SHARE` : sql``}`,
    )
  ).rows[0];
  const policy = row?.value as MarkupPolicy | undefined;
  if (!policy?.id || policy.plan !== plan)
    throw new AppError(
      409,
      "International prices are not configured for your assigned plan. Contact your account manager.",
    );
  validateMarkup(policy.percent);
  return policy;
}
export async function internationalMarkup(
  carrier: string,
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
  return internationalPlanMarkup(carrier, String(seller.plan), database, lock);
}
export async function setInternationalMarkup(
  carrier: string,
  percent: unknown,
  plan: string,
) {
  if (!INTERNATIONAL_PRICING_PROVIDERS.includes(carrier))
    throw new AppError(400, "Unsupported international provider");
  if (typeof plan !== "string" || !/^[a-z0-9-]{1,64}$/.test(plan))
    throw new AppError(400, "Select a pricing plan");
  validateMarkup(percent);
  const policy = { id: randomUUID(), percent, plan };
  await db.transaction(async (tx) => {
    const active = (
      await tx.execute(
        sql`SELECT id FROM plans WHERE slug=${plan} AND is_active=true FOR SHARE`,
      )
    ).rows[0];
    if (!active) throw new AppError(400, "Select an active pricing plan");
    const key = markupKey(carrier, plan);
    await tx
      .insert(platformSettings)
      .values({ key, value: policy })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value: policy, updatedAt: new Date() },
      });
  });
  return policy;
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
    await internationalMarkup(input.carrier, input.userId, tx, true),
  );
  const wallet = await tx.query.wallets.findFirst({
    where: eq(wallets.userId, input.userId),
  });
  if (!wallet || wallet.currency !== "INR")
    throw new AppError(
      400,
      "An INR shipping wallet is required. Contact support.",
    );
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
