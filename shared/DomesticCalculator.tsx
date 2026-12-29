import { useState } from "react";
import { Input, InputNumber, Select } from "antd";
import { Plus, Trash2 } from "lucide-react";

export type DomesticBox = { quantity: number; weight: number; length: number; breadth: number; height: number };
export type DomesticQuote = {
  key: string;
  name: string;
  kind: "parcel" | "freight";
  total: number;
  zone: string;
  chargeableWeightKg: number;
  logo?: string | null;
  serviceProvider?: string;
  mode?: string;
};
export type DomesticQuoteRequest = {
  orderType: "B2C" | "B2B";
  origin: string;
  destination: string;
  paymentType: "prepaid" | "cod";
  orderAmount: number;
  boxes: DomesticBox[];
  plan?: string;
};

type Props = {
  fetchParcel: (request: DomesticQuoteRequest) => Promise<DomesticQuote[]>;
  fetchFreight: (request: DomesticQuoteRequest) => Promise<DomesticQuote[]>;
  plans?: Array<{ label: string; value: string }>;
};

const blankBox = (): DomesticBox => ({ quantity: 1, weight: 0, length: 0, breadth: 0, height: 0 });
const money = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(value);

export function DomesticCalculator({ fetchParcel, fetchFreight, plans }: Props) {
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [paymentType, setPaymentType] = useState<"prepaid" | "cod">("prepaid");
  const [orderType, setOrderType] = useState<"B2C" | "B2B">("B2C");
  const [orderAmount, setOrderAmount] = useState(0);
  const [plan, setPlan] = useState("basic");
  const [boxes, setBoxes] = useState<DomesticBox[]>([blankBox()]);
  const [quotes, setQuotes] = useState<DomesticQuote[] | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const updateBox = (index: number, key: keyof DomesticBox, value: number | null) => {
    setQuotes(null);
    setBoxes((current) => current.map((box, i) => i === index ? { ...box, [key]: value ?? 0 } : box));
  };

  const calculate = async () => {
    setErrors([]);
    setQuotes(null);
    if (!/^\d{6}$/.test(origin) || !/^\d{6}$/.test(destination)) {
      setErrors(["Enter valid six-digit pickup and delivery PIN codes."]);
      return;
    }
    if (boxes.reduce((sum, box) => sum + box.quantity, 0) > 100 || boxes.some((box) => !Number.isInteger(box.quantity) || box.quantity < 1 || box.weight <= 0 || box.length <= 0 || box.breadth <= 0 || box.height <= 0)) {
      setErrors(["Enter quantity, weight and all three dimensions for every box (maximum 100 boxes)."]);
      return;
    }
    const request = { origin, destination, paymentType, orderAmount, boxes, plan, orderType };
    setBusy(true);
    const result = await (orderType === "B2C" ? fetchParcel(request) : fetchFreight(request))
      .then((value) => ({ status: "fulfilled" as const, value }))
      .catch((reason) => ({ status: "rejected" as const, reason }));
    setBusy(false);
    if (result.status === "fulfilled") setQuotes(result.value.sort((a, b) => a.total - b.total));
    else setErrors([`${orderType} rates: ${result.reason instanceof Error ? result.reason.message : "Could not calculate"}`]);
  };

  const field = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-slate-900 focus-within:border-blue-600";
  return (
    <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Domestic rate calculator</h2>
        <p className="mt-1 text-sm text-slate-600">Choose B2C or B2B, enter your route and package details, then compare available courier rates.</p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="space-y-1 text-sm font-medium text-slate-800">Shipment type
          <Select aria-label="Shipment type" value={orderType} onChange={(value) => { setOrderType(value); setQuotes(null); setErrors([]); }} options={[{ value: "B2C", label: "B2C" }, { value: "B2B", label: "B2B" }]} className="w-full" />
        </label>
        <label className="space-y-1 text-sm font-medium text-slate-800">Pickup PIN
          <Input aria-label="Pickup PIN" inputMode="numeric" maxLength={6} value={origin} onChange={(event) => { setOrigin(event.target.value.replace(/\D/g, "")); setQuotes(null); }} className={field} />
        </label>
        <label className="space-y-1 text-sm font-medium text-slate-800">Delivery PIN
          <Input aria-label="Delivery PIN" inputMode="numeric" maxLength={6} value={destination} onChange={(event) => { setDestination(event.target.value.replace(/\D/g, "")); setQuotes(null); }} className={field} />
        </label>
        <label className="space-y-1 text-sm font-medium text-slate-800">Payment
          <Select aria-label="Payment" value={paymentType} onChange={(value) => { setPaymentType(value); setQuotes(null); }} options={[{ value: "prepaid", label: "Prepaid" }, { value: "cod", label: "COD" }]} className="w-full" />
        </label>
        <label className="space-y-1 text-sm font-medium text-slate-800">Order value (₹)
          <InputNumber aria-label="Order value" min={0} value={orderAmount} onChange={(value) => { setOrderAmount(value ?? 0); setQuotes(null); }} className={field} />
        </label>
        {plans && <label className="space-y-1 text-sm font-medium text-slate-800">Plan
          <Select aria-label="Plan" value={plan} onChange={(value) => { setPlan(value); setQuotes(null); }} options={plans} className="w-full" />
        </label>}
      </div>
      <div className="space-y-3">
        <h3 className="text-sm font-semibold text-slate-900">Boxes</h3>
        {boxes.map((box, index) => <div key={index} className="grid grid-cols-2 items-end gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-6">
          {(["quantity", "weight", "length", "breadth", "height"] as const).map((key) => <label key={key} className="space-y-1 text-xs font-medium text-slate-700">
            {({ quantity: "Qty", weight: "Weight (kg)", length: "Length (cm)", breadth: "Breadth (cm)", height: "Height (cm)" } as const)[key]}
            <InputNumber aria-label={`Box ${index + 1} ${key}`} min={key === "quantity" ? 1 : 0.01} max={key === "quantity" ? 100 : undefined} value={box[key] || null} onChange={(value) => updateBox(index, key, value)} className={field} />
          </label>)}
          <button type="button" aria-label={`Remove box ${index + 1}`} disabled={boxes.length === 1} onClick={() => { setBoxes((current) => current.filter((_, i) => i !== index)); setQuotes(null); }} className="inline-flex h-10 items-center justify-center rounded-xl border border-slate-300 bg-white text-red-700 disabled:opacity-40"><Trash2 size={16} /></button>
        </div>)}
        <button type="button" onClick={() => { setBoxes((current) => [...current, blankBox()]); setQuotes(null); }} className="inline-flex items-center gap-2 rounded-xl border border-slate-400 bg-white px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50"><Plus size={16} /> Add box</button>
      </div>
      <button type="button" disabled={busy} onClick={calculate} className="rounded-xl border border-blue-800 bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 disabled:opacity-60">{busy ? "Calculating…" : "Calculate rates"}</button>
      {errors.length > 0 && <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">{errors.map((error) => <p key={error}>{error}</p>)}</div>}
      {quotes && <div aria-live="polite" className="rounded-xl border border-slate-200 bg-slate-50 p-4">
        {quotes.length === 0 ? <p className="text-sm text-slate-700">No priced {orderType} courier is available for this route and package. Check the matching plan rates and serviceability.</p> : <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {quotes.map((quote) => <article key={quote.key} className="flex min-h-48 flex-col items-center rounded-xl border border-slate-200 bg-white p-5 text-center shadow-sm">
            {quote.logo ? <img src={quote.logo} alt={`${quote.name} logo`} className="mb-3 h-12 max-w-44 object-contain" /> : <div className="mb-3 flex h-12 w-44 items-center justify-center rounded-lg bg-slate-100 text-sm font-bold text-slate-700">{quote.name}</div>}
            <h3 className="text-base font-semibold text-slate-900">{quote.name}</h3>
            <p className="mt-1 text-xs text-slate-600">{orderType} · {quote.mode || (orderType === "B2B" ? "Freight" : "Courier")}</p>
            <p className="mt-1 text-xs text-slate-600">Chargeable weight: {quote.chargeableWeightKg.toFixed(2)} kg</p>
            <p className="mt-1 text-xs text-slate-600">Zone: {quote.zone}</p>
            <strong className="mt-auto pt-4 text-xl text-slate-900">{money(quote.total)}</strong>
            <span className="text-xs text-slate-600">Total shipping charge</span>
          </article>)}
        </div>}
      </div>}
    </section>
  );
}
