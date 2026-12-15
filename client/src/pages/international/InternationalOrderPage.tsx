import { M5cBooking } from "./M5cBooking";
import { useEffect, useRef, useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { usePickupAddresses } from "@/pages/settings/pickup-addresses/queries";
import {
  CarrierLogo,
  countries,
  currencies,
  errorMessage,
  Field,
  Guide,
  Notice,
  Section,
  ShippingTabs,
} from "./common";

const blankProduct = () => ({
  name: "",
  sku: "",
  price: "",
  quantity: 1,
  hsn: "",
  description: "",
});
const initialOrder = () => ({
  carrier: "",
  pickupAddressId: "",
  country: "US",
  postalCode: "",
  state: "",
  city: "",
  address1: "",
  address2: "",
  phone: "",
  name: "",
  email: "",
  company: "",
  orderId: "",
  orderDate: new Date().toLocaleDateString("en-CA"),
  invoiceNumber: "",
  weight: "",
  length: "",
  breadth: "",
  height: "",
  products: [blankProduct()],
  preferences: {
    purpose: "Gift",
    currency: "INR",
    igst: "A",
    incoterm: "CIF",
    commodity3c: false,
    meis: false,
  },
  billingSame: true,
  billingAddress: "",
  shippingCharges: "",
  giftWrap: "",
  transactionFee: "",
  discount: "",
});
export function InternationalOrderPage() {
  const defaultsApplied = useRef(false);
  const { id } = useParams();
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [form, setForm] = useState<any>(initialOrder);
  const [selected, setSelected] = useState(false);
  const [notice, setNotice] = useState("");
  const [reviewId, setReviewId] = useState<string | null>(null);
  const reviewDialog = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!reviewId) return;
    const previous = document.activeElement as HTMLElement | null;
    reviewDialog.current?.focus();
    return () => previous?.focus();
  }, [reviewId]);
  const [downloadError, setDownloadError] = useState("");
  const quote = useMutation({
    mutationFn: async (target: string) =>
      (await api.get(`/international/orders/${target}/quote`)).data,
  });
  async function reviewShipment() {
    try {
      const target = (await save.mutateAsync(true)).id;
      setReviewId(target);
      quote.mutate(target);
    } catch {
      /* mutation shows the validation error */
    }
  }
  async function downloadDocument(kind: string) {
    try {
      const { data } = await api.get(
        `/international/orders/${id}/documents/${kind}`,
        { responseType: "blob" },
      );
      const url = URL.createObjectURL(data);
      const a = document.createElement("a");
      a.href = url;
      a.download = `DEMO-${kind}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setDownloadError(errorMessage(e));
    }
  }

  useEffect(() => {
    setForm(initialOrder());
    setSelected(false);
    setNotice("");
    defaultsApplied.current = false;
  }, [id]);
  const carriers = useQuery({
    queryKey: ["international-carriers"],
    queryFn: async () =>
      (await api.get("/international/carriers")).data.carriers,
  });
  const saved = useQuery({
    queryKey: ["international-order", id],
    queryFn: async () => (await api.get(`/international/orders/${id}`)).data,
    enabled: !!id,
  });
  const defaults = useQuery({
    queryKey: ["international-order-defaults"],
    queryFn: async () => (await api.get("/international/order-defaults")).data,
    enabled: !id,
  });
  useEffect(() => {
    if (!id && defaults.data && !defaultsApplied.current) {
      setForm((f: any) => ({
        ...f,
        preferences: { ...f.preferences, ...defaults.data.preferences },
      }));
      defaultsApplied.current = true;
    }
  }, [defaults.data, id]);
  const {
    data: addresses,
    isLoading: pickupLoading,
    error: pickupError,
  } = usePickupAddresses();
  useEffect(() => {
    if (saved.data) {
      setForm({ ...initialOrder(), ...saved.data.data });
      setSelected(true);
    }
  }, [saved.data]);
  useEffect(() => {
    const carrier = search.get("carrier");
    if (!id && carrier && carriers.data?.some((c: any) => c.id === carrier)) {
      setForm((f: any) => ({ ...f, carrier }));
      setSelected(true);
    }
    if (!id && !carrier && carriers.data?.length) {
      setForm((f: any) => ({
        ...f,
        carrier: f.carrier || carriers.data[0].id,
      }));
      setSelected(true);
    }
  }, [search, carriers.data, id]);
  useEffect(() => {
    if (!id && addresses?.length)
      setForm((f: any) => ({
        ...f,
        pickupAddressId:
          f.pickupAddressId ||
          (addresses.find((a) => a.isPrimary) || addresses[0]).id,
      }));
  }, [addresses, id]);
  const save = useMutation({
    mutationFn: async (submit: boolean) =>
      (
        await api[id ? "put" : "post"](
          id ? `/international/orders/${id}` : "/international/orders",
          { data: form, submit },
        )
      ).data,
    onSuccess: (order) => {
      qc.invalidateQueries({ queryKey: ["international-orders"] });
      qc.invalidateQueries({ queryKey: ["international-order", order.id] });
      setNotice(
        order.status === "ready"
          ? "Order saved and ready for booking. It has not been booked or charged."
          : "Draft saved.",
      );
      if (!id) navigate(`/international/orders/${order.id}`, { replace: true });
    },
  });
  const ship = useMutation({
    mutationFn: () =>
      api.post(`/international/orders/${reviewId || id}/ship`, {
        confirmDemo: true,
      }),
    onSuccess: ({ data }) => {
      qc.invalidateQueries({ queryKey: ["international-orders"] });
      qc.invalidateQueries({ queryKey: ["international-order", data.id] });
      setReviewId(null);
      setNotice(`Demo shipment booked. AWB: ${data.awb}. No payment was made.`);
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
  });
  const update = (key: string, value: any) => {
    setNotice("");
    setForm((f: any) => ({ ...f, [key]: value }));
  };
  const preference = (key: string, value: any) =>
    setForm((f: any) => ({
      ...f,
      preferences: { ...f.preferences, [key]: value },
    }));
  const input = (
    key: string,
    label: string,
    options?: {
      type?: string;
      hint?: string;
      optional?: boolean;
      placeholder?: string;
    },
  ) => (
    <Field label={label} hint={options?.hint} optional={options?.optional}>
      <input
        value={form[key] ?? ""}
        onChange={(e) => update(key, e.target.value)}
        type={options?.type || "text"}
        maxLength={500}
        placeholder={options?.placeholder || `Enter ${label}`}
      />
    </Field>
  );
  const products: any[] = form.products;
  const subtotal = products.reduce(
    (sum, p) => sum + (Number(p.price) || 0) * (Number(p.quantity) || 0),
    0,
  );
  const other =
    (Number(form.shippingCharges) || 0) +
    (Number(form.giftWrap) || 0) +
    (Number(form.transactionFee) || 0) -
    (Number(form.discount) || 0);
  const divisor = form.carrier === "aramex" ? 6000 : 5000;
  const volumetric =
    ((Number(form.length) || 0) *
      (Number(form.breadth) || 0) *
      (Number(form.height) || 0)) /
    divisor;
  function fillSampleOrder() {
    setForm((f: any) => ({
      ...initialOrder(),
      carrier: f.carrier,
      pickupAddressId: f.pickupAddressId,
      country: "US",
      postalCode: "10001",
      state: "NY",
      city: "New York",
      address1: "123 Sample Street",
      phone: "+12025550147",
      name: "Alex Demo",
      email: "alex@example.invalid",
      weight: 0.5,
      length: 20,
      breadth: 15,
      height: 10,
      products: [
        {
          name: "Cotton T-shirt",
          sku: "DEMO-TSHIRT-01",
          price: 25,
          quantity: 2,
          hsn: "610910",
          description: "Cotton knitted T-shirt",
        },
      ],
    }));
    setNotice(
      "Sample order details filled. You can edit any field before saving.",
    );
  }
  const readOnly =
    !!saved.data && !["draft", "ready"].includes(saved.data.status);
  return (
    <div className="wow-international wow-order-page">
      <h1>Add Order</h1>
      <ShippingTabs international />
      <div className="seller-subtabs">
        <button className="active">Single Order (E-Commerce)</button>
        <Link className="seller-button" to="/orders/bulk-upload">
          Bulk Upload
        </Link>
      </div>
      {carriers.isLoading || saved.isLoading || (!id && defaults.isLoading) ? (
        <p role="status">Loading order…</p>
      ) : carriers.error || saved.error || (!id && defaults.error) ? (
        <Notice error>
          {errorMessage(carriers.error || saved.error || defaults.error)}
        </Notice>
      ) : !selected ? (
        <>
          <div className="wow-order-intro">
            <div>
              <p className="wow-eyebrow">INTERNATIONAL SHIPPING</p>
              <h2>
                Choose your courier.
                <br />
                Start your global journey.
              </h2>
              <p>
                Select one of your assigned international partners to create an
                order.
              </p>
            </div>
            <div className="wow-mini-globe" aria-hidden="true">
              <span>✈</span>
            </div>
          </div>
          <div className="wow-carrier-grid">
            {carriers.data?.map((c: any) => (
              <button
                type="button"
                className="wow-carrier-button"
                key={c.id}
                onClick={() => {
                  update("carrier", c.id);
                  setSelected(true);
                }}
              >
                <CarrierLogo carrier={c.id} />
                <span>Continue with {c.name}</span>
              </button>
            ))}
          </div>
          {!carriers.data?.length && (
            <Notice>
              No couriers have been assigned to this account.{" "}
              <Link to="/support">Contact support</Link>
            </Notice>
          )}
        </>
      ) : (
        <>
          <div className="wow-row">
            <p className="wow-description">
              Try the complete flow using sample details.
            </p>
            {!readOnly && (
              <button
                type="button"
                className="wow-secondary"
                onClick={fillSampleOrder}
              >
                Fill Sample Order
              </button>
            )}
          </div>
          <div className="wow-order-subnav">
            <strong>Single Order (E-Commerce)</strong>
            <div>
              <CarrierLogo carrier={form.carrier} />
              {!id && (
                <button
                  className="wow-text-button"
                  type="button"
                  onClick={() => setSelected(false)}
                >
                  Change courier
                </button>
              )}
              {id && <span className="wow-status">{saved.data?.status}</span>}
            </div>
          </div>
          {saved.data?.booking && (
            <div className="wow-notice">
              <strong>DEMO SHIPMENT BOOKED</strong>
              <p>
                AWB: {saved.data.awb} · Charge: ₹0. No physical shipment exists.
              </p>
              <div className="wow-demo-documents">
                <button type="button" onClick={() => downloadDocument("label")}>
                  Download Sample Label
                </button>
                <button
                  type="button"
                  onClick={() => downloadDocument("invoice")}
                >
                  Commercial Invoice
                </button>
                <button
                  type="button"
                  onClick={() => downloadDocument("packing-list")}
                >
                  Packing List
                </button>
                <Link
                  to={`/tools/international-tracking?awb=${saved.data.awb}`}
                >
                  Track Demo Shipment
                </Link>
              </div>
            </div>
          )}
          {downloadError && <Notice error>{downloadError}</Notice>}
          {id && (
            <p className="wow-description">
              Reference: {saved.data?.reference}
            </p>
          )}
          <Notice>
            International orders are prepaid. Preview{" "}
            <Link to="/settings/international/kyc">International KYC</Link> to
            complete the compliance requirements for your shipment.
          </Notice>
          {pickupError && <Notice error>{errorMessage(pickupError)}</Notice>}
          <form onSubmit={(e) => e.preventDefault()} className="wow-form-stack">
            <fieldset disabled={readOnly} className="wow-order-fieldset">
              <Section title="Pickup Address">
                <Field label="Select pickup location">
                  <select
                    value={form.pickupAddressId}
                    onChange={(e) => update("pickupAddressId", e.target.value)}
                    disabled={pickupLoading}
                  >
                    <option value="">Select pickup address</option>
                    {addresses
                      ?.filter((a) => a.isActive)
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.nickname || a.contactName} | {a.addressLine1},{" "}
                          {a.city} {a.pincode}
                        </option>
                      ))}
                  </select>
                </Field>
                <Link
                  className="wow-text-button"
                  to="/settings/pickup-addresses"
                >
                  Manage pickup addresses
                </Link>
              </Section>
              <Section
                title="Delivery Details"
                description="Enter the delivery details of your buyer for this order."
              >
                <div className="wow-field-grid wow-three-columns">
                  <Field label="Country">
                    <select
                      value={form.country}
                      onChange={(e) => update("country", e.target.value)}
                    >
                      {countries.map((c) => (
                        <option value={c.code} key={c.code}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {input("postalCode", "Pincode / ZIP Code")}
                  {input("state", "State")}
                  {input("city", "City")}
                  <Field label="Currency">
                    <select
                      value={form.preferences.currency}
                      onChange={(e) => preference("currency", e.target.value)}
                    >
                      {currencies.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </Field>
                  {input("address1", "Address Line 1", {
                    placeholder:
                      "House / Floor No., Building, Street, Locality",
                  })}
                  {input("address2", "Address Line 2", { optional: true })}
                  {input("phone", "Mobile Number", {
                    type: "tel",
                    hint: "Include the destination country calling code, for example +1 for the United States.",
                  })}
                  {input("name", "Full Name")}
                  {input("email", "Email Id", { type: "email" })}
                </div>
                <details className="wow-details">
                  <summary>
                    Add buyer company and invoice details (Optional)
                  </summary>
                  <div className="wow-field-grid">
                    {input("company", "Buyer’s Company Name", {
                      optional: true,
                    })}
                    {input("invoiceNumber", "Invoice Number", {
                      optional: true,
                    })}
                  </div>
                </details>
                <label className="wow-check">
                  <input
                    type="checkbox"
                    checked={form.billingSame}
                    onChange={(e) => update("billingSame", e.target.checked)}
                  />
                  Billing address is same as the shipping address
                </label>
                {!form.billingSame &&
                  input("billingAddress", "Billing Address")}
              </Section>
              <Section
                title="Order Details"
                description="Enter the details of the order you want to ship."
              >
                <fieldset className="wow-radio-field">
                  <legend>
                    Shipment Purpose{" "}
                    <Guide>
                      Gift and Sample use CSB4. Commercial exports use CSB5 and
                      require the applicable IEC, AD code and customs documents.
                    </Guide>
                  </legend>
                  {["Gift", "Sample", "Commercial"].map((p) => (
                    <label key={p}>
                      <input
                        type="radio"
                        name="purpose"
                        checked={form.preferences.purpose === p}
                        onChange={() => preference("purpose", p)}
                      />
                      {p} ({p === "Commercial" ? "CSB5" : "CSB4"})
                    </label>
                  ))}
                </fieldset>
                <div className="wow-field-grid">
                  {input("orderId", "Your Order ID", {
                    optional: true,
                    hint: "A unique WOWI reference is generated when you save the order.",
                  })}
                  {input("orderDate", "Order Date", { type: "date" })}
                </div>
                <details className="wow-details" open>
                  <summary>Add International Order Clauses</summary>
                  <div className="wow-field-grid">
                    <Field label="IGST Payment Status">
                      <select
                        value={form.preferences.igst}
                        onChange={(e) => preference("igst", e.target.value)}
                      >
                        <option value="A">A - Not Applicable</option>
                        <option value="B">B - LUT or Export under Bond</option>
                        <option value="C">
                          C - Export Against Payment of IGST
                        </option>
                      </select>
                    </Field>
                    <Field label="Inco Terms">
                      <select
                        value={form.preferences.incoterm}
                        onChange={(e) => preference("incoterm", e.target.value)}
                      >
                        <option>FOB</option>
                        <option>CIF</option>
                      </select>
                    </Field>
                    {input("taxId", "Tax ID", { optional: true })}
                    {["commodity3c", "meis"].map((key) => (
                      <fieldset className="wow-radio-field" key={key}>
                        <legend>
                          {key === "meis"
                            ? "Is MEIS applicable?"
                            : "Is Commodity under 3C applicable?"}
                        </legend>
                        {[true, false].map((v) => (
                          <label key={String(v)}>
                            <input
                              type="radio"
                              name={key}
                              checked={form.preferences[key] === v}
                              onChange={() => preference(key, v)}
                            />
                            {v ? "Yes" : "No"}
                          </label>
                        ))}
                      </fieldset>
                    ))}
                  </div>
                </details>
              </Section>
              <Section
                title="Product Details"
                description="Enter product details and customs classifications for this package."
              >
                {products.map((p, i) => (
                  <div key={i} className="wow-product">
                    <div className="wow-row">
                      <h3>Product {i + 1}</h3>
                      {products.length > 1 && (
                        <button
                          type="button"
                          aria-label={`Remove product ${i + 1}`}
                          onClick={() =>
                            update(
                              "products",
                              products.filter((_, index) => index !== i),
                            )
                          }
                        >
                          <Trash2 size={18} />
                        </button>
                      )}
                    </div>
                    <div className="wow-field-grid wow-three-columns">
                      {[
                        ["name", "Product Name"],
                        ["sku", "SKU"],
                        ["price", "Unit Price"],
                        ["quantity", "Quantity"],
                        ["hsn", "HSN Code"],
                        ["description", "HSN Description"],
                      ].map(([key, label]) => (
                        <Field
                          key={key}
                          label={label}
                          optional={key === "sku"}
                          hint={
                            key === "hsn"
                              ? "Enter the correct 6–8 digit Harmonised System code. Customs use it to classify the exported goods."
                              : undefined
                          }
                        >
                          <input
                            value={p[key]}
                            type={
                              ["price", "quantity"].includes(key)
                                ? "number"
                                : "text"
                            }
                            min={key === "quantity" ? 1 : 0.01}
                            step={key === "quantity" ? 1 : "any"}
                            maxLength={500}
                            onChange={(e) =>
                              update(
                                "products",
                                products.map((row, index) =>
                                  index === i
                                    ? { ...row, [key]: e.target.value }
                                    : row,
                                ),
                              )
                            }
                            placeholder={`Enter ${label}`}
                          />
                        </Field>
                      ))}
                    </div>
                  </div>
                ))}
                <button
                  className="wow-secondary"
                  type="button"
                  onClick={() =>
                    update("products", [...products, blankProduct()])
                  }
                  disabled={products.length >= 100}
                >
                  <Plus size={16} />
                  Add Another Product
                </button>
                <h3>Payment Details</h3>
                <p>Prepaid</p>
                <p className="wow-description">
                  Payment method for international orders is prepaid.
                </p>
                <details className="wow-details">
                  <summary>
                    Add Shipping Charges, Gift Wrap, Transaction Fee and
                    Discounts (Optional)
                  </summary>
                  <div className="wow-field-grid">
                    {input("shippingCharges", "Shipping Charges", {
                      type: "number",
                      optional: true,
                    })}
                    {input("giftWrap", "Gift Wrap", {
                      type: "number",
                      optional: true,
                    })}
                    {input("transactionFee", "Transaction Fee", {
                      type: "number",
                      optional: true,
                    })}
                    {input("discount", "Discount", {
                      type: "number",
                      optional: true,
                    })}
                  </div>
                </details>
                <div className="wow-totals">
                  <span>
                    Sub-total for Product{" "}
                    <b>
                      {form.preferences.currency} {subtotal.toFixed(2)}
                    </b>
                  </span>
                  <span>
                    Other Charges{" "}
                    <b>
                      {form.preferences.currency} {other.toFixed(2)}
                    </b>
                  </span>
                  <span>
                    Total Order Value{" "}
                    <b>
                      {form.preferences.currency}{" "}
                      {Math.max(0, subtotal + other).toFixed(2)}
                    </b>
                  </span>
                </div>
              </Section>
              <Section
                title="Package Details"
                description="Provide the final dimensions and weight of all items packed together."
              >
                <Notice>
                  Tip: Add correct values to avoid weight discrepancies.
                </Notice>
                <div className="wow-field-grid">
                  {input("weight", "Dead Weight (Kg)", {
                    type: "number",
                    hint: "Physical weight of the final package. Minimum chargeable weight is 0.05 kg.",
                  })}
                  <div />
                  <Field label="Length (cm)">
                    <input
                      type="number"
                      min="0.51"
                      step="any"
                      value={form.length}
                      onChange={(e) => update("length", e.target.value)}
                    />
                  </Field>
                  <Field label="Breadth (cm)">
                    <input
                      type="number"
                      min="0.51"
                      step="any"
                      value={form.breadth}
                      onChange={(e) => update("breadth", e.target.value)}
                    />
                  </Field>
                  {input("height", "Height (cm)", { type: "number" })}
                  <Field
                    label="Volumetric Weight (Kg)"
                    hint={`Length × Breadth × Height ÷ ${divisor}. The higher of dead and volumetric weight applies.`}
                  >
                    <input disabled value={volumetric.toFixed(3)} />
                  </Field>
                </div>
                <Notice>
                  Applicable Weight:{" "}
                  <strong>
                    {Math.max(Number(form.weight) || 0, volumetric).toFixed(3)}{" "}
                    kg
                  </strong>
                </Notice>
                <details className="wow-details">
                  <summary>See Packaging Guidelines</summary>
                  <p>
                    Use a sturdy box, cushion every item, seal all openings and
                    measure the complete sealed package. Record the longest
                    outside dimensions in centimetres and the packed weight in
                    kilograms.
                  </p>
                </details>
              </Section>
            </fieldset>
            {(save.error || ship.error) && (
              <Notice error>{errorMessage(save.error || ship.error)}</Notice>
            )}
            {notice && <Notice>{notice}</Notice>}
            {form.carrier === "m5c" && <M5cBooking form={form} setForm={setForm} id={id} booked={!!saved.data?.awb} pending={saved.data?.status === "booking_pending"} />}
            <div className="wow-sticky-actions">
              <Link className="wow-secondary" to="/international/orders">
                Back to Orders
              </Link>
              {!readOnly && (
                <>
                  <button
                    type="button"
                    className="wow-secondary"
                    disabled={save.isPending}
                    onClick={() => save.mutate(false)}
                  >
                    {save.isPending ? "Saving…" : "Save as Draft"}
                  </button>
                  <button
                    type="button"
                    className="wow-primary"
                    disabled={save.isPending}
                    onClick={() => save.mutate(true)}
                  >
                    Add Order
                  </button>
                  <button
                    className="wow-secondary"
                    type="button"
                    disabled={form.carrier === "m5c" || save.isPending || ship.isPending}
                    onClick={reviewShipment}
                  >
                    Review & Book Demo
                  </button>
                </>
              )}
            </div>
          </form>
          {reviewId && (
            <div
              className="wow-demo-modal-backdrop"
              onClick={() => setReviewId(null)}
            >
              <section
                ref={reviewDialog}
                tabIndex={-1}
                role="dialog"
                aria-modal="true"
                aria-labelledby="demo-review-title"
                className="wow-demo-modal"
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setReviewId(null);
                  if (e.key === "Tab") {
                    const controls = Array.from(
                      e.currentTarget.querySelectorAll<HTMLElement>(
                        "button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex='0']",
                      ),
                    );
                    const first = controls[0],
                      last = controls[controls.length - 1];
                    if (
                      e.shiftKey &&
                      (document.activeElement === first ||
                        document.activeElement === e.currentTarget)
                    ) {
                      e.preventDefault();
                      last?.focus();
                    } else if (!e.shiftKey && document.activeElement === last) {
                      e.preventDefault();
                      first?.focus();
                    }
                  }
                }}
              >
                <div className="wow-row">
                  <h2 id="demo-review-title">Review Demo Shipment</h2>
                  <button
                    type="button"
                    onClick={() => setReviewId(null)}
                    aria-label="Close booking review"
                  >
                    ✕
                  </button>
                </div>
                <Notice>
                  This is a simulation. No courier is contacted and no payment
                  or wallet deduction will occur.
                </Notice>
                {quote.isPending ? (
                  <p role="status">Preparing demo estimate…</p>
                ) : quote.error ? (
                  <Notice error>{errorMessage(quote.error)}</Notice>
                ) : (
                  quote.data && (
                    <>
                      <div className="wow-row" style={{ marginTop: 24 }}>
                        <CarrierLogo carrier={form.carrier} />
                        <span>{quote.data.quote.service}</span>
                      </div>
                      <div className="wow-totals">
                        <span>
                          Demo Freight Estimate{" "}
                          <b>₹{quote.data.quote.price.toFixed(2)}</b>
                        </span>
                        <span>
                          Chargeable Weight{" "}
                          <b>
                            {quote.data.quote.chargeableWeight.toFixed(3)} kg
                          </b>
                        </span>
                        <span>
                          Estimated Transit{" "}
                          <b>{quote.data.quote.transitDays}</b>
                        </span>
                        <span>
                          Amount Charged Today <b>₹0.00</b>
                        </span>
                      </div>
                      <p className="wow-description">
                        After confirmation, download sample shipping documents
                        and advance the tracking timeline to preview future
                        courier updates.
                      </p>
                    </>
                  )
                )}
                {ship.error && (
                  <Notice error>{errorMessage(ship.error)}</Notice>
                )}
                <div className="wow-form-actions">
                  <button
                    type="button"
                    className="wow-secondary"
                    onClick={() => setReviewId(null)}
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    className="wow-primary"
                    disabled={!quote.data || quote.isPending || ship.isPending}
                    onClick={() => ship.mutate()}
                  >
                    {ship.isPending
                      ? "Creating Demo Shipment…"
                      : "Confirm Demo Booking"}
                  </button>
                </div>
              </section>
            </div>
          )}
        </>
      )}
    </div>
  );
}
