import { useEffect, useState } from "react";
import {
  Button,
  Popconfirm,
  Select,
  Tooltip,
  message,
  Spin,
  Alert,
} from "antd";
import { CircleHelp, Download, Upload, Trash2, Plus } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import Papa from "papaparse";
import { api } from "@/lib/api";
import "./purchase.css";

export const base = "/international/purchase";
export const fail = (e: any) =>
  message.error(
    e.response?.data?.error || e.message || "Could not update rates",
  );
export function useOptions() {
  return useQuery({
    queryKey: ["purchase-options"],
    queryFn: async () => (await api.get(base + "/options")).data,
  });
}
export function Help({ text }: { text: string }) {
  return (
    <Tooltip title={text} trigger={["hover", "focus", "click"]}>
      <button type="button" className="rate-help" aria-label={text}>
        <CircleHelp size={14} />
      </button>
    </Tooltip>
  );
}
export function csv(name: string, rows: any[][]) {
  const url = URL.createObjectURL(
    new Blob(["\uFEFF", Papa.unparse(rows, { escapeFormulae: true })], {
      type: "text/csv;charset=utf-8;",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export function ImportCsv({ onRead }: { onRead: (data: string[][]) => any }) {
  return (
    <label className="rate-import">
      <Upload size={14} /> Import CSV
      <input
        type="file"
        accept=".csv"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          try {
            if (f.size > 5000000) throw Error("Use a CSV smaller than 5 MB");
            const parsed = Papa.parse<string[]>(await f.text(), {
              skipEmptyLines: "greedy",
              delimiter: ",",
            });
            if (parsed.errors.length || parsed.data.length < 2)
              throw Error("Check CSV format and include at least one row");
            await onRead(parsed.data.map((r) => r.map((v) => v.trim())));
          } catch (err) {
            fail(err);
          }
        }}
      />
    </label>
  );
}
function normalizeExcludedPostcode(value: string) {
  const code = value.trim().toUpperCase().replace(/[\s-]/g, "");
  if (!/^[A-Z0-9]{1,30}$/.test(code)) throw Error("Use postal codes with letters or digits");
  return code;
}

const empty = {
  countries: [],
  exclude: [],
  lookup: "country",
  basis: "shipment",
  fx: {},
  columns: [],
  rows: [],
  terms: "",
  charges: [],
};
const limits = [
  [
    "divisor",
    "Volume divisor",
    "Divide length × width × height in cm by this number to get kg.",
  ],
  [
    "discount",
    "Volume discount %",
    "Discount on the excess of volume over actual weight, per box.",
  ],
  [
    "round",
    "Round up (kg)",
    "Chargeable weight increments, for example 0.5 for half kilos.",
  ],
  [
    "tax",
    "GST %",
    "Applied after freight, applicable charges and your plan margin.",
  ],
  [
    "min",
    "Min shipment (kg)",
    "Below this chargeable weight the service is unavailable.",
  ],
  ["max", "Max shipment (kg)", "Maximum chargeable weight across all boxes."],
  ["boxMin", "Min per box (kg)", "Minimum actual weight."],
  [
    "boxMax",
    "Max per box (kg)",
    "Limit on actual or volumetric weight before discount.",
  ],
  [
    "multiMin",
    "Multi-box min (kg)",
    "Minimum actual weight of each box when sending several.",
  ],
  [
    "multiMax",
    "Multi-box max (kg)",
    "Maximum gross or volumetric kg per box for multiple boxes.",
  ],
  ["maxBoxes", "Box count limit", "Leave blank for no courier-specific limit."],
  ["maxSide", "Longest side (cm)", "Longer boxes are ineligible."],
  ["maxValue", "Declared value cap", "Leave blank when there is no cap."],
  [
    "valueCurrency",
    "Cap currency",
    "Three-letter code. Set the exchange rate below when required.",
  ],
  ["from", "Effective from", "First valid date in India."],
  [
    "until",
    "Valid through",
    "Last valid date in India. Leave blank for no expiry.",
  ],
];
const num = (v: string) => (v.trim() === "" ? null : Number(v));
const moneyText = (value: number | null | undefined) => value == null ? "" : (Math.round((Number(value) + Number.EPSILON) * 100) / 100).toFixed(2);
function MoneyCell({ value, label, placeholder, onChange }: { value: number | null; label: string; placeholder?: string; onChange: (value: number | null) => void }) {
  const [text, setText] = useState(() => moneyText(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (!focused) setText(moneyText(value)); }, [value, focused]);
  return <input aria-label={label} type="number" min="0" step="0.01" value={text} placeholder={placeholder}
    onFocus={() => setFocused(true)}
    onChange={event => {
      const next = event.target.value;
      setText(next);
      if (next === "" || Number.isFinite(Number(next))) onChange(next === "" ? null : Number(next));
    }}
    onBlur={() => { setFocused(false); setText(moneyText(value)); }} />;
}
const units = { flat: "Flat", kg: "Per kg", step: "Extra step" };
const triggers = {
  always: "All shipments",
  remote: "Remote",
  super: "Super remote",
  congestion: "Congestion",
  island: "Island",
  overweight: "Over kg",
  oversize: "Over cm",
  later: "After delivery",
};
const states = {
  add: "Charge",
  included: "Included",
  off: "Off",
  block: "Do not serve",
  review: "Hold for review",
};
function choice(
  values: Record<string, string>,
  value: string,
  set: (v: string) => void,
  label: string,
) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => set(e.target.value)}
    >
      {Object.entries(values).map(([k, v]) => (
        <option key={k} value={k}>
          {v}
        </option>
      ))}
    </select>
  );
}
export function Purchase({ id, refresh }: { id: string; refresh: () => void }) {
  const options = useOptions();
  const [draft, set] = useState<any>(),
    [busy, wait] = useState(false),
    [column, col] = useState(""),
    [exclusionCountry, setExclusionCountry] = useState<string>(),
    [showFuel, setShowFuel] = useState(false),
    [dirty, mark] = useState(false);
  const card = useQuery({
    queryKey: ["purchase", id],
    queryFn: async () => (await api.get(base + "/cards/" + id)).data,
    refetchOnWindowFocus: false,
    staleTime: 0,
  });
  useEffect(() => {
    if (card.data && !dirty) set(card.data);
  }, [card.data, dirty]);
  useEffect(() => {
    if (!dirty) return;
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);
  if (card.error || options.error)
    return (
      <Alert
        type="error"
        message="Unable to load purchase rates. Check the courier account and reopen."
      />
    );
  if (!draft || !options.data) return <Spin />;
  const c = draft.config || empty;
  function update(values: any) {
    mark(true);
    set({ ...draft, config: { ...c, ...values } });
  }
  const countries = options.data.countries.map((x: any) => ({
    value: x.code,
    label: x.code + " · " + x.name,
  }));
  const pick = (
    value: string[],
    fn: (v: string[]) => void,
    placeholder: string,
  ) => (
    <Select
      size="small"
      className="w-full"
      mode="multiple"
      allowClear
      maxTagCount={2}
      optionFilterProp="label"
      placeholder={placeholder}
      options={countries}
      value={value}
      onChange={fn}
    />
  );
  const field = (label: string, hint: string, node: any) => (
    <div key={label}>
      <div className="mb-1">
        {label} <Help text={hint} />
      </div>
      {node}
    </div>
  );
  const separateFuel = c.rows.some((row: any) => row.fuelBasis);
  const fuelHeaders = (columns: string[]) => columns.map((zone) => "FUEL_" + zone);
  const matrix = ["up_to_kg", "unit", "step_kg", ...c.columns,
    ...(separateFuel ? fuelHeaders(c.columns) : [])];
  const alter = (key: string, i: number, patch: any) =>
    update({
      [key]: c[key].map((r: any, j: number) =>
        j !== i ? r : { ...r, ...patch },
      ),
    });
  const remove = (action: () => void, label: string) => (
    <Popconfirm title={"Remove " + label + "?"} onConfirm={action}>
      <Button
        size="small"
        type="text"
        danger
        aria-label={"Remove " + label}
        icon={<Trash2 size={14} />}
      />
    </Popconfirm>
  );
  const currencies = Array.from(
    new Set<string>(
      [
        ...Object.keys(c.fx),
        c.currency,
        c.valueCurrency,
        ...c.charges.map((f: any) => f.currency),
      ].filter((k) => k && k !== "INR"),
    ),
  );
  return (
    <section className="purchase-sheet">
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <div>
          <strong>Purchase rates</strong>{" "}
          <Help text="This account's costs apply across plans. Set your selling margin separately on each plan." />{" "}
          <span className="ml-3 text-slate-600">
            {c.rows.length} weights · {c.columns.length} destinations
          </span>
        </div>
        <Button
          size="small"
          type="primary"
          disabled={!dirty}
          loading={busy}
          onClick={async () => {
            wait(true);
            try {
              await api.put(base + "/cards/" + id, {
                config: c,
                revision: draft.revision,
              });
              await card.refetch();
              mark(false);
              refresh();
              message.success("Purchase rates updated");
            } catch (e) {
              fail(e);
            } finally {
              wait(false);
            }
          }}
        >
          Update rates
        </Button>
      </div>
      <fieldset disabled={busy}>
        <div className="rate-fields">
          {field(
            "Destinations",
            "Choose where this courier operates.",
            pick(
              c.countries,
              (v) => update({
                countries: v,
                ...(c.countryZones ? { countryZones: Object.fromEntries(
                  Object.entries(c.countryZones).filter(([code]) => v.includes(code)),
                ) } : {}),
              }),
              "Choose countries",
            ),
          )}
          {field(
            "Exclude",
            "Exclude the entire selected country when its postcode list is empty.",
            pick(c.exclude, (exclude) => update({
              exclude,
              excludedPostcodes: Object.fromEntries(
                Object.entries(c.excludedPostcodes ?? {}).filter(([code]) => exclude.includes(code)),
              ),
            }), "None"),
          )}
          <div>
            <div>Excluded PIN / postal codes <Help text="Enter codes to exclude only those destinations in the selected country. An empty list excludes the entire country." /></div>
            <Select
              className="w-full"
              size="small"
              aria-label="Country for excluded postal codes"
              placeholder="Choose an excluded country"
              value={c.exclude.includes(exclusionCountry) ? exclusionCountry : c.exclude[0]}
              options={countries.filter((country: { value: string }) => c.exclude.includes(country.value))}
              onChange={setExclusionCountry}
            />
            <Select
              className="w-full mt-1"
              size="small"
              aria-label="Excluded postal codes"
              mode="tags"
              tokenSeparators={[","]}
              maxTagCount={3}
              disabled={!c.exclude.length}
              placeholder="Type a postcode and press Enter"
              value={c.excludedPostcodes?.[c.exclude.includes(exclusionCountry) ? exclusionCountry : c.exclude[0]] ?? []}
              onChange={(values: string[]) => {
                const code = c.exclude.includes(exclusionCountry) ? exclusionCountry : c.exclude[0];
                try {
                  update({ excludedPostcodes: {
                    ...c.excludedPostcodes,
                    [code]: [...new Set(values.map(normalizeExcludedPostcode))],
                  } });
                } catch (error) { fail(error); }
              }}
            />
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="small" onClick={() => csv("excluded-postcodes-template", [["country", "postal_code"]])}>
                Sample CSV
              </Button>
              <ImportCsv onRead={([header, ...rows]) => {
                if (header.map(value => value.toLowerCase()).join(",") !== "country,postal_code")
                  throw Error("Use the CSV columns country and postal_code");
                const exclude = new Set<string>(c.exclude);
                const postcodes: Record<string, string[]> = { ...c.excludedPostcodes };
                const additions = new Map<string, Set<string>>();
                const known = new Set(countries.map((country: { value: string }) => country.value));
                for (const [index, row] of rows.entries()) {
                  const [rawCountry, postcode] = row;
                  const code = rawCountry?.toUpperCase();
                  if (row.length !== 2 || !known.has(code)) throw Error("Enter a valid country code in row " + (index + 2));
                  if (!additions.has(code)) additions.set(code, new Set(postcodes[code] ?? []));
                  additions.get(code)!.add(normalizeExcludedPostcode(postcode));
                  exclude.add(code);
                }
                for (const [code, values] of additions) postcodes[code] = [...values];
                if (Object.values(postcodes).reduce((count, values) => count + values.length, 0) > 10000)
                  throw Error("Use at most 10,000 excluded postcodes");
                setExclusionCountry(additions.keys().next().value);
                update({ exclude: [...exclude], excludedPostcodes: postcodes });
              }} />
            </div>
          </div>
          {field(
            "Matrix by",
            "Zone columns use the country assignments below and postal areas in Serviceability.",
            choice(
              { country: "Country code", zone: "Postcode zone" },
              c.lookup,
              (lookup) => update({ lookup, countryZones: undefined }),
              "Matrix type",
            ),
          )}
          {field(
            "Weight basis",
            "Average selects the slab using average kg per box. Per box rounds each box before adding.",
            choice(
              {
                shipment: "Shipment total",
                average: "Average per box",
                box: "Round each box",
              },
              c.basis,
              (basis) => update({ basis }),
              "Basis",
            ),
          )}
          {limits
            .slice(0, 4)
            .map(([k, l, h]) =>
              field(
                l,
                h,
                <input
                  type="number"
                  step="any"
                  aria-label={l}
                  value={c[k] ?? ""}
                  onChange={(e) => update({ [k]: num(e.target.value) })}
                />,
              ),
            )}
          {field("Fuel surcharge %", "Applied to the carrier's fuel basis before GST and the selling margin.", (
            <input type="number" step="0.01" aria-label="Fuel surcharge %" value={c.fuelPercent ?? ""}
              onChange={(e) => update({ fuelPercent: num(e.target.value) })} />
          ))}
        </div>
        {c.lookup === "zone" && (c.countryZones || !c.rows.length) && (
          <details>
            <summary>Country zones <Help text="Assign each country to its carrier matrix column. A matching postal zone takes priority." /></summary>
            <div className="rate-fields">
              {c.countries.map((code: string) => field(
                code,
                "Choose the matrix column for this country.",
                <select aria-label={code + " zone"} value={c.countryZones?.[code] || ""}
                  onChange={(e) => {
                    const zones = { ...c.countryZones };
                    if (e.target.value) zones[code] = e.target.value;
                    else delete zones[code];
                    update({ countryZones: zones });
                  }}>
                  <option value="">Postal zones only</option>
                  {c.columns.map((zone: string) => <option key={zone}>{zone}</option>)}
                </select>,
              ))}
            </div>
          </details>
        )}
        <details>
          <summary>Limits, dates & exchange rates</summary>
          <div className="rate-fields">
            {limits
              .slice(4)
              .map(([k, l, h]) =>
                field(
                  l,
                  h,
                  <input
                    aria-label={l}
                    type={
                      k === "valueCurrency"
                        ? "text"
                        : ["from", "until"].includes(k)
                          ? "date"
                          : "number"
                    }
                    step="any"
                    value={c[k] ?? ""}
                    onChange={(e) =>
                      update({
                        [k]:
                          e.target.type === "number"
                            ? num(e.target.value)
                            : e.target.value.toUpperCase(),
                      })
                    }
                  />,
                ),
              )}
            {field(
              "Matrix currency",
              "Use a three-letter currency code. Prices convert to INR before adding charges.",
              <input
                maxLength={3}
                value={c.currency ?? "INR"}
                onChange={(e) =>
                  update({ currency: e.target.value.toUpperCase() })
                }
              />,
            )}
            {currencies.map((k) =>
              field(
                k + " → INR",
                "Leave blank for automatic conversion or override with INR per unit.",
                <input
                  type="number"
                  step="any"
                  placeholder={
                    draft.automatic?.[k]
                      ? "Auto · " + draft.automatic[k].toFixed(5)
                      : "Auto if available"
                  }
                  value={c.fx[k] ?? ""}
                  onChange={(e) =>
                    update({
                      fx: { ...c.fx, [k]: num(e.target.value) ?? undefined },
                    })
                  }
                />,
              ),
            )}
          </div>
          <a
            href="https://www.exchangerate-api.com"
            target="_blank"
            rel="noreferrer"
          >
            Rates by ExchangeRate-API
          </a>{" "}
          {draft.asOf
            ? new Date(draft.asOf).toLocaleDateString("en-IN")
            : " · Automatic rates unavailable"}
        </details>
        <details>
          <summary>Charges & terms · {c.charges.length}</summary>
          <div className="rate-scroll">
            <table>
              <thead>
                <tr>
                  {[
                    ["Charge", "Use the courier’s charge name."],
                    [
                      "Applies",
                      "After delivery is for reference only. Area rules use Serviceability.",
                    ],
                    ["Threshold", "Applies above this weight or longest side."],
                    [
                      "Treatment",
                      "Included and off add nothing. Hold or block prevents quotes.",
                    ],
                    [
                      "Amount",
                      "Blank means unspecified. Use 0 for explicit zero.",
                    ],
                    [
                      "Unit",
                      "Subtotal includes preceding charges. Percentages ignore currency.",
                    ],
                    [
                      "Currency",
                      "Set the INR conversion above for foreign charges.",
                    ],
                    ["Include", "Blank applies everywhere."],
                    ["Exclude", "Takes priority over included countries."],
                  ].map(([l, h]) => (
                    <th key={l}>
                      {l} <Help text={h} />
                    </th>
                  ))}
                  <th />
                </tr>
              </thead>
              <tbody>
                {c.charges.map((f: any, i: number) => {
                  const patch = (v: any) => alter("charges", i, v);
                  return (
                    <tr key={i}>
                      <td>
                        <input
                          style={{ width: 175 }}
                          aria-label="Charge"
                          value={f.name}
                          onChange={(e) => patch({ name: e.target.value })}
                        />
                      </td>
                      <td>
                        {choice(
                          triggers,
                          f.trigger,
                          (trigger) => patch({ trigger }),
                          "Applies",
                        )}
                      </td>
                      <td>
                        {["overweight", "oversize"].includes(f.trigger) && (
                          <input
                            type="number"
                            step="any"
                            value={f.limit ?? ""}
                            onChange={(e) =>
                              patch({ limit: num(e.target.value) })
                            }
                          />
                        )}
                        {f.trigger === "oversize" &&
                          ["width", "height"].map((k) => (
                            <input
                              key={k}
                              placeholder={k + " cm"}
                              aria-label={k + " cm"}
                              type="number"
                              value={f[k] ?? ""}
                              onChange={(e) =>
                                patch({ [k]: num(e.target.value) })
                              }
                            />
                          ))}
                      </td>
                      <td>
                        {choice(
                          states,
                          f.state,
                          (state) => patch({ state }),
                          "Treatment",
                        )}
                      </td>
                      <td>
                        <input
                          aria-label="Amount"
                          type="number"
                          step="any"
                          value={f.amount ?? ""}
                          onChange={(e) =>
                            patch({ amount: num(e.target.value) })
                          }
                        />
                      </td>
                      <td>
                        {choice(
                          {
                            flat: "Shipment",
                            kg: "Per kg",
                            box: "Per box",
                            percent: "% freight",
                            subtotal: "% subtotal",
                          },
                          f.unit,
                          (unit) => patch({ unit }),
                          "Unit",
                        )}
                      </td>
                      <td>
                        <input
                          aria-label="Currency"
                          maxLength={3}
                          value={f.currency}
                          onChange={(e) =>
                            patch({ currency: e.target.value.toUpperCase() })
                          }
                        />
                      </td>
                      <td style={{ minWidth: 155 }}>
                        {pick(
                          f.include,
                          (include) => patch({ include }),
                          "All",
                        )}
                      </td>
                      <td style={{ minWidth: 155 }}>
                        {pick(
                          f.exclude,
                          (exclude) => patch({ exclude }),
                          "None",
                        )}
                      </td>
                      <td>
                        {remove(
                          () =>
                            update({
                              charges: c.charges.filter(
                                (_: any, j: number) => i !== j,
                              ),
                            }),
                          "charge",
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Button
            size="small"
            onClick={() =>
              update({
                charges: [
                  ...c.charges,
                  {
                    name: "",
                    trigger: "always",
                    state: "off",
                    unit: "flat",
                    amount: null,
                    currency: "INR",
                    include: [],
                    exclude: [],
                  },
                ],
              })
            }
          >
            + Charge
          </Button>
          <div className="my-2">
            Terms & conditions{" "}
            <Help text="Reference notes for administrators. Set numeric rules above to affect quotes." />
          </div>
          <textarea
            rows={5}
            value={c.terms}
            onChange={(e) => update({ terms: e.target.value })}
          />
        </details>
        <div className="flex flex-wrap items-center gap-3 my-3">
          <strong>Rate matrix · {c.currency || "INR"}</strong>
          <Help text="Each row covers weights above the previous limit through this limit. Leave the final limit blank for no upper bound. A blank price makes the route unavailable." />
          {separateFuel && <Button size="small" onClick={() => setShowFuel(!showFuel)}>
            {showFuel ? "Show freight rates" : "Show fuel basis"}
          </Button>}
          <Button
            size="small"
            icon={<Download size={14} />}
            onClick={() =>
              csv("rates-template", [
                c.columns.length
                  ? matrix
                  : [
                      ...matrix,
                      ...(c.lookup === "country" ? c.countries : ["ZONE"]),
                    ],
              ])
            }
          >
            Sample CSV
          </Button>
          <ImportCsv
            onRead={([head, ...data]) => {
              if (
                head.slice(0, 3).join() !== matrix.slice(0, 3).join() ||
                head.length < 4 ||
                data.some(
                  (r) =>
                    r.length !== head.length ||
                    !Object.keys(units).includes(r[1]) ||
                    r.some(
                      (v, i) => i !== 1 && v && !Number.isFinite(Number(v)),
                    ),
                )
              )
                throw Error(
                  "Use the template columns and units flat, kg or step",
                );
              const headings = head.slice(3).map((s) => s.toUpperCase());
              const fuelAt = headings.findIndex((s) => s.startsWith("FUEL_"));
              const columns = fuelAt < 0 ? headings : headings.slice(0, fuelAt);
              if (fuelAt >= 0 && headings.slice(fuelAt).join() !== fuelHeaders(columns).join())
                throw Error("Fuel columns must match the freight columns in order");
              if (separateFuel && fuelAt < 0)
                throw Error("Include the fuel basis columns from the template");
              update({
                columns,
                rows: data.map(([to, unit, step, ...rates]) => ({
                  to: num(to),
                  unit,
                  step: num(step),
                  rates: rates.slice(0, columns.length).map(num),
                  ...(fuelAt < 0 ? {} : { fuelBasis: rates.slice(fuelAt).map(num) }),
                })),
              });
            }}
          />
          <Button
            size="small"
            disabled={!c.rows.length}
            onClick={() =>
              csv("purchase-rates", [
                matrix,
                ...c.rows.map((r: any) => [r.to, r.unit, r.step, ...r.rates,
                  ...(separateFuel ? r.fuelBasis || c.columns.map(() => null) : [])]),
              ])
            }
          >
            Export CSV
          </Button>
          <input
            style={{ width: 110 }}
            placeholder={c.lookup === "country" ? "ISO code" : "Zone"}
            value={column}
            onChange={(e) => col(e.target.value.toUpperCase().trim())}
          />
          <Button
            size="small"
            disabled={!column || c.columns.includes(column)}
            onClick={() => {
              update({
                columns: [...c.columns, column],
                rows: c.rows.map((r: any) => ({
                  ...r,
                  rates: [...r.rates, null],
                  ...(r.fuelBasis ? { fuelBasis: [...r.fuelBasis, null] } : {}),
                })),
              });
              col("");
            }}
          >
            + Column
          </Button>
        </div>
        <div className="rate-scroll">
          <table>
            <thead>
              <tr>
                <th>Up to kg</th>
                <th>
                  Unit{" "}
                  <Help text="Flat per slab, rate per chargeable kg, or additional steps above the first flat band." />
                </th>
                <th>Step kg</th>
                {c.columns.map((x: string, j: number) => (
                  <th key={j}>
                    {x}
                    {remove(
                      () =>
                        update({
                          columns: c.columns.filter(
                            (_: any, n: number) => j !== n,
                          ),
                          ...(c.countryZones ? { countryZones: Object.fromEntries(
                            Object.entries(c.countryZones).filter(([, zone]) => zone !== x),
                          ) } : {}),
                          rows: c.rows.map((r: any) => ({
                            ...r,
                            rates: r.rates.filter(
                              (_: any, n: number) => j !== n,
                            ),
                            ...(r.fuelBasis ? { fuelBasis: r.fuelBasis.filter(
                              (_: any, n: number) => j !== n,
                            ) } : {}),
                          })),
                        }),
                      x,
                    )}
                  </th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {c.rows.map((r: any, i: number) => (
                <tr key={i}>
                  <td>
                    <input
                      aria-label="Weight"
                      type="number"
                      step="any"
                      value={r.to ?? ""}
                      placeholder="∞"
                      onChange={(e) =>
                        alter("rows", i, { to: num(e.target.value) })
                      }
                    />
                  </td>
                  <td>
                    {choice(
                      units,
                      r.unit,
                      (unit) => alter("rows", i, { unit }),
                      "Unit",
                    )}
                  </td>
                  <td>
                    {r.unit === "step" && (
                      <input
                        type="number"
                        step="any"
                        value={r.step ?? ""}
                        onChange={(e) =>
                          alter("rows", i, { step: num(e.target.value) })
                        }
                      />
                    )}
                  </td>
                  {r.rates.map((v: number | null, j: number) => (
                    <td key={j}>
                      <MoneyCell
                        key={showFuel ? "fuel" : "freight"}
                        label={c.columns[j] + " row " + (i + 1)}
                        value={(showFuel ? r.fuelBasis?.[j] : v) ?? null}
                        placeholder={showFuel ? "Full freight" : undefined}
                        onChange={(next) =>
                          alter("rows", i, {
                            [showFuel ? "fuelBasis" : "rates"]: r.rates.map((p: any, k: number) =>
                              k === j ? next : showFuel ? r.fuelBasis?.[k] ?? null : p),
                          })
                        }
                      />
                    </td>
                  ))}
                  <td>
                    {remove(
                      () =>
                        update({
                          rows: c.rows.filter((_: any, n: number) => n !== i),
                        }),
                      "row",
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Button
          size="small"
          icon={<Plus size={13} />}
          onClick={() =>
            update({
              rows: [
                ...c.rows,
                { to: null, unit: "kg", rates: c.columns.map(() => null) },
              ],
            })
          }
        >
          Weight band
        </Button>
      </fieldset>
    </section>
  );
}
