import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { MapPin, Plus, Package } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
type Props = {
  form: any;
  setForm: (f: any) => void;
  pending: boolean;
  save: (draft: boolean, ship: boolean) => Promise<void>;
};
export function DemoOrderForm({ form, setForm, pending, save }: Props) {
  const pickups = useQuery({
    queryKey: ["pickup-addresses"],
    queryFn: async () =>
      (await api.get("/pickup-addresses")).data.addresses as any[],
  });
  const workspace = useQuery({
    queryKey: ["demo-workspace"],
    queryFn: async () => (await api.get("/demo/workspace")).data,
  });
  const selection =
    workspace.data?.settings?.["courier-selection"]?.couriers || {};
  const couriers = ["Delhivery", "DTDC", "Blue Dart"].filter(
    (c) => selection[c] !== false,
  );
  const ref = useRef<HTMLFormElement>(null),
    [billing, setBilling] = useState(form.billingSame !== false);
  const field = (
    key: string,
    title: string,
    type = "text",
    required = true,
  ) => (
    <label className="wow-field">
      <span>{title}</span>
      <input
        type={type}
        required={required}
        inputMode={key === "pincode" ? "numeric" : undefined}
        pattern={
          key === "pincode"
            ? "[0-9]{6}"
            : key === "phone"
              ? "[0-9]{10}"
              : undefined
        }
        min={
          type === "number" ? (key === "quantity" ? "1" : "0.01") : undefined
        }
        step={
          type === "number" ? (key === "quantity" ? "1" : "any") : undefined
        }
        value={
          key === "amount"
            ? Number(form.amount) / (Number(form.quantity) || 1)
            : form[key] || ""
        }
        onChange={(e) => {
          const value = e.target.value;
          if (key === "quantity")
            setForm({
              ...form,
              quantity: value,
              amount:
                (Number(form.amount) / (Number(form.quantity) || 1)) *
                Number(value),
            });
          else if (key === "amount")
            setForm({
              ...form,
              amount: Number(value) * (Number(form.quantity) || 1),
            });
          else setForm({ ...form, [key]: value });
        }}
      />
    </label>
  );
  return (
    <>
      <nav className="wow-tabs">
        <Link aria-current="page" to="/orders/create">
          Domestic Order
        </Link>
        <Link to="/international/orders/create">International Order</Link>
      </nav>
      <div className="seller-subtabs">
        <button className="active">Single Order</button>
        <Link className="seller-button" to="/orders/bulk-upload">
          Bulk Order
        </Link>
      </div>
      <form
        ref={ref}
        className="demo-order-form"
        onSubmit={async (e) => {
          e.preventDefault();
          await save(false, false);
        }}
      >
        <div className="demo-pane-scroll">
          <section className="demo-card">
            <h3>Pickup Address</h3>
            <label className="wow-field">
              <span>Pickup location</span>
              <select
                aria-label="Pickup Address"
                value={
                  form.pickupId ||
                  pickups.data?.find((p) => p.isPrimary)?.id ||
                  ""
                }
                onChange={(e) => setForm({ ...form, pickupId: e.target.value })}
              >
                {(pickups.data || [])
                  .filter((p) => p.isActive)
                  .map((p) => (
                    <option value={p.id} key={p.id}>
                      {p.nickname} | {p.addressLine1}, {p.city}, {p.state}{" "}
                      {p.pincode}
                    </option>
                  ))}
              </select>
            </label>
            <Link className="seller-button" to="/settings/pickup-addresses">
              <MapPin size={14} />
              Manage Pickup Addresses
            </Link>
          </section>
          <section className="demo-card">
            <h3>Delivery Details</h3>
            <p>
              Enter the delivery details of your buyer for whom you are making
              this order.
            </p>
            <div className="wow-field-grid">
              {field("phone", "Mobile Number")}
              {field("name", "Full Name")}
              {field("address", "Complete Address")}
              {field("landmark", "Landmark (Optional)", "text", false)}
              {field("pincode", "Pincode")}
              {field("city", "City")}
              {field("email", "Email (Optional)", "email", false)}
            </div>
            <label className="demo-checkbox">
              <input
                type="checkbox"
                checked={billing}
                onChange={(e) => {
                  setBilling(e.target.checked);
                  setForm({ ...form, billingSame: e.target.checked });
                }}
              />
              Billing Details are same as Delivery Details
            </label>
            {!billing && (
              <div className="wow-field-grid">
                {field("billingName", "Billing Name")}
                {field("billingAddress", "Billing Address")}
              </div>
            )}
          </section>
          <section className="demo-card">
            <h3>Payment Method</h3>
            <p>Select the payment mode chosen by the buyer for this order.</p>
            <div className="seller-radio-row">
              {["COD", "Prepaid"].map((v) => (
                <label key={v}>
                  <input
                    type="radio"
                    name="payment"
                    value={v}
                    checked={form.paymentMode === v}
                    onChange={() => setForm({ ...form, paymentMode: v })}
                  />
                  {v === "COD" ? "Cash on Delivery" : v}
                </label>
              ))}
            </div>
          </section>
          <section className="demo-card">
            <h3>Product Details</h3>
            <div className="wow-field-grid">
              {field("product", "Product Name")}
              {field("sku", "SKU")}
              {field("amount", "Unit Price (₹)", "number")}
              {field("quantity", "Quantity", "number")}
            </div>
            <div className="seller-order-total">
              <span>Total Order Value</span>
              <strong>
                ₹{(Number(form.amount) || 0).toLocaleString("en-IN")}
              </strong>
            </div>
            <small>
              All prices and charges in this workspace are illustrative.
            </small>
          </section>
          <section className="demo-card">
            <h3>Package Details</h3>
            <p>
              Provide the details of the final package that includes all ordered
              items packed together.
            </p>
            <div className="wow-field-grid">
              {field("weight", "Dead Weight (kg)", "number")}
              {field("length", "Length (cm)", "number")}
              {field("breadth", "Breadth (cm)", "number")}
              {field("height", "Height (cm)", "number")}
            </div>
            <div className="seller-order-total">
              <span>Applicable Weight</span>
              <strong>
                {Math.max(
                  Number(form.weight) || 0,
                  (Number(form.length) *
                    Number(form.breadth) *
                    Number(form.height) || 0) / 5000,
                ).toFixed(2)}{" "}
                kg
              </strong>
            </div>
            <p>
              Applicable weight is the higher of dead weight or volumetric
              weight.
            </p>
          </section>
          <section className="demo-card">
            <details>
              <summary>Other Details</summary>
              <div className="wow-field-grid">
                {field(
                  "reference",
                  "Order Reference (Optional)",
                  "text",
                  false,
                )}
                <label className="wow-field">
                  <span>Preferred Courier for Demo</span>
                  <select
                    value={form.courier}
                    onChange={(e) =>
                      setForm({ ...form, courier: e.target.value })
                    }
                  >
                    {couriers.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
              </div>
            </details>
          </section>
        </div>
        <div className="demo-form-footer">
          <span className="seller-live-disabled">
            <Package size={14} />
            Live booking disabled
          </span>
          <Link className="wow-secondary" to="/orders">
            Cancel
          </Link>
          <button
            type="button"
            className="wow-secondary"
            disabled={pending}
            onClick={() => save(true, false)}
          >
            Save Draft
          </button>
          <button
            type="button"
            className="wow-secondary"
            disabled={pending}
            onClick={() => {
              if (ref.current?.reportValidity()) void save(false, true);
            }}
          >
            Ship Now · Demo
          </button>
          <button type="submit" className="wow-primary" disabled={pending}>
            <Plus size={14} />
            Add Order
          </button>
        </div>
      </form>
    </>
  );
}
