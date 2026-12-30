import { and, eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { b2bAdditionalCharges, courierBrands, couriers, locations } from "../db/schema.js";
import { checkServiceability } from "./serviceability.js";
import logger from "../config/logger.js";
import { brandFor } from "../config/courierBrands.js";
import { courierDisplayName, courierRequiresInvoicePdf, resolveCourierLogo } from "./courier.js";
import { AppError } from "../utils/AppError.js";
import { applyB2bLiveMargin } from "../utils/b2bLiveQuote.js";
import { b2bGeographicZone } from "../utils/b2bGeographicZone.js";

export class B2bRateError extends AppError {
  constructor(status: number, message: string) { super(status, message); this.name = "B2bRateError"; }
}
export interface B2bPackageInput { weight: number; length: number; breadth: number; height: number }
export interface B2bRateParams {
  origin: string; destination: string; packages: B2bPackageInput[];
  paymentType: "prepaid" | "cod"; orderAmount: number; plan?: string;
  declaredValue?: number; isInsurance?: boolean; isTimeSpecificDelivery?: boolean; isHolidayPickup?: boolean;
}
export interface B2bOverheadItem { code: string; name: string; type: string; amount: number }
export interface B2bRateResult {
  baseFreight: number; overheads: B2bOverheadItem[]; rtoRate: number; rtoQuoteAvailable?: boolean; total: number; billableWeight: number;
  packages: Array<{ deadWeight: number; volumetricWeight: number; billableWeight: number }>;
}
export interface B2bAvailableCourier {
  courierId: string; requiresInvoicePdf: boolean; name: string; serviceProvider: string;
  serviceProviderId: string; serviceProviderDisplayName: string; brandName: string | null; logo: string | null;
  zone: { originCode: string; originName: string; destinationCode: string; destinationName: string };
  billableWeight: number; packages: B2bRateResult["packages"]; rate: B2bRateResult;
  tag?: "economy" | "fastest";
}

export async function fetchB2bAvailableCouriers(params: B2bRateParams): Promise<B2bAvailableCourier[]> {
  const { origin, destination, packages, paymentType, orderAmount, plan = "basic" } = params;
  if (!packages?.length || packages.some(p => [p.weight,p.length,p.breadth,p.height].some(n => !Number.isFinite(n) || n <= 0)))
    throw new B2bRateError(400, "Enter valid weight and dimensions for every box");
  const [from, to, services, chargeRows, checks] = await Promise.all([
    db.query.locations.findFirst({ where: and(eq(locations.pincode, origin), eq(locations.isActive, true)) }),
    db.query.locations.findFirst({ where: and(eq(locations.pincode, destination), eq(locations.isActive, true)) }),
    db.select({ courier: couriers, brandName: courierBrands.name, brandLogo: courierBrands.logoUrl })
      .from(couriers).leftJoin(courierBrands, eq(courierBrands.id, couriers.brandId))
      .where(and(eq(couriers.isEnabled, true), sql`${couriers.businessType} @> '["b2b"]'::jsonb`)),
    db.query.b2bAdditionalCharges.findMany({ where: and(eq(b2bAdditionalCharges.plan, plan), eq(b2bAdditionalCharges.isActive, true)) }),
    checkServiceability({ origin, destination, weight: packages.reduce((s,p) => s+p.weight*1000,0),
      orderType: "B2B", packages, paymentType, orderAmount,
      length: packages[0].length, breadth: packages[0].breadth, height: packages[0].height }),
  ]);
  const originCode = b2bGeographicZone(from?.city, from?.state, from ? origin : undefined);
  const destinationCode = b2bGeographicZone(to?.city, to?.state, to ? destination : undefined);
  if (!originCode || !destinationCode) return [];
  const results: B2bAvailableCourier[] = [];
  for (const { courier, brandName, brandLogo } of services) {
    const meta = courier.metaData as { serviceProviderId?: string; courierId?: string | number } | null;
    if (!meta?.serviceProviderId || !meta.courierId) continue;
    const check = checks.byAccountId.get(meta.serviceProviderId);
    if (!check?.serviceable) continue;
    const charges = chargeRows.find(c => c.courierId === courier.id);
    if (!charges) continue;
    const priced = applyB2bLiveMargin(check.liveQuotes ?? [], String(meta.courierId),
      Number(charges.forwardMarginPercent), Number(charges.rtoMarginPercent), charges.rtoSameAsForward);
    if (!priced) continue;
    const { total, rtoRate, rtoQuoteAvailable } = priced;
    const boxes = packages.map(p => ({ deadWeight: p.weight, volumetricWeight: p.length*p.breadth*p.height/5000,
      billableWeight: Math.max(p.weight,p.length*p.breadth*p.height/5000) }));
    const billableWeight = boxes.reduce((s,p) => s+p.billableWeight,0);
    const account = checks.accounts.find(a => a.id === meta.serviceProviderId);
    if (!account) continue;
    results.push({
      courierId: courier.id, requiresInvoicePdf: courierRequiresInvoicePdf(courier), name: courierDisplayName(courier),
      serviceProvider: courier.serviceProvider, serviceProviderId: account.id,
      serviceProviderDisplayName: brandFor(account.slug).name, brandName, logo: resolveCourierLogo(courier.logo,brandLogo,courier.name),
      zone: { originCode, originName: originCode, destinationCode, destinationName: destinationCode },
      billableWeight, packages: boxes,
      rate: { baseFreight: total, overheads: [], rtoRate, rtoQuoteAvailable, total, billableWeight, packages: boxes },
    });
  }
  results.sort((a,b) => a.rate.total-b.rate.total);
  if (results.length) results[0].tag = "economy";
  logger.info(`[B2bRateCalculation] ${results.length} priced services for ${originCode} → ${destinationCode}`);
  return results;
}
