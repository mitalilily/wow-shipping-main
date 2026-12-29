const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Apply the assigned plan's margins to one unambiguous provider quote. */
export function applyB2bLiveMargin(
  quotes: Array<{ serviceId: string; total: number; rto?: number }>,
  serviceId: string, forward: number, rto: number, sameAsForward: boolean,
) {
  const matches = quotes.filter(q => q.serviceId === serviceId);
  if (matches.length !== 1) return null;
  const quote = matches[0], rtoMargin = sameAsForward ? forward : rto;
  if (![forward, rtoMargin].every(n => Number.isFinite(n) && n >= 0 && n <= 1000)
    || !Number.isFinite(quote.total) || quote.total <= 0
    || quote.rto !== undefined && (!Number.isFinite(quote.rto) || quote.rto < 0)) return null;
  return { total: money(quote.total * (1 + forward / 100)),
    rtoRate: quote.rto === undefined ? 0 : money(quote.rto * (1 + rtoMargin / 100)),
    rtoQuoteAvailable: quote.rto !== undefined };
}

