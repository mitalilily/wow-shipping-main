import {inrOffers} from "../services/inr.js";
import { internationalPlanOfferRules, internationalPrice, internationalSellerPlan, sellerShipmozoOffer, sellerSkynetRate } from "./internationalPricing.js";
import { assignedInternationalCarriers } from "./international.js";
import { shipmozoAccount } from "./shipmozoAccount.js";
import { skynetAccount } from "./skynetAccount.js";
import { shipmozoArray } from "./shipmozo.js";
import { skynetRateInput } from "./skynet.js";
import { shipmozoInternationalRatePayload } from "./shipmozoInternational.js";
import { positiveNumber } from "./internationalValidation.js";
import { postalCountries } from "../data/postalCountries.js";
import { AppError } from "../utils/AppError.js";

export function calculatorInput(input: any) {
  if (!input || !postalCountries.some(c => c.code === input.country && c.code !== "IN"))
    throw new AppError(400, "Select an international destination country");
  if (!/^[0-9]{6}$/.test(String(input.originPostalCode || ""))) throw new AppError(400, "Enter a 6-digit pickup pincode");
  const postalCode = input.postalCode ?? "";
  if (typeof postalCode !== "string" || postalCode.length > 30)
    throw new AppError(400, "Enter a destination postal code up to 30 characters or leave it blank");
  if (!["documents", "goods"].includes(input.shipmentType)) throw new AppError(400, "Select documents or goods");
  if (!["Gift", "Sample", "Commercial", "Other"].includes(input.purpose)) throw new AppError(400, "Select the shipment purpose");
  if (!Array.isArray(input.packages) || !input.packages.length || input.packages.length > 50) throw new AppError(400, "Enter 1–50 packages");
  const packages = input.packages.map((p: any) => Object.fromEntries(["weight", "length", "breadth", "height"].map(k =>
    [k, positiveNumber(p?.[k], `package ${k}`, k === "weight" ? 0.05 : 0.51, 1000)])));
  return { city:String(input.city||"").slice(0,120),preferences:{currency:String(input.currency||"INR")},country: input.country, postalCode: postalCode.trim(), shipmentType: input.shipmentType,
    purpose: input.purpose, orderValue: positiveNumber(input.orderValue, "declared value in INR", 0, 10000000),
    originPostalCode: input.originPostalCode, originCode: String(input.originCode || "").trim().slice(0, 40),
    packages, orderDate: new Date().toISOString().slice(0, 10) };
}
export async function calculateInternationalRates(userId: string, input: any) {
  const data = calculatorInput(input);
  const [plan, assigned] = await Promise.all([internationalSellerPlan(userId), assignedInternationalCarriers(userId)]);
  return compareInternationalRates(plan, assigned, data);
}
async function compareInternationalRates(plan: string, assigned: string[], data: ReturnType<typeof calculatorInput>) {
  const missingPostcode = !data.postalCode;
  const responses = await Promise.all(["shipmozo", "skynet"].filter(p => assigned.includes(p) && (p !== "shipmozo" || !missingPostcode)).map(async (carrier): Promise<{ quotes: any[]; warning?: string }> => {
    try {
      const { client, account } = carrier === "shipmozo" ? await shipmozoAccount() : await skynetAccount();
      const rules = await internationalPlanOfferRules(carrier, plan, account);
      if (!rules.length) return { quotes: [], warning: "Some courier services are awaiting plan pricing." };
      if (carrier === "shipmozo") {
        const shipClient = client as Awaited<ReturnType<typeof shipmozoAccount>>["client"];
        const country = shipmozoArray(await shipClient.call("countries")).find(c =>
          [c.iso_code, c.country_code].some(code => String(code).toUpperCase() === data.country));
        if (!country) throw new AppError(400, "Destination is not supported by this courier service");
        const payload = shipmozoInternationalRatePayload({ ...data,
          weight: data.packages.reduce((n, p) => n + p.weight, 0),
          products: [{ price: data.orderValue, quantity: 1 }],
          shipmozo: { documentValue: data.orderValue, shipmentPurpose: data.shipmentType === "documents" ? "DCSB4" : data.purpose === "Commercial" ? "CSB5" : "SCSB4" },
        }, { pincode: data.originPostalCode }, country.id);
        const offers = shipmozoArray(await shipClient.call("internationalRates", payload));
        return { quotes: (await inrOffers(offers,"total_charges")).flatMap(offer => {
          const rule = rules.find(r => r.remoteId === String(offer.id));
          return rule ? [{ ...sellerShipmozoOffer(offer, internationalPrice(offer.inrTotal,rule.policy)), name: rule.displayName, logo: rule.logo, carrier }] : [];
        }) };
      }
      const originCode = (account as any).originCode || data.originCode;
      if (!originCode) throw new AppError(409, "A shipping service needs dispatch setup by your account manager.");
      const skyClient = client as Awaited<ReturnType<typeof skynetAccount>>["client"];
      const rates = await skyClient.rates(skynetRateInput({ ...data, skynet: { originCode } }));
      return { quotes: (await inrOffers(rates,"total")).flatMap(rate => {
        const rule = rules.find(r => r.remoteId === rate.serviceCode);
        return rule ? [{ ...sellerSkynetRate(rate, internationalPrice(rate.inrTotal, rule.policy)), name: rule.displayName, logo: rule.logo, carrier,
          ...(missingPostcode ? { bookable: false } : {}) }] : [];
      }) };
    } catch (error) {
      return { quotes: [], warning: (error instanceof AppError && error.status < 500 ? error.message : "A courier quote is temporarily unavailable. Please retry.").replace(/Shipmozo|M5C|SkyNet/gi, "courier") };
    }
  }));
  if(assigned.includes("m5c")) {
    try{responses.push(await (await import("./purchaseRates.js")).purchaseOffersForPlan(plan, data, missingPostcode))}
    catch{responses.push({quotes:[],warning:"Some courier rates are temporarily unavailable."})}
  }
  return { quotes: responses.flatMap(r => r.quotes), warnings: [...new Set(responses.flatMap(r => r.warning ? [r.warning] : []))],
    message: missingPostcode
      ? "Country estimates cover services that can price without a postcode. Add the destination postcode to check more services and postcode surcharges."
      : "Request a fresh quote on the saved shipment before booking. Final duties and courier adjustments may apply." };
}

export async function calculatePublicInternationalRates(plan: string, input: any) {
  const data = calculatorInput({ ...input, currency: "INR", originCode: "" });
  const result = await compareInternationalRates(plan, ["shipmozo", "skynet", "m5c"], data);
  const prices = [...new Set<number>(result.quotes.map(q => q.total))]
    .filter(total => Number.isFinite(total) && total > 0)
    .sort((a, b) => a - b)
    .slice(0, 6);
  return {
    quotes: prices.map((total, i) => ({ id: i + 1, name: `International option ${i + 1}`, total })),
    message: result.message,
  };
}
