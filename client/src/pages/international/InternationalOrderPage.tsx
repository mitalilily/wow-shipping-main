import { ShipmozoStateField } from "./ShipmozoStateField";
import { BookingErrorSummary } from "@/components/common/BookingErrorSummary";
import { internationalFormIssues, type BookingIssue } from "./bookingValidation";
import { PostcodeSuggestions } from "./PostcodeSuggestions";
import { ShipmozoBooking } from "./ShipmozoBooking";
import {
  ShipmentClassification,
  ProductCustomsFields,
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
  orderId: `WOW-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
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
  const defaultsApplied = useRef(false);
  const { id } = useParams();
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [form, setForm] = useState<any>(initialOrder);
  const [selected, setSelected] = useState(false);
  const [notice, setNotice] = useState("");
  const [issues, setIssues] = useState<BookingIssue[]>([]);
  const reportError = (error: any) => setIssues(String(errorMessage(error)).split(" • ").map(message => {
    const lower = message.toLowerCase();
    const label = /kyc|exporter/.test(lower) ? "International KYC" : /state/.test(lower) ? "State" : /filing/.test(lower) ? "Customs filing" : /invoice terms/.test(lower) ? "Invoice terms" : /export type/.test(lower) ? "Export type" : /document.*value/.test(lower) ? "Document declaration value" : /delivery terms|ddu|ddp/.test(lower) ? "Delivery terms" : "Shipment documents & declaration";
    return { label, message };
  }));
  useEffect(() => {
    setForm(initialOrder());
    setSelected(false);
    setNotice("");
    defaultsApplied.current = false;
    if (!id) {
      try {
        const raw = sessionStorage.getItem("wow-international-prefill");
        if (raw) {
          const p = JSON.parse(raw);
          setForm((f: any) => ({ ...f, country: p.country || f.country, postalCode: p.postalCode || "", packages: p.packages || f.packages, carrier: p.carrier || "", preferences: { ...f.preferences, purpose: p.preferences?.purpose || "" } }));
          sessionStorage.removeItem("wow-international-prefill");
        }
      } catch { /* An expired local quote never prevents manual entry. */ }
    }
  }, [id]);
  const carriers = useQuery({
    queryKey: ["international-booking-services"],
    queryFn: async () =>
      (await api.get("/international/carriers")).data.carriers.flatMap(
        (c: any) =>
          (c.services || []).map((service: any) => ({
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
  const kyc = useQuery({
    queryKey: ["international-settings", "kyc"],
    queryFn: async () => (await api.get("/international/settings/kyc")).data,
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
        carrier: f.carrier || (carriers.data.find((c: any) => c.id === "shipmozo") || carriers.data[0]).id,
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
    mutationFn: async (submit: boolean) => {
      if (submit) {
        const found = internationalFormIssues(form);
        if (found.length) { setIssues(found); throw new Error("Complete the highlighted shipment details."); }
      }
      setIssues([]);
      return (
        await api[id ? "put" : "post"](
          id ? `/international/orders/${id}` : "/international/orders",
          { data: form, submit: submit && form.carrier !== "skynet" },
        )
      ).data;
    },
    onError: (error) => { if ((error as Error).message !== "Complete the highlighted shipment details.") reportError(error); },
    onSuccess: (order, submit) => {
      qc.setQueryData(["international-order", order.id], order);
      qc.invalidateQueries({ queryKey: ["international-orders"] });
      qc.invalidateQueries({ queryKey: ["international-order", order.id] });
      setNotice(
        order.status === "ready"
          ? "Order saved and ready for booking. It has not been booked or charged."
          : "Draft saved.",
      );
      if (!id || submit) navigate(`/international/orders/${order.id}${submit ? "?rates=1" : ""}`, { replace: true });
      if (submit) document.getElementById("section-international-courier-booking")?.scrollIntoView({ behavior: "smooth" });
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
  useEffect(() => {
    if (form.carrier !== "shipmozo" || !form.preferences?.purpose) return;
    setForm((f: any) => ({ ...f,
      invoiceNumber: f.invoiceNumber || f.orderId,
      invoiceDate: f.invoiceDate || f.orderDate,
      invoiceType: f.preferences.purpose === "Commercial" ? "commercial" : "proforma",
    }));
  }, [form.carrier, form.preferences?.purpose, form.orderId, form.orderDate]);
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
  const readOnly =
    !!saved.data && !["draft", "ready"].includes(saved.data.status);
  return (
    <div className="wow-international wow-order-page">
      <h1>Add Order</h1>
      <ShippingTabs international />
      <BookingErrorSummary issues={issues} />
      {kyc.data && kyc.data.status !== "approved" && <Notice>
        Complete account-level international KYC before booking. You can save drafts now. <Link to="/settings/international/kyc">Complete international KYC</Link>
      </Notice>}
      <div className="seller-subtabs">
        <button className="active">Single shipment</button>
        <Link className="seller-button" to="/international/orders/bulk-upload">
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
                    setForm((f: any) => ({ ...f, carrier: c.id, serviceCode: "", skynet: {}, shipmozo: {} }));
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
              Enter recipient, contents and packages. Your saved exporter details are reused.
            </p>
          </div>
          <div className="wow-order-subnav">
            <strong>Single shipment</strong>
            <div>
              <CarrierLogo
                carrier={form.carrier}
                name={saved.data?.courierName || carriers.data?.find((c: any) => c.id === form.carrier)?.name}
                logo={saved.data?.courierLogo || carriers.data?.find((c: any) => c.id === form.carrier)?.logo}
              />
              {!readOnly && (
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
          {id && (
            <p className="wow-description">
              Reference: {saved.data?.reference}
            </p>
          )}
          {pickupError && <Notice error>{errorMessage(pickupError)}</Notice>}
          <nav className="wow-booking-progress" aria-label="Booking sections">
            <a href="#section-delivery-details"><b>1</b>Recipient & pickup</a>
            <a href="#section-product-details"><b>2</b>Contents & customs</a>
            <a href="#section-international-courier-booking"><b>3</b>Rates & booking</a>
          </nav>
          <form noValidate onSubmit={(e) => e.preventDefault()} className="wow-form-stack" id="international-booking-form">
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
                      onChange={(e) => setForm((f: any) => ({ ...f, country: e.target.value, state: "", shipmozo: { ...f.shipmozo, stateId: "" } }))}
                    >
                      {countries.map((c) => (
                        <option value={c.code} key={c.code}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {input("postalCode", "Pincode / ZIP Code")}
                  {form.carrier === "shipmozo" ? <ShipmozoStateField form={form} setForm={setForm} /> : input("state", "State")}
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
                  {input("address2", "Address Line 2", { optional: form.carrier !== "skynet" })}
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
                        ].filter(([key]) => form.carrier !== "shipmozo" || key !== "description").map(([key, label]) => (
                          <Field
                            key={key}
                            label={label}
                            optional={key === "sku"}
                            hint={
                              key === "hsn"
                                ? form.carrier === "shipmozo" ? "Enter the 6, 8 or 10-digit commodity code required for the destination and courier." : "Enter the correct 8-digit Indian export HSN code."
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
                      <ProductCustomsFields form={form} setForm={setForm} index={i} />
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
            {notice && <Notice>{notice}</Notice>}
            {form.carrier === "m5c" && (
              <M5cBooking
                form={form}
                setForm={setForm}
                id={id}
                booked={!!saved.data?.awb}
                pending={saved.data?.status === "booking_pending"}
                onError={reportError}
                autoQuote={search.get("rates") === "1" && !!saved.data && !!form.pickupAddressId && form.pickupAddressId === saved.data.data?.pickupAddressId}
              />
            )}
            {form.carrier === "skynet" && (
              <SkynetBooking
                form={form}
                setForm={setForm}
                id={id}
                booked={!!saved.data?.awb}
                pending={saved.data?.status === "booking_pending"}
                onError={reportError}
                autoQuote={search.get("rates") === "1" && !!saved.data && !!form.pickupAddressId && form.pickupAddressId === saved.data.data?.pickupAddressId}
              />
            )}
            {form.carrier === "shipmozo" && (
              <ShipmozoBooking
                form={form}
                setForm={setForm}
                id={id}
                booked={!!saved.data?.awb}
                pending={saved.data?.status === "booking_pending"}
                onError={reportError}
                autoQuote={search.get("rates") === "1" && !!saved.data && !!form.pickupAddressId && form.pickupAddressId === saved.data.data?.pickupAddressId}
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
                    Save & Continue to Rates
                  </button>
                </>
              )}
            </div>
          </form>
        </>
      )}
    </div>
  );
}
