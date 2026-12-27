import { AppError } from "../utils/AppError.js";
import { postalCountries } from "../data/postalCountries.js";
import {
  internationalPrice,
  type MarkupPolicy,
} from "./internationalPricing.js";

export function check(ok: unknown, msg: string): asserts ok {
  if (!ok) throw new AppError(400, msg);
}
const country = (c: any) =>
  postalCountries.some((p) => p.code === c && c !== "IN");
const positive = (v: any) =>
  typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 1e8;
const amount = (v: any) => positive(v) || v === 0;
const list = (a: any) => Array.isArray(a) && a.every(country);
export const areaTypes = [
  "remote",
  "super",
  "island",
  "congestion",
  "blocked",
  "review",
  "zone",
];
export const normalizeCode = (s: unknown) =>
  String(s ?? "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]/g, "");
const exclusionPostcode = /^[A-Z0-9]{1,30}$/;
function checkPostcodeExclusions(exclude: string[], value: unknown) {
  if (value === undefined) return;
  check(value && typeof value === "object" && !Array.isArray(value), "Invalid postcode exclusions");
  let total = 0;
  for (const [code, postcodes] of Object.entries(value)) {
    check(exclude.includes(code) && Array.isArray(postcodes), "Select the country for excluded postcodes");
    total += postcodes.length;
    check(total <= 10000 && postcodes.every(value =>
      typeof value === "string" && value.length <= 40 && exclusionPostcode.test(normalizeCode(value))),
      "Enter up to 10,000 valid excluded postcodes");
  }
}

export function cleanArea(a: any) {
  const code = normalizeCode(a.code),
    locality = String(a.locality ?? "")
      .trim()
      .replace(/\s+/g, " ")
      .toUpperCase();
  const zone = String(a.zone ?? "")
    .trim()
    .toUpperCase();
  check(
    country(a.country) &&
      /^[A-Z0-9?]{1,30}$/.test(code) &&
      locality.length <= 120,
    "Enter country, postal code and optional city",
  );
  check(
    areaTypes.includes(a.kind) &&
      ["exact", "prefix", "pattern", "district"].includes(a.mode),
    "Invalid area type or match",
  );
  check(
    (a.mode === "pattern") === code.includes("?"),
    "Use ? for one character in a pattern",
  );
  check(a.kind !== "zone" || /^[A-Z0-9_ -]{1,30}$/.test(zone), "Enter a zone");
  return {
    country: a.country,
    code,
    locality,
    zone: a.kind === "zone" ? zone : "",
    kind: a.kind,
    mode: a.mode,
  };
}
export function validateCard(c: any) {
  check(
    c && list(c.countries) && c.countries.length && list(c.exclude),
    "Select destination countries",
  );
  checkPostcodeExclusions(c.exclude, c.excludedPostcodes);
  check(
    ["country", "zone"].includes(c.lookup) &&
      ["average", "box", "shipment"].includes(c.basis),
    "Select rate and box calculation",
  );
  check(
    positive(c.divisor) &&
      positive(c.round) &&
      amount(c.discount) &&
      c.discount <= 100,
    "Check divisor, discount and rounding",
  );
  check(
    amount(c.tax) &&
      c.tax <= 100 &&
      Math.abs(c.tax * 100 - Math.round(c.tax * 100)) < 1e-6,
    "Enter tax to two decimal places",
  );
  check(typeof c.terms === "string" && c.terms.length < 40000, "Invalid terms");
  check(c.fuelPercent == null || (amount(c.fuelPercent) && c.fuelPercent <= 100), "Check fuel percentage");
  check(c.contents == null || ["documents", "goods"].includes(c.contents), "Check service contents");
  check(c.wholeKgAbove == null || positive(c.wholeKgAbove), "Check whole-kg threshold");
  check(c.nonCommercialOnly == null || typeof c.nonCommercialOnly === "boolean", "Check commercial eligibility");
  for (const key of [
    "min",
    "max",
    "boxMin",
    "boxMax",
    "multiMin",
    "multiMax",
    "maxBoxes",
    "maxSide",
    "maxValue",
  ])
    check(c[key] == null || positive(c[key]), "Check " + key);
  for (const [lo, hi] of [
    ["min", "max"],
    ["boxMin", "boxMax"],
    ["multiMin", "multiMax"],
  ])
    check(!c[lo] || !c[hi] || c[lo] <= c[hi], "Minimum exceeds maximum");
  check(
    !c.maxBoxes || Number.isInteger(c.maxBoxes),
    "Box count must be an integer",
  );
  for (const k of ["from", "until"])
    if (c[k])
      check(
        /^\d{4}-\d\d-\d\d$/.test(c[k]) &&
          Number.isFinite(Date.parse(c[k])) &&
          new Date(c[k]).toISOString().slice(0, 10) === c[k],
        "Invalid effective date",
      );
  check(!c.until || !c.from || c.until >= c.from, "Expiry is before start");
  check(
    !c.currency || /^[A-Z]{3}$/.test(c.currency),
    "Use a three-letter matrix currency",
  );
  check(
    c.fx &&
      Object.entries(c.fx).every(
        ([k, v]) => /^[A-Z]{3}$/.test(k) && k !== "INR" && positive(v),
      ),
    "Use currency codes and positive INR exchange rates",
  );
  check(
    !c.maxValue || /^[A-Z]{3}$/.test(c.valueCurrency),
    "Choose a currency for the value cap",
  );
  check(
    Array.isArray(c.columns) &&
      c.columns.length &&
      new Set(c.columns).size === c.columns.length &&
      c.columns.every((v: any) =>
        c.lookup === "country"
          ? country(v) && c.countries.includes(v)
          : /^[A-Z0-9_ -]{1,30}$/.test(v),
      ),
    "Check matrix columns for duplicate or invalid countries or zones",
  );
  check(
    !c.countryZones ||
      (c.lookup === "zone" &&
        Object.entries(c.countryZones).every(([key, value]) =>
          c.countries.includes(key) && c.columns.includes(value))),
    "Check assigned country zones",
  );
  check(
    Array.isArray(c.rows) && c.rows.length && c.rows.length <= 1000,
    "Enter at least one rate row",
  );
  let prev = 0;
  for (const [i, r] of c.rows.entries()) {
    check(
      r &&
        ((r.to === null && i === c.rows.length - 1) ||
          (positive(r.to) && r.to > prev)),
      "Enter increasing weight limits. Only the last may be open.",
    );
    check(
      ["flat", "kg", "step"].includes(r.unit) &&
        Array.isArray(r.rates) &&
        r.rates.length === c.columns.length &&
        r.rates.every((v: any) => v === null || positive(v)),
      "Check prices and units in row " + (i + 1),
    );
    check(
      !r.fuelBasis ||
        (Array.isArray(r.fuelBasis) && r.fuelBasis.length === c.columns.length &&
          r.fuelBasis.every((v: any) => v === null || amount(v))),
      "Check fuel basis in row " + (i + 1),
    );
    if (r.unit === "step")
      check(
        i === 1 && positive(r.step) && c.rows[0].unit === "flat",
        "Additional weight must follow a flat first row and have a step size",
      );
    prev = r.to;
  }
  check(
    c.rows.some((r: any) => r.rates.some(positive)),
    "Enter a purchase rate",
  );
  check(
    Array.isArray(c.charges) && c.charges.length <= 100,
    "Invalid extra charges",
  );
  for (const f of c.charges) {
    check(
      f &&
        typeof f.name === "string" &&
        f.name.trim() &&
        f.name.length < 120 &&
        list(f.include) &&
        list(f.exclude),
      "Enter a charge name and valid countries",
    );
    check(
      [
        "always",
        "overweight",
        "oversize",
        "later",
        ...areaTypes.slice(0, -1),
      ].includes(f.trigger) &&
        ["off", "included", "add", "block", "review"].includes(f.state) &&
        ["flat", "box", "kg", "percent", "subtotal"].includes(f.unit),
      "Check charge settings",
    );
    check(f.amount == null || amount(f.amount), "Invalid charge amount");
    check(
      /^[A-Z]{3}$/.test(f.currency) && (f.state !== "add" || f.amount != null),
      "Enter charge amount and currency",
    );
    for (const k of ["width", "height"])
      check(f[k] == null || positive(f[k]), "Check dimension threshold");
    if (["overweight", "oversize"].includes(f.trigger))
      check(positive(f.limit), "Enter threshold for " + f.name);
  }
  // Workbook formulas can leave binary float tails in JSON. Matrix prices are
  // monetary amounts, so store cents rather than propagating those tails.
  const cents = (value: number | null) => value === null ? null : Math.round((value + Number.EPSILON) * 100) / 100;
  return {
    ...c,
    rows: c.rows.map((row: any) => ({
      ...row,
      rates: row.rates.map(cents),
      ...(row.fuelBasis ? { fuelBasis: row.fuelBasis.map(cents) } : {}),
    })),
  };
}
export function inDate(c: any) {
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  return (!c.from || c.from <= today) && (!c.until || today <= c.until);
}
const unavailable = (
  msg = "No rate is available for this shipment.",
): never => {
  throw new AppError(409, msg);
};
export function purchaseQuote(
  c: any,
  d: any,
  areas: any[],
  policy: MarkupPolicy,
  allowCountryEstimate = false,
) {
  if (
    !inDate(c) ||
    !c.countries.includes(d.country) ||
    (c.contents && c.contents !== d.shipmentType) ||
    (c.nonCommercialOnly && (d.preferences?.purpose || d.purpose) === "Commercial")
  )
    unavailable();
  const boxes = d.packages;
  check(
    Array.isArray(boxes) && boxes.length && boxes.length <= 50,
    "Check package details",
  );
  const code = normalizeCode(d.postalCode),
    city = String(d.city || "")
      .trim()
      .replace(/\s+/g, " ")
      .toUpperCase();
  if (!code && !allowCountryEstimate) unavailable("Enter a destination postcode.");
  if (!code && c.lookup === "zone" && !c.countryZones?.[d.country])
    unavailable("This service needs a destination postcode.");
  // A ZIP+4 shares its first five digits with the base delivery area.
  const primary = d.country==="US" && /^\d{9}$/.test(code) ? code.slice(0,5) : code;
  if (c.exclude.includes(d.country)) {
    const postcodes: string[] = c.excludedPostcodes?.[d.country] ?? [];
    if (!postcodes.length || postcodes.some(value => {
      const excluded = normalizeCode(value);
      return excluded === code || excluded === primary;
    })) unavailable();
  }
  const matched = areas.filter(
    (a) =>
      a.country === d.country &&
      (a.mode === "exact"
        ? a.code === code || a.code===primary
        : a.mode === "district"
          ? code.replace(/[A-Z]?\d[A-Z]{2}$/, "") === a.code || code.replace(/\d[A-Z]{2}$/, "")===a.code || code === a.code
          : a.mode === "prefix"
            ? code.startsWith(a.code)
            : a.code.length === code.length &&
              [...a.code].every((v, i) => v === "?" || v === code[i])),
  );
  const kinds = new Set(
    matched.filter((a) => a.kind !== "zone").map((a) => a.kind),
  );
  if (kinds.has("blocked") || kinds.has("review")) unavailable();
  let column = d.country;
  if (c.lookup === "zone") {
    const zones = matched
      .filter((a) => a.kind === "zone")
      .sort((a, b) => b.code.length - a.code.length);
    const best = zones.filter((a) => a.code.length === zones[0]?.code.length);
    const choices = new Set(best.map((a) => a.zone));
    if (!choices.size) column = c.countryZones?.[d.country];
    else if (choices.size === 1) column = best[0].zone;
    else {
      const found = best.filter((a) => city && a.locality === city);
      if (found.length !== 1)
        unavailable("Enter the exact destination suburb for this postcode.");
      column = found[0].zone;
    }
  }
  const idx = c.columns.indexOf(column);
  if (idx < 0 || (boxes.length > c.maxBoxes && c.maxBoxes)) unavailable();
  const used: Record<string, number> = {};
  const fx = (k: string) =>
    k === "INR"
      ? 1
      : (used[k] =
          (/^[A-Z]{3}$/.test(k) && c.fx[k]) ||
          unavailable("A currency conversion is pending for this service."));
  if (c.maxValue) {
    const currency = d.preferences?.currency || "INR";
    const value =
      d.orderValue ??
      d.products?.reduce((sum, p) => sum + p.quantity * p.price, 0);
    if (
      !amount(value) ||
      value *
        (currency === c.valueCurrency
          ? 1
          : fx(currency) / fx(c.valueCurrency)) >
        c.maxValue
    )
      unavailable();
  }
  const ceil = (n: number, unit: number) =>
    Number((Math.ceil(n / unit - 1e-9) * unit).toFixed(9));
  const roundWeight = (n: number) =>
    ceil(n, c.wholeKgAbove != null && n > c.wholeKgAbove ? 1 : c.round);
  const parts = boxes.map((p: any) => {
    check(
      [p.length, p.breadth, p.height, p.weight].every(positive),
      "Enter valid box dimensions and weight",
    );
    const vol = (p.length * p.breadth * p.height) / c.divisor,
      gross = Math.max(p.weight, vol),
      side = Math.max(p.length, p.breadth, p.height);
    if (
      (c.boxMax && gross > c.boxMax) ||
      (c.boxMin && p.weight < c.boxMin) ||
      (c.maxSide && side > c.maxSide) ||
      (boxes.length > 1 &&
        ((c.multiMin && p.weight < c.multiMin) ||
          (c.multiMax && gross > c.multiMax)))
    )
      unavailable();
    const [longest, width, height] = [p.length, p.breadth, p.height].sort(
      (a, b) => b - a,
    );
    return {
      gross,
      side: longest,
      width,
      height,
      weight: p.weight + Math.max(0, vol - p.weight) * (1 - c.discount / 100),
    };
  });
  const sum = parts.reduce((n, p) => n + p.weight, 0);
  const weight =
    c.basis === "box"
      ? parts.reduce((n, p) => n + roundWeight(p.weight), 0)
      : roundWeight(sum);
  if ((c.min && sum < c.min) || (c.max && weight > c.max)) unavailable();
  const tier =
    c.basis === "average" ? ceil(weight / boxes.length, c.round) : weight;
  const row = c.rows.find((r: any) => r.to == null || tier <= r.to + 1e-9);
  if (!row?.rates[idx]) unavailable();
  const first = c.rows[0];
  if (row.unit === "step" && !first.rates[idx]) unavailable();
  const base =
    row.unit === "step"
      ? first.rates[idx] +
        Math.ceil((tier - first.to) / row.step - 1e-9) * row.rates[idx]
      : row.rates[idx] *
        (row.unit === "kg" ? weight : c.basis === "average" ? boxes.length : 1);
  const minor = (n: number) => Math.round(Number(n.toFixed(6)) * 100 + 1e-7);
  let freight = minor(base * fx(c.currency || "INR"));
  const details = [{ name: "Freight", minor: freight }];
  if (c.fuelPercent) {
    const multiplier = row.unit === "kg" ? weight : c.basis === "average" ? boxes.length : 1;
    const basis = row.fuelBasis?.[idx] == null ? base : row.fuelBasis[idx] * multiplier;
    const fuel = minor(basis * c.fuelPercent / 100 * fx(c.currency || "INR"));
    freight += fuel;
    details.push({ name: "Fuel surcharge", minor: fuel });
  }
  const handled = new Set<string>();
  for (const f of c.charges) {
    if (
      f.trigger === "later" ||
      f.exclude.includes(d.country) ||
      (f.include.length && !f.include.includes(d.country))
    )
      continue;
    let count = parts.length;
    if (f.trigger === "overweight" || f.trigger === "oversize")
      count = parts.filter((p) =>
        f.trigger === "overweight"
          ? p.gross > f.limit
          : p.side > f.limit ||
            (f.width && p.width > f.width) ||
            (f.height && p.height > f.height),
      ).length;
    else if (f.trigger !== "always" && !kinds.has(f.trigger)) continue;
    if (!count) continue;
    handled.add(f.trigger);
    if (["block", "review"].includes(f.state)) unavailable();
    if (f.state !== "add") continue;
    const cost =
      f.unit === "percent"
        ? Math.round((details[0].minor * f.amount) / 100)
        : f.unit === "subtotal"
          ? Math.round((freight * f.amount) / 100)
          : minor(
              f.amount *
                fx(f.currency) *
                (f.unit === "kg" ? weight : f.unit === "box" ? count : 1),
            );
    freight += cost;
    details.push({ name: f.name, minor: cost });
  }
  for (const kind of kinds) if (!handled.has(String(kind))) unavailable();
  const taxMinor = Math.floor(
    (freight * Math.round(c.tax * 100) + 5000) / 10000,
  );
  const price = internationalPrice((freight + taxMinor) / 100, policy, "INR", {
    freightMinor: freight,
    taxPercent: c.tax,
  });
  return {
    price,
    chargeableWeight: weight,
    breakdown: { fx: used, column, tier, details, taxMinor },
  };
}
