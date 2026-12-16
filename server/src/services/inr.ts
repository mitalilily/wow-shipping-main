import { AppError } from "../utils/AppError.js";

type Snapshot = { asOf: number; rates: Record<string, number> };
let last: Snapshot = { asOf: 0, rates: {} },
  retryAt = 0,
  loading: Promise<void> | undefined;

export function parseRates(body: any): Snapshot {
  const asOf = Number(body?.time_last_update_unix) * 1000;
  if (
    body?.result !== "success" ||
    body.base_code !== "INR" ||
    body.rates?.INR !== 1 ||
    !Number.isFinite(asOf) ||
    asOf > Date.now() + 60000
  )
    throw Error("Invalid exchange rates");
  const rates: Record<string, number> = {};
  for (const [currency, value] of Object.entries(body.rates)) {
    if (
      /^[A-Z]{3}$/.test(currency) &&
      typeof value === "number" &&
      value > 0 &&
      Number.isFinite(value)
    )
      rates[currency] = 1 / value;
  }
  return { asOf, rates };
}
export async function exchange() {
  if (Date.now() >= retryAt && !loading) {
    retryAt = Date.now() + 60000;
    loading = (async () => {
      try {
        const result = await fetch("https://open.er-api.com/v6/latest/INR", {
          signal: AbortSignal.timeout(4500),
          redirect: "error",
        });
        if (!result.ok) return;
        const snapshot = parseRates(await result.json());
        if (snapshot.asOf >= last.asOf) {
          last = snapshot;
          retryAt = Date.now() + 3600000;
        }
      } catch {
        /* A recent snapshot may still be usable. */
      } finally {
        loading = undefined;
      }
    })();
  }
  if (loading) await loading;
  return Date.now() - last.asOf <= 48 * 3600000
    ? last
    : { asOf: 0, rates: {} as Record<string, number> };
}
export async function inrOffers<T>(offers: T[], field: string) {
  const foreign = offers.some((o: any) => o.currency && o.currency !== "INR");
  const { rates, asOf } = foreign
    ? await exchange()
    : { rates: {} as Record<string, number>, asOf: 0 };
  return offers.map((offer: any) => {
    const code = String(offer.currency || "INR")
      .toUpperCase()
      .trim();
    if (code === "INR") return { ...offer, inrTotal: offer[field] };
    if (!rates[code] || !(Number(offer[field]) > 0))
      throw new AppError(
        409,
        "Currency conversion unavailable. Request fresh rates.",
      );
    return {
      ...offer,
      inrTotal: Number(offer[field]) * rates[code],
      conversion: { code, rate: rates[code], asOf },
    };
  });
}
