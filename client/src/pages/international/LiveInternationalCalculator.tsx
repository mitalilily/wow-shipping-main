import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

export function LiveInternationalCalculator({ admin = false, embedded = false, publicEstimate = false }: { admin?: boolean; embedded?: boolean; publicEstimate?: boolean }) {
  const navigate = useNavigate();
  const [sellerId, setSellerId] = useState("");
  const [form, setForm] = useState({ originPostalCode: "", city:"", postalCode: "", country: "US", shipmentType: "goods", purpose: "Commercial", orderValue: "", originCode: "", weight: "", length: "", breadth: "", height: "" });
  const countries = useQuery({ queryKey: ["calculator-countries", admin, publicEstimate], queryFn: async () => (await api.get(publicEstimate ? "/public/international-countries" : "/global-postcodes/countries")).data.countries });
  const sellers = useQuery({ queryKey: ["calculator-sellers"], enabled: admin, queryFn: async () => (await api.get("/users", { params: { limit: 500, isActive: "true" } })).data.users });
  const quote = useMutation({ mutationFn: async () => (await api.post(publicEstimate ? "/public/international-rate-estimate" : "/international/calculator", {
    ...form, ...(admin ? { sellerId } : {}), packages: [{ weight: form.weight, length: form.length, breadth: form.breadth, height: form.height }],
  })).data });
  const field = (key: keyof typeof form, label: string, type = "text") => <label className="wow-field" key={key}><span>{label}</span><input type={type} required={!["originCode", "city", "postalCode"].includes(key)} maxLength={key === "postalCode" ? 30 : undefined} step="any" min={type === "number" ? (key === "orderValue" ? 0 : .05) : undefined} value={form[key]} onChange={e => { setForm({ ...form, [key]: e.target.value }); quote.reset(); }} /></label>;
  const error = (quote.error as any)?.response?.data?.error || quote.error?.message;
  return <div className="wow-international">
    {!embedded && <><h1>Rate Calculator</h1><nav className="wow-tabs" aria-label="Calculator type"><Link to="/tools/rate-calculator">Domestic</Link><Link to="/tools/international-rate-calculator" aria-current="page">International</Link></nav></>}
    <section className="wow-section"><h2>International shipping quote</h2><p className="wow-description">{publicEstimate ? "Get a shipping estimate from India in INR." : "Compare selling prices for your plan. No shipment is created or charged by this calculator."}</p>
      <form onSubmit={e => { e.preventDefault(); quote.mutate(); }}>
        <div className="wow-field-grid wow-three-columns">
          {admin && <label className="wow-field"><span>Seller / assigned plan</span><select required value={sellerId} onChange={e => { setSellerId(e.target.value); quote.reset(); }}><option value="">Select seller</option>{sellers.data?.map((s: any) => <option key={s.id} value={s.id}>{s.businessName || s.name || s.email} · {s.plan}</option>)}</select></label>}
          {field("originPostalCode", "Pickup pincode")}
          <label className="wow-field"><span>Destination country</span><select required value={form.country} onChange={e => { setForm({ ...form, country: e.target.value }); quote.reset(); }}>{countries.data?.filter((c: any) => c.code !== "IN").map((c: any) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
          {field("postalCode", "Destination postal / ZIP code (optional)")}
          {field("city","City or suburb (optional)")}
          <label className="wow-field"><span>Contents</span><select value={form.shipmentType} onChange={e => { setForm({ ...form, shipmentType: e.target.value, purpose: e.target.value === "documents" ? "Other" : form.purpose }); quote.reset(); }}><option value="goods">Non-document goods</option><option value="documents">Documents</option></select></label>
          <label className="wow-field"><span>Purpose</span><select value={form.purpose} onChange={e => { setForm({ ...form, purpose: e.target.value }); quote.reset(); }}>{["Commercial", "Gift", "Sample", "Other"].map(p => <option key={p}>{p}</option>)}</select></label>
          {field("orderValue", "Declared value (INR)", "number")}
          {field("weight", "Weight (kg)", "number")}{field("length", "Length (cm)", "number")}{field("breadth", "Breadth (cm)", "number")}{field("height", "Height (cm)", "number")}
        </div>
        {admin && <details className="wow-details"><summary>Dispatch origin code override (optional)</summary>{field("originCode", "Courier dispatch origin code")}</details>}
        <div className="wow-form-actions"><button className="wow-primary" disabled={quote.isPending}>{quote.isPending ? "Getting live quotes…" : "Calculate international rates"}</button></div>
      </form><small className="block mt-3 text-slate-600">Foreign currency conversion - <a href="https://www.exchangerate-api.com" rel="noreferrer" target="_blank">Rates by ExchangeRate-API</a></small>
    </section>
    {(error || countries.error || sellers.error) && <div role="alert" className="wow-notice wow-error">{error || "Unable to load form options. Please retry."}</div>}
    {quote.data && <section className="wow-section"><h2>Available shipping prices</h2><p>{quote.data.message}</p>{quote.data.warnings?.map((w: string) => <p className="wow-notice" key={w}>{w}</p>)}
      {!quote.data.quotes.length && <p className="wow-empty">{form.postalCode.trim() ? "No priced services are available for this shipment." : "No country estimate is available. Enter the destination postcode to check more services."}</p>}
      <div className="wow-carrier-grid">{quote.data.quotes.map((q: any) => <article className="wow-rate-result" key={`${q.carrier}-${q.id}`}><h3>{q.name}</h3><strong>INR {Number(q.total).toFixed(2)}</strong>{q.quoteBasis && <p className="wow-description">{q.quoteBasis}</p>}{!admin && !publicEstimate && <button type="button" className="wow-primary" onClick={() => {
        sessionStorage.setItem("wow-international-prefill", JSON.stringify({ country: form.country, city:form.city, postalCode: form.postalCode, shipmentType: form.shipmentType, packages: [{ weight: form.weight, length: form.length, breadth: form.breadth, height: form.height }], preferences: { purpose: form.purpose } }));
        navigate("/international/orders/create");
      }}>Create shipment</button>}</article>)}</div></section>}
  </div>;
}
