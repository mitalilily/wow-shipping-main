// Shared booking flow mirrored from seller panel; keep API contracts aligned.
import { CourierOptions } from "./CourierOptions";
import { InternationalShipmentDetail } from "./InternationalShipmentDetail";
import { ShipmozoStateField } from "./ShipmozoStateField";
import { BookingErrorSummary } from "./BookingErrorSummary";
import {
  internationalFormIssues,
  type BookingIssue,
} from "./bookingValidation";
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
  useSearchParams,
} from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { api } from "./api";
import { usePickupAddresses } from "./pickupQuery";
import {
  countries,
  currencies,
  errorMessage,
  Field,
  Notice,
  Section,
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
  carrier: "unassigned",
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
    incoterm: "DAP",
    commodity3c: false,
    meis: false,
  },
  dutyPayer: "recipient",
  billingSame: true,
  billingAddress: "",
  shippingCharges: "",
  giftWrap: "",
  transactionFee: "",
  discount: "",
});
export function InternationalOrderPage() {
  const defaultsApplied = useRef(false);
  const [search] = useSearchParams();
  const id = search.get("shipment") || undefined;
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [form, setForm] = useState<any>(initialOrder);
  const [chosen, setChosen] = useState(false);
  const [step, setStep] = useState(1);
  const [notice, setNotice] = useState("");
  const [issues, setIssues] = useState<BookingIssue[]>([]);
  const focusIssue = (issue: BookingIssue) => {
    const targetStep = /pickup location/i.test(issue.label) ? 3 : /product|hsn|quantity|unit price|weight|length|breadth|height|customs|shipment documents|invoice|declaration|export|filing|purpose|what are you sending/i.test(issue.label) ? 2 : 1;
    setStep(targetStep);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const target = [...document.querySelectorAll<HTMLElement>("[data-field-label]")].find(element => element.dataset.fieldLabel === issue.label) || document.getElementById(`section-${issue.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`);
      let parent = target?.parentElement;
      while (parent) { if (parent instanceof HTMLDetailsElement) parent.open = true; parent = parent.parentElement; }
      target?.scrollIntoView({ behavior: "smooth", block: "center" });
      target?.querySelector<HTMLElement>("input,select,textarea")?.focus({ preventScroll: true });
    }));
  };
  const reportError = (error: any) =>
    setIssues(
      String(errorMessage(error))
        .split(" • ")
        .map((message) => {
          const lower = message.toLowerCase();
          if (lower.startsWith("attach required shipment documents")) {
            const label = lower.includes("food certificate")
              ? "Upload Food certificate"
              : "Shipment documents & declaration";
            return { label, message };
          }
          if (/wallet balance|fresh quote|current form/.test(lower))
            return { label: "International courier booking", message };
          const label = /kyc|exporter/.test(lower)
            ? "International KYC"
            : /state/.test(lower)
              ? "State"
              : /product|hsn|manufacture|origin country|unit of measurement/.test(
                    lower,
                  )
                ? "Product Details"
                : /invoice|igst|export type|lut|bond/.test(lower)
                  ? "Customs invoice & delivery terms"
                  : /filing/.test(lower)
                    ? "Customs filing"
                    : /invoice terms/.test(lower)
                      ? "Invoice terms"
                      : /export type/.test(lower)
                        ? "Export type"
                        : /document.*value/.test(lower)
                          ? "Document declaration value"
                          : /delivery terms|ddu|ddp/.test(lower)
                            ? "Delivery terms"
                            : "Shipment documents & declaration";
          return { label, message };
        }),
    );
  useEffect(() => {
    setForm(initialOrder());
    setChosen(false);
    setStep(search.get("rates") === "1" ? 4 : 1);
    setNotice("");
    defaultsApplied.current = false;
    if (!id) {
      try {
        const raw = sessionStorage.getItem("wow-international-prefill");
        if (raw) {
          const p = JSON.parse(raw);
          setForm((f: any) => ({
            ...f,
            country: p.country || f.country,
            postalCode: p.postalCode || "",
            packages: p.packages || f.packages,
            shipmentType: p.shipmentType || f.shipmentType,
            carrier: "unassigned",
            preferences: {
              ...f.preferences,
              purpose: p.preferences?.purpose || "",
            },
          }));
          sessionStorage.removeItem("wow-international-prefill");
        }
      } catch {
        /* An expired local quote never prevents manual entry. */
      }
    }
  }, [id]);
  const saved = useQuery({
    queryKey: ["international-order", id],
    queryFn: async () => (await api.get(`/international/bookings/${id}`)).data,
    enabled: !!id,
  });
  useEffect(() => {
    if (saved.data && search.get("rates") === "1") setStep(4);
  }, [saved.data?.id, search]);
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
        preferences: { ...f.preferences, ...defaults.data.preferences, purpose: f.preferences.purpose || defaults.data.preferences?.purpose || "" },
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
      if (saved.data.awb || saved.data.status === "booking_pending")
        setChosen(true);
      setForm({
        ...initialOrder(),
        ...saved.data.data,
        dutyPayer: saved.data.data.dutyPayer || "recipient",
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
    }
  }, [saved.data]);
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
        if (found.length) {
          setIssues(found);
          throw new Error("Complete the highlighted shipment details.");
        }
      }
      setIssues([]);
      return (
        await api[id ? "put" : "post"](
          id ? `/international/bookings/${id}` : "/international/bookings",
          { data: form, submit: false },
        )
      ).data;
    },
    onError: (error) => {
      if (
        (error as Error).message !==
        "Complete the highlighted shipment details."
      )
        reportError(error);
    },
    onSuccess: (order, submit) => {
      qc.setQueryData(["international-order", order.id], order);
      qc.invalidateQueries({ queryKey: ["international-orders"] });
      qc.invalidateQueries({ queryKey: ["international-order", order.id] });
      setNotice(
        order.status === "ready"
          ? "Order saved and ready for booking. It has not been booked or charged."
          : "Draft saved.",
      );
      if (!id || submit)
        navigate(
          `/orders/create?type=international&shipment=${encodeURIComponent(order.id)}${submit ? "&rates=1" : ""}`,
          { replace: true },
        );
      if (submit) setStep(4);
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
    if (!form.preferences?.purpose) return;
    setForm((f: any) => ({
      ...f,
      invoiceNumber: f.invoiceNumber || f.orderId,
      invoiceDate: f.invoiceDate || f.orderDate,
      invoiceType:
        f.preferences.purpose === "Commercial" ? "commercial" : "proforma",
    }));
  }, [form.carrier, form.preferences?.purpose, form.orderId, form.orderDate]);
  const input = (
    key: string,
    label: string,
    options?: {
      type?: string;
      hint?: string;
      optional?: boolean;
      required?: boolean;
      placeholder?: string;
    },
  ) => (
    <Field label={label} hint={options?.hint} optional={options?.optional} required={options?.required}>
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
  if (readOnly && saved.data?.awb && search.get("manage") !== "1")
    return <InternationalShipmentDetail order={saved.data} backTo="/orders/international" manageTo={`/orders/create?type=international&shipment=${id}&manage=1`} />;
  return (
    <div className="wow-international wow-order-page">
      <BookingErrorSummary issues={issues.map(issue => ({ ...issue, onFix: () => focusIssue(issue) }))} />
      {kyc.data && kyc.data.status !== "approved" && (
        <Notice>
          Complete account-level international KYC before booking. You can save
          drafts now.{" "}
          <Link to="/users-management">Review seller KYC</Link>
        </Notice>
      )}
      {saved.isLoading || (!id && defaults.isLoading) ? (
        <p role="status">Loading order…</p>
      ) : saved.error || (!id && defaults.error) ? (
        <Notice error>{errorMessage(saved.error || defaults.error)}</Notice>
      ) : (
        <>
          {id && (
            <div className="wow-row"><p className="wow-description">{saved.data?.reference}</p>
              <span className="wow-status">{saved.data?.status?.replaceAll("_", " ")}</span>
            </div>
          )}
          {pickupError && <Notice error>{errorMessage(pickupError)}</Notice>}
          <nav className="wow-booking-progress" aria-label="Booking sections">
            {[[1, "Order & delivery"], [2, "Contents & customs"], [3, "Pickup location"], [4, "Courier selection"]].map(([number, label]) => <button key={number} type="button" className={step === number ? "active" : ""} aria-current={step === number ? "step" : undefined} onClick={() => setStep(Number(number))}><b>{number}</b>{label}</button>)}
          </nav>
          <form
            noValidate
            onSubmit={(e) => e.preventDefault()}
            className="wow-form-stack"
            id="international-booking-form"
          >
            <fieldset disabled={readOnly} className="wow-order-fieldset">
              <div hidden={step !== 1}>
              <ShipmentClassification form={form} setForm={setForm} />
              </div>
              <div hidden={step !== 3}>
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
                <Link className="wow-text-button" to="/warehouses">
                  Manage pickup addresses
                </Link>
              </Section>
              </div>
              <div hidden={step !== 1}>
              <Section
                title="Delivery Details"
                description="Enter the delivery details of your buyer for this order."
              >
                <div className="wow-field-grid wow-three-columns">
                  <Field label="Country">
                    <select
                      value={form.country}
                      onChange={(e) =>
                        setForm((f: any) => ({
                          ...f,
                          country: e.target.value,
                          state: "",
                          shipmozo: { ...f.shipmozo, stateId: "" },
                        }))
                      }
                    >
                      {countries.map((c) => (
                        <option value={c.code} key={c.code}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {input("postalCode", "Pincode / ZIP Code")}
                  {chosen && form.carrier === "shipmozo" ? (
                    <ShipmozoStateField form={form} setForm={setForm} />
                  ) : (
                    input("state", "State")
                  )}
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
                  {input("address2", "Address Line 2", {
                    optional: form.carrier !== "skynet",
                  })}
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
                      optional: form.recipientType !== "business",
                      required: form.recipientType === "business",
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
              </div>
              <div hidden={step !== 2}>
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
                        ]
                          .filter(([key]) => key !== "description")
                          .map(([key, label]) => (
                            <Field
                              key={key}
                              label={label}
                              optional={key === "sku"}
                              hint={
                                key === "hsn"
                                  ? ["shipmozo", "unassigned"].includes(
                                      form.carrier,
                                    )
                                    ? "Enter the 6, 8 or 10-digit commodity code required for the destination and courier."
                                    : "Enter the correct 8-digit Indian export HSN code."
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
                      <ProductCustomsFields
                        form={form}
                        setForm={setForm}
                        index={i}
                      />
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
              </div>
            </fieldset>
            {notice && <Notice>{notice}</Notice>}
            {step === 4 && !readOnly && search.get("rates") !== "1" && <Section title="Choose a courier"><p className="wow-description">Shipment details are ready. Select Book with Courier below to check available services and prices.</p></Section>}
            {step === 4 && !readOnly && search.get("rates") === "1" && (
              <CourierOptions
                form={form}
                setForm={setForm}
                id={id}
                autoQuote
                onError={reportError}
                onChoose={() => setChosen(true)}
              />
            )}
            {step === 4 && chosen && form.carrier === "shipmozo" && !form.shipmozo?.stateId && <Section title="Confirm delivery state"><ShipmozoStateField form={form} setForm={setForm} /></Section>}
            {step === 4 && (chosen || readOnly) && form.carrier === "m5c" && (
              <M5cBooking
                form={form}
                setForm={setForm}
                id={id}
                booked={!!saved.data?.awb}
                pending={saved.data?.status === "booking_pending"}
                onError={reportError}
                autoQuote={
                  chosen &&
                  !!saved.data &&
                  !!form.pickupAddressId &&
                  (form.carrier !== "shipmozo" || !!form.shipmozo?.stateId)
                }
              />
            )}
            {step === 4 && (chosen || readOnly) && form.carrier === "skynet" && (
              <SkynetBooking
                form={form}
                setForm={setForm}
                id={id}
                booked={!!saved.data?.awb}
                pending={saved.data?.status === "booking_pending"}
                onError={reportError}
                autoQuote={
                  chosen &&
                  !!saved.data &&
                  !!form.pickupAddressId &&
                  (form.carrier !== "shipmozo" || !!form.shipmozo?.stateId)
                }
              />
            )}
            {step === 4 && (chosen || readOnly) && form.carrier === "shipmozo" && (
              <ShipmozoBooking
                form={form}
                setForm={setForm}
                id={id}
                booked={!!saved.data?.awb}
                pending={saved.data?.status === "booking_pending"}
                onError={reportError}
                autoQuote={
                  chosen &&
                  !!saved.data &&
                  !!form.pickupAddressId &&
                  (form.carrier !== "shipmozo" || !!form.shipmozo?.stateId)
                }
              />
            )}
            <div className="wow-sticky-actions">
              {step > 1 && <button type="button" className="wow-secondary" onClick={() => setStep(step - 1)}>Back</button>}
              {step < 4 && <button type="button" className="wow-primary" onClick={() => setStep(step + 1)}>Continue</button>}
              {step === 4 && !readOnly && !chosen && search.get("rates") !== "1" && (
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
                    Book with Courier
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
