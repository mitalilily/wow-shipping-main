import { PostcodeSuggestions } from "./PostcodeSuggestions";
import { useAuth } from "@/contexts/AuthContext";
import { ShipmozoBooking } from "./ShipmozoBooking";
import {
  ShipmentClassification,
  ShipmentCompliance,
} from "./ShipmentCompliance";
import { M5cBooking } from "./M5cBooking";
import { SkynetBooking } from "./SkynetBooking";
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
  complianceVersion: 2,
  shipmentType: "goods",
  customsRoute: "",
  packages: [{ weight: "", length: "", breadth: "", height: "" }],
  documentIds: [],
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
    purpose: "",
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
  const { user } = useAuth();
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
      (await api.get("/international/carriers")).data.carriers.flatMap(
        (c: any) =>
          c.mode === "demo"
            ? [c]
            : (c.services || []).map((service: any) => ({
                ...c,
                name: service.name,
                logo: service.logo,
                entryId: service.id,
              })),
      ),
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
      setForm({
        ...initialOrder(),
        ...saved.data.data,
        complianceVersion: 2,
        packages: saved.data.data.packages || [
          {
            weight: saved.data.data.weight || "",
            length: saved.data.data.length || "",
            breadth: saved.data.data.breadth || "",
            height: saved.data.data.height || "",
          },
        ],
      });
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
      shipmentType: "goods",
      customsRoute: "CSB-IV",
      invoiceNumber: "DEMO-PROFORMA",
      invoiceDate: new Date().toISOString().slice(0, 10),
      invoiceType: "proforma",
      dutyPayer: "recipient",
      nonSaleDeclaration: true,
      customsDeclaration: true,
      exporterConfirmed: true,
      packages: [{ weight: 0.5, length: 20, breadth: 15, height: 10 }],
      preferences: {
        ...f.preferences,
        purpose: "Sample",
        currency: "INR",
        igst: "A",
        incoterm: "DAP",
      },
      weight: 0.5,
      length: 20,
      breadth: 15,
      height: 10,
      products: [
        {
          originCountry: "IN",
          unit: "PCS",
          box: 1,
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
            {carriers.data
              ?.filter((c: any) => c.pricingConfigured !== false)
              .map((c: any) => (
                <button
                  type="button"
                  className="wow-carrier-button"
                  key={c.entryId || c.id}
                  onClick={() => {
                    update("carrier", c.id);
                    setSelected(true);
                  }}
                >
                  <CarrierLogo carrier={c.id} name={c.name} logo={c.logo} />
                  <span>Continue with {c.name}</span>
                </button>
              ))}
          </div>
          {!carriers.data?.filter((c: any) => c.pricingConfigured !== false)
            .length && (
            <Notice>
              No priced couriers are available on your assigned plan.{" "}
              <Link to="/support">Contact support</Link>
            </Notice>
          )}
        </>
      ) : (
        <>
          <div className="wow-row">
            <p className="wow-description">
              Review exporter identity, contents and clearance documents before
              booking.
            </p>
            {!readOnly && user?.isDemo && (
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
              <CarrierLogo
                carrier={form.carrier}
                name={saved.data?.courierName}
                logo={saved.data?.courierLogo}
              />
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
              <ShipmentClassification form={form} setForm={setForm} />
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
                <PostcodeSuggestions
                  form={form}
                  onSelect={(row) =>
                    setForm({
                      ...form,
                      postalCode: row.postcode,
                      city: row.locality,
                      state: row.region || form.state,
                    })
                  }
                />
                <details className="wow-details">
                  <summary>Buyer company details (where applicable)</summary>
                  <div className="wow-field-grid">
                    {input("company", "Buyer’s Company Name", {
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
                <div className="wow-field-grid">
                  {input("orderId", "Your Order ID", {
                    optional: true,
                    hint: "A unique WOWI reference is generated when you save the order.",
                  })}
                  {input("orderDate", "Order Date", { type: "date" })}
                </div>
              </Section>
              {form.shipmentType !== "documents" && (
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
                  {saved.data?.shippingPrice != null && (
                    <p>
                      Shipping price: INR {saved.data.shippingPrice.toFixed(2)}{" "}
                      - {saved.data.billingStatus}
                    </p>
                  )}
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
              )}
              <ShipmentCompliance
                form={form}
                setForm={setForm}
                readOnly={readOnly}
              />
            </fieldset>
            {(save.error || ship.error) && (
              <Notice error>{errorMessage(save.error || ship.error)}</Notice>
            )}
            {notice && <Notice>{notice}</Notice>}
            {form.carrier === "m5c" && (
              <M5cBooking
                form={form}
                setForm={setForm}
                id={id}
                booked={!!saved.data?.awb}
                pending={saved.data?.status === "booking_pending"}
                clearance={saved.data?.clearance}
              />
            )}
            {form.carrier === "skynet" && (
              <SkynetBooking
                form={form}
                setForm={setForm}
                id={id}
                booked={!!saved.data?.awb}
                pending={saved.data?.status === "booking_pending"}
                clearance={saved.data?.clearance}
              />
            )}
            {form.carrier === "shipmozo" && (
              <ShipmozoBooking
                form={form}
                setForm={setForm}
                id={id}
                booked={!!saved.data?.awb}
                pending={saved.data?.status === "booking_pending"}
                clearance={saved.data?.clearance}
              />
            )}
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
                    disabled={
                      ["m5c", "skynet", "shipmozo"].includes(form.carrier) ||
                      save.isPending ||
                      ship.isPending
                    }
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
                        <CarrierLogo
                          carrier={form.carrier}
                          name={saved.data?.courierName}
                          logo={saved.data?.courierLogo}
                        />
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
