import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import {
  CarrierLogo,
  countries,
  errorMessage,
  Field,
  Notice,
  Section,
} from "./common";
const initial = {
  pincode: "",
  country: "US",
  purpose: "Gift",
  shipmentType: "Ecommerce",
  weight: "",
  length: "",
  breadth: "",
  height: "",
};
export function InternationalRateCalculatorPage() {
  const [form, setForm] = useState(initial);
  const [provider, setProvider] = useState("demo");
  const [skynet, setSkynet] = useState({
    originCode: "",
    bookingDate: new Date().toLocaleDateString("en-CA"),
    shipmentType: "goods",
  });
  const quote = useMutation({
    mutationFn: async () =>
      provider === "skynet"
        ? (
            await api.post("/international/skynet/rates", {
              ...skynet,
              country: form.country,
              packages: [
                {
                  weight: form.weight,
                  length: form.length,
                  breadth: form.breadth,
                  height: form.height,
                },
              ],
            })
          ).data
        : (await api.post("/international/rates", form)).data,
  });
  return (
    <div className="wow-international">
      <h1>Shipping Rate Calculator</h1>
      <nav className="wow-tabs" aria-label="Calculator type">
        <Link to="/tools/rate-calculator">Domestic</Link>
        <Link to="/tools/international-rate-calculator" aria-current="page">
          International
        </Link>
      </nav>
      <Field label="Rate source">
        <select
          value={provider}
          onChange={(e) => {
            setProvider(e.target.value);
            quote.reset();
          }}
        >
          <option value="demo">Demo estimates · Aramex / DHL / FedEx</option>
          <option value="skynet">SkyNet · Live account rates</option>
        </select>
      </Field>
      <div className="wow-row">
        <p className="wow-description">
          {provider === "skynet"
            ? "Get live rates from your assigned SkyNet account."
            : "Compare illustrative demo estimates for Aramex, DHL and FedEx."}
        </p>
        <button
          type="button"
          className="wow-secondary"
          onClick={() => {
            setForm({
              ...initial,
              pincode: "110001",
              weight: "0.5",
              length: "20",
              breadth: "15",
              height: "10",
            });
            quote.reset();
          }}
        >
          Fill Sample Package
        </button>
      </div>
      <div className="wow-calculator-layout">
        <Section title="Shipping Rate Calculator">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              quote.mutate();
            }}
          >
            <div className="wow-field-grid">
              {provider === "skynet" ? (
                <>
                  <Field label="SkyNet origin hub code">
                    <input
                      required
                      value={skynet.originCode}
                      maxLength={20}
                      onChange={(e) =>
                        setSkynet({ ...skynet, originCode: e.target.value })
                      }
                      placeholder="Carrier-assigned code, e.g. DEL"
                    />
                  </Field>
                  <Field label="Booking date">
                    <input
                      required
                      type="date"
                      value={skynet.bookingDate}
                      onChange={(e) =>
                        setSkynet({ ...skynet, bookingDate: e.target.value })
                      }
                    />
                  </Field>
                </>
              ) : (
                <Field label="Pickup Pincode">
                  <input
                    required
                    pattern="[0-9]{6}"
                    maxLength={6}
                    placeholder="Enter 6 digit pickup area pincode"
                    value={form.pincode}
                    onChange={(e) =>
                      setForm({ ...form, pincode: e.target.value })
                    }
                  />
                </Field>
              )}
              <Field label="Destination Country">
                <select
                  value={form.country}
                  onChange={(e) =>
                    setForm({ ...form, country: e.target.value })
                  }
                >
                  {countries.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Shipment Purpose">
                <select
                  value={form.purpose}
                  onChange={(e) =>
                    setForm({ ...form, purpose: e.target.value })
                  }
                >
                  {["Gift", "Sample", "Commercial"].map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </Field>
              {provider === "skynet" ? (
                <Field label="Shipment type">
                  <select
                    value={skynet.shipmentType}
                    onChange={(e) =>
                      setSkynet({ ...skynet, shipmentType: e.target.value })
                    }
                  >
                    <option value="goods">Non-document goods</option>
                    <option value="documents">Documents</option>
                  </select>
                </Field>
              ) : (
                <Field label="Shipment Type">
                  <select
                    value={form.shipmentType}
                    onChange={(e) =>
                      setForm({ ...form, shipmentType: e.target.value })
                    }
                  >
                    <option>Ecommerce</option>
                  </select>
                </Field>
              )}
              {[
                ["weight", "Actual Weight (Kg)"],
                ["length", "Length (cm)"],
                ["breadth", "Breadth (cm)"],
                ["height", "Height (cm)"],
              ].map(([key, label]) => (
                <Field
                  label={label}
                  key={key}
                  hint={
                    key === "weight"
                      ? "Minimum chargeable weight is 0.05 kg."
                      : "Enter the outside dimensions of the packed shipment in centimetres."
                  }
                >
                  <input
                    type="number"
                    required
                    min={key === "weight" ? 0.05 : 0.51}
                    step="any"
                    placeholder="0.00"
                    value={form[key as keyof typeof initial]}
                    onChange={(e) =>
                      setForm({ ...form, [key]: e.target.value })
                    }
                  />
                </Field>
              ))}
            </div>
            <div className="wow-form-actions">
              <button className="wow-primary" disabled={quote.isPending}>
                {quote.isPending ? "Calculating…" : "Calculate"}
              </button>
              <button
                className="wow-secondary"
                type="button"
                onClick={() => {
                  setForm(initial);
                  quote.reset();
                }}
              >
                Reset
              </button>
            </div>
          </form>
        </Section>
        <Section title="How chargeable weight works">
          <p>
            Freight is calculated using the higher of actual and volumetric
            weight.
          </p>
          <div className="wow-formula">
            Length × Breadth × Height
            <br />
            <b>÷ 5000</b>
          </div>
          <p>
            Aramex uses a divisor of 6000. Final serviceability, duties, taxes
            and surcharges depend on your carrier agreement.
          </p>
          <Link to="/settings/international/preferences">
            Manage international preferences
          </Link>
        </Section>
      </div>
      {quote.error && <Notice error>{errorMessage(quote.error)}</Notice>}
      {quote.data && (
        <Section title="Available Courier Rates">
          <Notice>{quote.data.message}</Notice>
          <div className="wow-carrier-grid">
            {(quote.data.quotes || []).map((q: any) => (
              <div
                className="wow-rate-result"
                key={`${q.carrier}-${q.service}`}
              >
                <CarrierLogo carrier={q.carrier} />
                <h3>{q.service}</h3>
                <strong>₹{q.price.toFixed(2)}</strong>
                <p>{q.chargeableWeight.toFixed(3)} kg chargeable</p>
                <p>{q.transitDays || "Transit time to be confirmed"}</p>
                <Link
                  className="wow-primary"
                  to={`/international/orders/create?carrier=${q.carrier}`}
                >
                  Create Order
                </Link>
              </div>
            ))}
            {(quote.data.rates || []).map((r: any) => (
              <div className="wow-rate-result" key={r.id}>
                <CarrierLogo carrier="skynet" />
                <h3>{r.name}</h3>
                <strong>₹{r.total.toFixed(2)}</strong>
                <p>
                  Freight ₹{r.rate.toFixed(2)} · Fuel/other ₹
                  {(r.fuel + r.other).toFixed(2)} · Tax ₹
                  {(r.igst + r.cgst + r.sgst).toFixed(2)}
                </p>
                {r.note && <p>{r.note}</p>}
                {r.bookable ? (
                  <Link
                    className="wow-primary"
                    to="/international/orders/create?carrier=skynet"
                  >
                    Create Order
                  </Link>
                ) : (
                  <p>API booking is unavailable for this offer.</p>
                )}
              </div>
            ))}
            {quote.data.rates?.length === 0 && (
              <Notice>
                No SkyNet rates were found for this route and weight.
              </Notice>
            )}
          </div>
        </Section>
      )}
    </div>
  );
}
export function InternationalTrackingPage() {
  const [params] = useSearchParams();
  const [awb, setAwb] = useState(params.get("awb") || "");
  const autoTracked = useRef("");
  const samples = useQuery({
    queryKey: ["international-tracking-samples"],
    queryFn: async () => (await api.get("/international/orders")).data.orders,
  });
  const tracking = useMutation({
    mutationFn: async (target: string) =>
      (await api.get("/international/tracking", { params: { awb: target } }))
        .data,
  });
  useEffect(() => {
    const target = params.get("awb");
    if (target && autoTracked.current !== target) {
      autoTracked.current = target;
      setAwb(target);
      tracking.mutate(target);
    }
  }, [params, tracking]);
  const advance = useMutation({
    mutationFn: () =>
      api.post(`/international/orders/${tracking.data.order.id}/demo-advance`),
    onSuccess: () => tracking.mutate(tracking.data.order.awb),
  });
  return (
    <div className="wow-international">
      <h1>Track Your Shipment</h1>
      <nav className="wow-tabs" aria-label="Tracking type">
        <Link to="/tools/order-tracking">Domestic</Link>
        <Link aria-current="page" to="/tools/international-tracking">
          International
        </Link>
      </nav>
      <Section
        title="International Shipment Tracking"
        description="Find an international shipment in your account using its AWB."
      >
        <form
          className="wow-tracking-form"
          onSubmit={(e) => {
            e.preventDefault();
            tracking.mutate(awb);
          }}
        >
          <Field label="AWB Number">
            <input
              required
              value={awb}
              onChange={(e) => setAwb(e.target.value.trim())}
              placeholder="Enter your international AWB"
              maxLength={100}
            />
          </Field>
          <button className="wow-primary" disabled={tracking.isPending}>
            {tracking.isPending ? "Tracking…" : "Track"}
          </button>
          {samples.data?.some((o: any) => o.awb) && (
            <button
              type="button"
              className="wow-secondary"
              disabled={tracking.isPending}
              onClick={() => {
                const sample =
                  samples.data.find(
                    (o: any) => o.awb && o.status !== "delivered",
                  ) || samples.data.find((o: any) => o.awb);
                setAwb(sample.awb);
                tracking.mutate(sample.awb);
              }}
            >
              Try Sample Shipment
            </button>
          )}
        </form>
      </Section>
      {tracking.error && <Notice error>{errorMessage(tracking.error)}</Notice>}
      {tracking.data && (
        <Section title="Shipment Details">
          <div className="wow-row">
            <CarrierLogo carrier={tracking.data.order.carrier} />
            <span className="wow-status">{tracking.data.order.status}</span>
          </div>
          <p>{tracking.data.order.reference}</p>
          <p>AWB: {tracking.data.order.awb}</p>
          <Notice>{tracking.data.message}</Notice>
          <ol className="wow-demo-timeline">
            {tracking.data.events?.map((event: any, index: number) => (
              <li key={event.stage ?? index}>
                <strong>{event.title}</strong>
                <p>{event.description}</p>
                {event.occurred_at && (
                  <time>
                    {Number.isNaN(Date.parse(event.occurred_at))
                      ? event.occurred_at
                      : new Date(event.occurred_at).toLocaleString()}
                  </time>
                )}
              </li>
            ))}
          </ol>
          {tracking.data.canAdvance && (
            <button
              className="wow-secondary"
              type="button"
              disabled={advance.isPending}
              onClick={() => advance.mutate()}
            >
              {advance.isPending ? "Simulating…" : "Simulate Next Update"}
            </button>
          )}
          {advance.error && (
            <Notice error>{errorMessage(advance.error)}</Notice>
          )}
        </Section>
      )}
    </div>
  );
}
