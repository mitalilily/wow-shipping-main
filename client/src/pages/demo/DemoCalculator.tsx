import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { MapPin, Package } from "lucide-react";
const locations: Record<string, string> = {
  "110001": "New Delhi, Delhi",
  "400001": "Mumbai, Maharashtra",
  "560001": "Bengaluru, Karnataka",
  "600001": "Chennai, Tamil Nadu",
  "500001": "Hyderabad, Telangana",
  "411001": "Pune, Maharashtra",
};
export function DemoCalculator() {
  const [search] = useSearchParams(),
    [form, setForm] = useState({
      pickup: search.get("pickup") || "",
      delivery: search.get("destination") || "",
      weight: "",
      length: "",
      breadth: "",
      height: "",
      payment: "Prepaid",
      value: "",
      dangerous: "No",
    }),
    [quotes, setQuotes] = useState<any[] | null>(null),
    [notice, setNotice] = useState("");
  const input = (
    name: keyof typeof form,
    label: string,
    placeholder: string,
    type = "text",
    required = true,
  ) => (
    <label className="wow-field">
      <span>{label}</span>
      <input
        type={type}
        aria-label={label}
        placeholder={placeholder}
        value={form[name]}
        required={required}
        pattern={
          name === "pickup" || name === "delivery" ? "[0-9]{6}" : undefined
        }
        min={type === "number" ? "0.01" : undefined}
        step="any"
        onChange={(e) => {
          setForm({ ...form, [name]: e.target.value });
          setQuotes(null);
        }}
      />
      {name === "weight" && (
        <small>Note: Minimum chargeable weight is 0.5 kg</small>
      )}
    </label>
  );
  const radio = (name: "payment" | "dangerous", values: string[]) => (
    <div className="seller-radio-row">
      {values.map((v) => (
        <label key={v}>
          <input
            type="radio"
            name={name}
            value={v}
            checked={form[name] === v}
            onChange={() => {
              setForm({ ...form, [name]: v });
              setQuotes(null);
            }}
          />
          {v === "COD" ? "Cash on Delivery" : v}
        </label>
      ))}
    </div>
  );
  return (
    <>
      <nav className="wow-tabs seller-calculator-tabs">
        <Link aria-current="page" to="/tools/rate-calculator">
          Domestic
        </Link>
        <Link to="/tools/international-rate-calculator">International</Link>
      </nav>
      <div className="demo-detail-grid">
        <section className="demo-card">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setNotice("");
              if (form.dangerous === "Yes") {
                setQuotes(null);
                setNotice(
                  "Dangerous goods service is unavailable in the sample workspace.",
                );
                return;
              }
              const weight =
                Math.ceil(
                  Math.max(
                    0.5,
                    Number(form.weight),
                    (Number(form.length) *
                      Number(form.breadth) *
                      Number(form.height)) /
                      5000,
                  ) * 2,
                ) / 2;
              setQuotes(
                ["Delhivery", "DTDC", "Blue Dart"].map((courier, i) => ({
                  courier,
                  weight,
                  days: [3, 4, 2][i],
                  cod:
                    form.payment === "COD"
                      ? Math.max(35, Number(form.value) * 0.02)
                      : 0,
                  freight: weight * 2 * (45 + i * 12),
                })),
              );
            }}
          >
            <p>Shipment Type</p>
            <div className="seller-radio-row">
              <label>
                <input type="radio" checked readOnly />
                Forward
              </label>
            </div>
            <div className="wow-field-grid">
              {input(
                "pickup",
                "Pickup Pincode",
                "Enter 6 digit pickup area pincode",
              )}
              {input(
                "delivery",
                "Delivery Pincode",
                "Enter 6 digit delivery area pincode",
              )}
              {input("weight", "Actual Weight (kg)", "0.00", "number")}
              <div className="wow-field">
                <span>Dimensions (Optional)</span>
                <div className="seller-dimensions">
                  {(["length", "breadth", "height"] as const).map((k, i) => (
                    <label key={k}>
                      <input
                        aria-label={k}
                        type="number"
                        min="0.5"
                        step="any"
                        placeholder={["L", "B", "H"][i]}
                        value={form[k]}
                        onChange={(e) => {
                          setForm({ ...form, [k]: e.target.value });
                          setQuotes(null);
                        }}
                      />
                      <span>CM</span>
                    </label>
                  ))}
                </div>
                <small>Dimensional value should be greater than 0.5 cm</small>
              </div>
              <div className="wow-field">
                <span>Payment Type</span>
                {radio("payment", ["COD", "Prepaid"])}
              </div>
              {input(
                "value",
                "Shipment Value (₹)",
                "Enter the shipment value",
                "number",
                form.payment === "COD",
              )}
            </div>
            <div className="wow-field">
              <span>Shipping Dangerous Goods?</span>
              {radio("dangerous", ["Yes", "No"])}
            </div>
            <div className="demo-row-actions">
              <button className="wow-primary">Calculate</button>
              <button
                type="button"
                className="wow-secondary"
                onClick={() => {
                  setForm({
                    pickup: "",
                    delivery: "",
                    weight: "",
                    length: "",
                    breadth: "",
                    height: "",
                    payment: "Prepaid",
                    value: "",
                    dangerous: "No",
                  });
                  setQuotes(null);
                  setNotice("");
                }}
              >
                Reset
              </button>
            </div>
          </form>
          {notice && <p role="alert">{notice}</p>}
        </section>
        <aside className="demo-card seller-calculator-location">
          <h3>
            <MapPin size={18} />
            Pickup Location
          </h3>
          <span>{locations[form.pickup] || "City, State"}</span>
          <i />
          <h3>
            <MapPin size={18} />
            Delivery Location
          </h3>
          <span>{locations[form.delivery] || "City, State"}</span>
          <Package size={70} />
          <small>Sample locations and indicative rates</small>
        </aside>
      </div>
      {quotes && (
        <section className="demo-card" style={{ marginTop: 20 }}>
          <h3>Available Courier Estimates</h3>
          <div className="demo-table-wrap">
            <table className="demo-table">
              <thead>
                <tr>
                  {[
                    "Courier",
                    "Chargeable Weight",
                    "Estimated Delivery",
                    "Freight",
                    "COD Charges",
                    "Total",
                    "Action",
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {quotes.map((q) => (
                  <tr key={q.courier}>
                    <td>{q.courier}</td>
                    <td>{q.weight} kg</td>
                    <td>{q.days} working days</td>
                    <td>₹{q.freight.toFixed(2)}</td>
                    <td>₹{q.cod.toFixed(2)}</td>
                    <td>₹{(q.freight + q.cod).toFixed(2)}</td>
                    <td>
                      <Link className="wow-secondary" to="/orders/create">
                        Create Order
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="seller-live-disabled">
            Illustrative estimates only. Live courier booking is disabled.
          </p>
        </section>
      )}
      <section className="seller-calculator-terms">
        <h3>Terms & Conditions</h3>
        <p>
          Sample chargeable weight is the greater of actual and volumetric
          weight, rounded up to the next half kilogram. Volumetric weight =
          Length × Breadth × Height ÷ 5000.
        </p>
        <p>
          COD estimates use the higher of ₹35 or 2% of shipment value. These are
          demo values and do not quote actual courier rates or serviceability.
        </p>
      </section>
    </>
  );
}
