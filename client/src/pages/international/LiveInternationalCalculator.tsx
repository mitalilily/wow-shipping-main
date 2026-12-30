import { RateCourierLogo } from "@/components/common/RateCourierLogo";
import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

export function LiveInternationalCalculator({ admin = false, embedded = false, publicEstimate = false }: { admin?: boolean; embedded?: boolean; publicEstimate?: boolean }) {
  const navigate = useNavigate();
  const [sellerId, setSellerId] = useState("");
  const [form, setForm] = useState({ originPostalCode: "", city:"", postalCode: "", country: "US", shipmentType: "goods", purpose: "Commercial", orderValue: "", originCode: "" });
  const nextBoxId = useRef(1);
  const [boxes, setBoxes] = useState([{ id: 0, weight: "", length: "", breadth: "", height: "" }]);
  const packages = boxes.map(({ weight, length, breadth, height }) => ({ weight, length, breadth, height }));
  const updateBox = (id: number, key: "weight" | "length" | "breadth" | "height", value: string) => {
    setBoxes(current => current.map(box => box.id === id ? { ...box, [key]: value } : box));
    quote.reset();
  };
  const countries = useQuery({ queryKey: ["calculator-countries", admin, publicEstimate], queryFn: async () => (await api.get(publicEstimate ? "/public/international-countries" : "/global-postcodes/countries")).data.countries });
  const sellers = useQuery({ queryKey: ["calculator-sellers"], enabled: admin, queryFn: async () => (await api.get("/users", { params: { limit: 500, isActive: "true" } })).data.users });
  const quote = useMutation({ mutationFn: async () => (await api.post(publicEstimate ? "/public/international-rate-estimate" : "/international/calculator", {
    ...form, ...(admin ? { sellerId } : {}), packages,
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
        </div>
        <div className="wow-calculator-boxes">
          <div className="wow-calculator-boxes-heading"><h3>Packages</h3><button type="button" className="wow-secondary" disabled={boxes.length >= 50} onClick={() => { setBoxes(current => [...current, { id: nextBoxId.current++, weight: "", length: "", breadth: "", height: "" }]); quote.reset(); }}>+ Add box</button></div>
          {boxes.map((box, index) => <fieldset className="wow-calculator-box" key={box.id}>
            <legend>Box {index + 1}</legend>
            <div className="wow-field-grid wow-three-columns">{(["weight", "length", "breadth", "height"] as const).map(key => <label className="wow-field" key={key}><span>{key === "weight" ? "Weight (kg)" : `${key === "breadth" ? "Breadth" : key[0].toUpperCase() + key.slice(1)} (cm)`}</span><input type="number" required min={key === "weight" ? 0.05 : 0.51} max="1000" step="any" value={box[key]} onChange={e => updateBox(box.id, key, e.target.value)} /></label>)}</div>
            {boxes.length > 1 && <button type="button" className="wow-secondary" aria-label={`Remove box ${index + 1}`} onClick={() => { setBoxes(current => current.filter(item => item.id !== box.id)); quote.reset(); }}>Remove box</button>}
          </fieldset>)}
        </div>
        {admin && <details className="wow-details"><summary>Dispatch origin code override (optional)</summary>{field("originCode", "Courier dispatch origin code")}</details>}
        <div className="wow-form-actions"><button className="wow-primary" disabled={quote.isPending}>{quote.isPending ? "Getting live quotes…" : "Calculate international rates"}</button></div>
      </form><small className="block mt-3 text-slate-600">Foreign currency conversion - <a href="https://www.exchangerate-api.com" rel="noreferrer" target="_blank">Rates by ExchangeRate-API</a></small>
    </section>
    {(error || countries.error || sellers.error) && <div role="alert" className="wow-notice wow-error">{error || "Unable to load form options. Please retry."}</div>}
    {quote.data && <section className="wow-section"><h2>Available shipping prices</h2><p>{quote.data.message}</p>{quote.data.warnings?.map((w: string) => <p className="wow-notice" key={w}>{w}</p>)}
      {!quote.data.quotes.length && <p className="wow-empty">{form.postalCode.trim() ? "No priced services are available for this shipment." : "No country estimate is available. Enter the destination postcode to check more services."}</p>}
      <div className="wow-carrier-grid">{quote.data.quotes.map((q: any) => <article className="wow-rate-result" key={`${q.carrier}-${q.id}`}>
        <RateCourierLogo name={q.name} logo={q.logo} />
        <h3>{q.name}</h3><strong>INR {Number(q.total).toFixed(2)}</strong><p className="wow-description">Total shipping charge</p>{!admin && !publicEstimate && <button type="button" className="wow-primary" onClick={() => {
        sessionStorage.setItem("wow-international-prefill", JSON.stringify({ country: form.country, city:form.city, postalCode: form.postalCode, shipmentType: form.shipmentType, packages, preferences: { purpose: form.purpose } }));
        navigate("/international/orders/create");
      }}>Create shipment</button>}</article>)}</div></section>}
  </div>;
}
