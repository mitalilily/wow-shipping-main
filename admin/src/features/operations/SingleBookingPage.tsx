import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Radio,
  Select,
  message,
} from "antd";
import {
  UserRound,
  Warehouse,
  MapPin,
  Package,
  CreditCard,
  ArrowRight,
  Trash2,
  Plus,
  Search,
  Truck,
} from "lucide-react";
import { api, publicApi } from "@/lib/api";
import { useUsers } from "@/features/users/queries";
import { formatCurrency } from "@/lib/utils";
import CourierBrandLogo from "@/components/common/CourierBrandLogo";
type Row = Record<string, any>;
const required = [{ required: true, message: "This field is required" }];
const errorText = (e: any) =>
  e.response?.data?.error ||
  e.response?.data?.errors?.map((r: Row) => r.msg).join(", ") ||
  e.message ||
  "Unable to save order";
function Section({
  title,
  number,
  icon: Icon,
  children,
}: {
  title: string;
  number?: string;
  icon: typeof Package;
  children: ReactNode;
}) {
  return (
    <section className="portal-form-section">
      <h2>
        <Icon size={20} />
        <span>
          <small className="portal-form-step">
            {number ? `SECTION ${number}` : "ORDER FOR"}
          </small>
          {title}
        </span>
      </h2>
      {children}
    </section>
  );
}
export default function SingleBookingPage() {
  const [params, setParams] = useSearchParams(),
    navigate = useNavigate();
  const [bookingErrors, setBookingErrors] = useState<Array<{ message: string; path?: (string | number)[] }>>([]);
  useEffect(() => { if (bookingErrors.length) { const summary = document.getElementById("admin-booking-errors"); summary?.scrollIntoView({ behavior: "smooth", block: "start" }); summary?.focus({ preventScroll: true }); } }, [bookingErrors]);
  const [form] = Form.useForm();
  const values = Form.useWatch([], form) ?? {};
  const seller = Form.useWatch("userId", form);
  const deliveryPincode = Form.useWatch("pincode", form);
  const lastAutoAddress = useRef<Record<string, string>>({});
  const previousPin = useRef(deliveryPincode);
  const atPinChange = useRef<Record<string, any>>({});
  useEffect(() => {
    if (previousPin.current !== deliveryPincode) {
      previousPin.current = deliveryPincode;
      atPinChange.current = { city: form.getFieldValue("city"), state: form.getFieldValue("state") };
    }
  }, [deliveryPincode, form]);

  useEffect(() => {
    if (!/^\d{6}$/.test(String(deliveryPincode || ""))) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get(`/locations/pincode-lookup/${deliveryPincode}`);
        if (!active || form.getFieldValue("pincode") !== deliveryPincode) return;
        for (const field of ["city", "state"]) {
          const current = form.getFieldValue(field);
          if (data[field] && (!current || current === lastAutoAddress.current[field] || current === atPinChange.current[field])) {
            lastAutoAddress.current[field] = data[field];
            form.setFieldValue(field, data[field]);
          }
        }
      } catch { /* Address remains editable when lookup is unavailable. */ }
    }, 300);
    return () => { active = false; clearTimeout(timer); };
  }, [deliveryPincode, form]);

  const draftId = params.get("draft");
  const orderType = params.get("type") === "B2B" ? "B2B" : "B2C";
  const [pickupMode, setPickupMode] = useState("saved"),
    [deliveryMode, setDeliveryMode] = useState("saved");
  const [pickupSearch, setPickupSearch] = useState(""),
    [customerSearch, setCustomerSearch] = useState("");
  const [businessOpen, setBusinessOpen] = useState(params.get("type") === "B2B");
  const [busy, setBusy] = useState(false),
    [rates, setRates] = useState<Row[]>([]),
    [rateOpen, setRateOpen] = useState(false),
    [chosen, setChosen] = useState<string>();
  const users = useUsers({ limit: 500 });
  const draft = useQuery({
    queryKey: ["booking-draft", draftId],
    enabled: !!draftId,
    queryFn: async () => (await api.get(`/orders/${draftId}`)).data.order,
  });
  const locations = useQuery({
    queryKey: ["booking-pickups", seller],
    enabled: !!seller,
    queryFn: async () =>
      (await api.get(`/users/${seller}/pickup-addresses`)).data.addresses,
  });
  const options = useQuery({
    queryKey: ["booking-options", seller],
    enabled: !!seller,
    queryFn: async () =>
      (await api.get("/portal/booking-options", { params: { userId: seller } }))
        .data,
  });
  const recipients = useQuery({
    queryKey: ["booking-recipients", seller],
    enabled: !!seller,
    queryFn: async () =>
      (
        await api.get("/operations/recipients", {
          params: { userId: seller, status: "active", limit: 100 },
        })
      ).data.rows,
  });
  useEffect(() => {
    if (!draft.data) return;
    const o = draft.data;
    const a = o.deliveryAddress ?? {};
    form.setFieldsValue({
      userId: o.userId,
      bookingStaffId: o.metadata?.bookingStaffId,
      invoiceNumber: o.metadata?.invoiceNumber,
      pickupAddressId: o.pickupAddressId,
      orderId: o.orderId,
      buyerName: a.contactName,
      buyerPhone: a.phone,
      buyerEmail: a.email,
      address: a.addressLine1,
      address2: a.addressLine2,
      city: a.city,
      state: a.state,
      pincode: a.pincode,
      weightKg: Number(o.weight) / 1000,
      length: o.length,
      breadth: o.breadth,
      height: o.height,
      products: o.products,
      orderAmount: o.orderAmount,
      codAmount: o.codAmount,
      paymentType: o.paymentType,
      companyName: o.companyName,
      companyGst: o.companyGst,
      packages: o.packages,
      invoices: o.invoices,
    });
    setDeliveryMode("new");
    if (o.orderType === "B2B") setBusinessOpen(true);
    if (o.orderType !== orderType)
      setParams({ ...Object.fromEntries(params), type: o.orderType });
  }, [draft.data, form]);
  const pickup = (locations.data ?? []).find(
    (a: Row) => a.id === values.pickupAddressId,
  );
  const productTotal = (values.products ?? []).reduce(
    (n: number, p: Row) =>
      n + Number(p?.quantity ?? 0) * Number(p?.unitPrice ?? 0),
    0,
  );
  const weightKg =
    orderType === "B2B" || (values.packages ?? []).reduce((sum: number, box: Row) => sum + Number(box.quantity ?? 1), 0) > 1
      ? (values.packages ?? []).reduce(
          (n: number, p: Row) =>
            n + Number(p?.weight ?? 0) * Number(p?.quantity ?? 1),
          0,
        )
      : Number(values.weightKg ?? 0);
  const chargeable = Math.max(
    weightKg,
    (Number(values.length ?? 0) *
      Number(values.breadth ?? 0) *
      Number(values.height ?? 0)) /
      5000,
  );
  const selectedRate = rates.find((r) => r.courierId === chosen);
  const newPickupFields = [
    "nickname",
    "companyName",
    "contactName",
    "email",
    "phone",
    "addressLine1",
    "pincode",
    "city",
    "state",
    "country",
  ];
  function dirty(changed: Row) {
    setRates([]);
    setChosen(undefined);
    if (changed.products) {
      const all = form.getFieldsValue(true);
      const amount = (all.products ?? []).reduce(
        (n: number, p: Row) =>
          n + Number(p?.quantity ?? 0) * Number(p?.unitPrice ?? 0),
        0,
      );
      form.setFieldValue("orderAmount", amount);
      if (all.paymentType === "cod") form.setFieldValue("codAmount", amount);
    }
    if (changed.paymentType === "cod" && !form.getFieldValue("codAmount"))
      form.setFieldValue(
        "codAmount",
        form.getFieldValue("orderAmount") ?? productTotal,
      );
  }
  async function save(
    complete = false,
  ): Promise<{ id: string; warehouseId: string } | undefined> {
    await form.validateFields(complete ? undefined : ["userId"]);
    let data = form.getFieldsValue(true),
      warehouseId = data.pickupAddressId;
    if (pickupMode === "new") {
      await form.validateFields(newPickupFields.map((f) => ["pickup", f]));
      const r = await api.post("/operations/warehouses", {
        ...data.pickup,
        userId: data.userId,
        isActive: true,
      });
      warehouseId = r.data.row.id;
      form.setFieldValue("pickupAddressId", warehouseId);
      setPickupMode("saved");
      await locations.refetch();
    }
    if (complete && !warehouseId)
      throw new Error("Select a pickup warehouse before checking rates");
    if (!data.orderId) {
      data.orderId = `WOW-${Date.now()}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
      form.setFieldValue("orderId", data.orderId);
    }
    const boxCount = (data.packages ?? []).reduce((sum: number, box: Row) => sum + Number(box.quantity ?? 1), 0);
    const useBoxes = orderType === "B2B" || boxCount > 1;
    const invoiceRows = (data.invoices ?? []).filter((invoice: Row) =>
      invoice.invoiceNumber || invoice.invoiceDate || invoice.invoiceValue || invoice.ebn || invoice.fileUrl,
    );
    const { packages: _unusedPackages, invoices: _unusedInvoices, ...baseData } = data;
    const payload = {
      ...baseData,
      orderType,
      pickupAddressId: warehouseId,
      ...(useBoxes ? { packages: data.packages } : {}),
      ...(invoiceRows.length ? { invoices: invoiceRows } : {}),
      weight: Math.round(weightKg * 1000),
      length: useBoxes ? Math.max(...data.packages.map((box: Row) => Number(box.length) || 0)) : data.length,
      breadth: useBoxes ? Math.max(...data.packages.map((box: Row) => Number(box.breadth) || 0)) : data.breadth,
      height: useBoxes ? Math.max(...data.packages.map((box: Row) => Number(box.height) || 0)) : data.height,
      orderAmount: data.orderAmount ?? productTotal,
      products: data.products ?? [],
      ...(data.paymentType === "prepaid" ? { codAmount: 0 } : {}),
    };
    if (draftId) {
      await api.put(`/orders/drafts/${draftId}`, payload);
      return { id: draftId, warehouseId };
    }
    const r = await api.post("/orders/drafts", {
      userId: data.userId,
      orders: [payload],
    });
    const saved = r.data.results?.find((item: Row) => item.success);
    if (!saved)
      throw new Error(
        r.data.results?.[0]?.error || "Unable to save this draft",
      );
    setParams({ ...Object.fromEntries(params), draft: saved.id });
    return { id: saved.id, warehouseId };
  }
  async function action(checkRates = false) {
    setBusy(true);
    try {
      const saved = await save(checkRates);
      if (!saved) return;
      if (!checkRates) {
        message.success("Order saved");
        return;
      }
      const { data } = await api.post("/orders/draft-rates", {
        userId: form.getFieldValue("userId"),
        pickupAddressId: saved.warehouseId,
        orderIds: [saved.id],
      });
      const quote = data.results?.[0];
      if (!quote?.couriers?.length)
        throw new Error(
          quote?.error ||
            "No serviceable courier is available for this shipment",
        );
      setRates(quote.couriers);
      setRateOpen(true);
    } catch (e: any) {
      const errors = e.errorFields?.map((f: any) => ({ message: `${f.name.join(" · ")}: ${f.errors.join("; ")}`, path: f.name })) || [{ message: errorText(e) }];
      setBookingErrors(errors);
      window.scrollTo({ top: 0, behavior: "smooth" });
      if (!e.errorFields) message.error(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function book() {
    if (!selectedRate || !draftId) return;
    setBusy(true);
    try {
      const { data } = await api.post("/orders/ship-drafts", {
        userId: seller,
        pickupAddressId: form.getFieldValue("pickupAddressId"),
        items: [
          {
            orderId: draftId,
            courierId: selectedRate.courierId,
            chargeableWeight: selectedRate.chargeableWeight,
            rate: { ...selectedRate.rate, zone: selectedRate.zone.code },
          },
        ],
      });
      const result = data.results?.[0];
      if (!result?.success)
        throw new Error(
          result?.error || "The courier did not confirm this booking",
        );
      message.success("Shipment booked");
      navigate("/orders?stage=pickup");
    } catch (e: any) {
      message.error(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const text = (name: string, label: string, optional = false) => (
    <Form.Item name={name} label={label} rules={optional ? [] : required}>
      <Input />
    </Form.Item>
  );
  return (
    <Form
      form={form}
      layout="vertical"
      className="portal-form"
      initialValues={{
        weightKg: 0.5,
        length: 10,
        breadth: 10,
        height: 10,
        paymentType: "prepaid",
        products: [{ name: "", quantity: 1, unitPrice: 0 }],
        invoices: [{ invoiceNumber: "", invoiceDate: "", invoiceValue: 0, ebn: "", ebnExpiry: "" }],
        packages: [
          {
            boxId: "BOX-1",
            quantity: 1,
            weight: 0.5,
            length: 10,
            breadth: 10,
            height: 10,
          },
        ],
        pickup: { country: "India" },
      }}
      onValuesChange={dirty}
    >
      {!!bookingErrors.length && <div id="admin-booking-errors" tabIndex={-1} role="alert" className="booking-errors"><h2>Please fix these items before continuing</h2><ul>{bookingErrors.map((error, i) => <li key={i}><button type="button" onClick={() => { if (error.path) form.scrollToField(error.path, { behavior: "smooth", block: "center", focus: true }); }}>{error.message}</button></li>)}</ul></div>}
      {draft.isError && (
        <Alert
          className="mb-4"
          type="error"
          message="Unable to load this order"
        />
      )}
      {draft.data &&
        !["draft", "ready_to_ship"].includes(draft.data.status) && (
          <Alert
            className="mb-4"
            type="warning"
            message="This order is no longer an editable draft. Open its details to review the current booking state."
          />
        )}
      <div className="portal-booking-grid">
        <div>
          <Section title="Seller & Staff" icon={UserRound}>
            <div className="grid sm:grid-cols-2 gap-4">
              <Form.Item name="userId" label="Seller" rules={required}>
                <Select
                  disabled={!!draftId}
                  showSearch
                  optionFilterProp="label"
                  placeholder="Select Seller"
                  options={(users.data?.users ?? []).map((u) => ({
                    value: u.id,
                    label: u.businessName || u.name || u.email || u.id,
                  }))}
                  onChange={() => {
                    form.setFieldsValue({
                      pickupAddressId: undefined,
                      bookingStaffId: undefined,
                    });
                    setRates([]);
                  }}
                />
              </Form.Item>
              <Form.Item name="bookingStaffId" label="Staff">
                <Select
                  allowClear
                  placeholder="Select Staff"
                  options={(options.data?.staff ?? []).map((u: Row) => ({
                    value: u.id,
                    label: u.name || u.email,
                  }))}
                />
              </Form.Item>
            </div>
          </Section>
          <Section title="Pickup Information" number="01" icon={Warehouse}>
            <div className="portal-order-type mb-4 w-fit">
              <button
                type="button"
                className={pickupMode === "saved" ? "is-active" : ""}
                onClick={() => setPickupMode("saved")}
              >
                Saved addresses
              </button>
              <button
                type="button"
                className={pickupMode === "new" ? "is-active" : ""}
                onClick={() => setPickupMode("new")}
              >
                New address
              </button>
            </div>
            {pickupMode === "saved" ? (
              <>
                <Input
                  prefix={<Search size={15} />}
                  placeholder="Smart search saved pickups"
                  value={pickupSearch}
                  onChange={(e) => setPickupSearch(e.target.value)}
                />
                <Form.Item name="pickupAddressId" hidden>
                  <Input />
                </Form.Item>
                <div className="portal-address-choices mt-4">
                  {(locations.data ?? [])
                    .filter((a: Row) =>
                      `${a.nickname} ${a.contactName} ${a.pincode}`
                        .toLowerCase()
                        .includes(pickupSearch.toLowerCase()),
                    )
                    .map((a: Row) => (
                      <button
                        type="button"
                        key={a.id}
                        className={
                          values.pickupAddressId === a.id ? "is-selected" : ""
                        }
                        onClick={() => {
                          form.setFieldValue("pickupAddressId", a.id);
                          dirty({});
                        }}
                      >
                        <b>{a.nickname}</b>
                        <span>
                          {a.contactName} · {a.phone}
                        </span>
                        <small>
                          {a.addressLine1}, {a.city} {a.pincode}
                        </small>
                      </button>
                    ))}
                  {!locations.data?.length && (
                    <p className="portal-saved-empty">
                      {seller
                        ? "No saved pickup locations found."
                        : "Select a seller to view pickup locations."}
                    </p>
                  )}
                </div>
              </>
            ) : (
              <div className="grid sm:grid-cols-2 gap-x-4">
                {newPickupFields.map((n) => (
                  <Form.Item
                    key={n}
                    name={["pickup", n]}
                    label={
                      (
                        {
                          nickname: "Warehouse Name",
                          companyName: "Company Name",
                          contactName: "Contact Name",
                          addressLine1: "Address",
                          phone: "Contact Number",
                          email: "Contact Email",
                        } as Row
                      )[n] ?? n
                    }
                    rules={required}
                    className={n === "addressLine1" ? "sm:col-span-2" : ""}
                  >
                    <Input />
                  </Form.Item>
                ))}
              </div>
            )}
          </Section>
          <Section title="Delivery Information" number="02" icon={MapPin}>
            <div className="portal-order-type mb-4 w-fit">
              <button
                type="button"
                className={deliveryMode === "saved" ? "is-active" : ""}
                onClick={() => setDeliveryMode("saved")}
              >
                Saved customers
              </button>
              <button
                type="button"
                className={deliveryMode === "new" ? "is-active" : ""}
                onClick={() => setDeliveryMode("new")}
              >
                New customer
              </button>
            </div>
            {deliveryMode === "saved" && (
              <>
                <Input
                  prefix={<Search size={15} />}
                  placeholder="Search saved customers"
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                />
                <div className="portal-address-choices my-4">
                  {(recipients.data ?? [])
                    .filter((r: Row) =>
                      `${r.first_name} ${r.last_name} ${r.phone}`
                        .toLowerCase()
                        .includes(customerSearch.toLowerCase()),
                    )
                    .flatMap((r: Row) =>
                      r.addresses.map((a: Row, i: number) => (
                        <button
                          type="button"
                          key={r.id + i}
                          onClick={() => {
                            form.setFieldsValue({
                              buyerName:
                                `${r.first_name} ${r.last_name}`.trim(),
                              buyerPhone: r.phone,
                              buyerEmail: r.email,
                              address: a.addressLine1,
                              address2: a.addressLine2,
                              city: a.city,
                              state: a.state,
                              pincode: a.pincode,
                            });
                            setDeliveryMode("new");
                            dirty({});
                          }}
                        >
                          <b>
                            {r.first_name} {r.last_name}
                          </b>
                          <span>{r.phone}</span>
                          <small>
                            {a.addressLine1}, {a.city} {a.pincode}
                          </small>
                        </button>
                      )),
                    )}
                  {!recipients.data?.length && (
                    <p className="portal-saved-empty">
                      No saved customers found.
                    </p>
                  )}
                </div>
              </>
            )}
            <div
              className={`grid sm:grid-cols-2 gap-x-4 ${deliveryMode === "saved" ? "hidden" : ""}`}
            >
              {text("buyerName", "Contact Name")}
              {text("buyerPhone", "Contact Number")}
              {text("buyerEmail", "Contact Email", true)}
              {text("address", "Address")}
              {text("address2", "Address Line 2", true)}
              {text("pincode", "Pin Code")}
              {text("city", "City")}
              {text("state", "State")}
            </div>
          </Section>
          <Section title="Package Details" number="03" icon={Package}>
                            <Form.Item
                  name="weightKg"
                  label="Total Weight · KG"
                  rules={required}
                >
                  <InputNumber
                    min={0.001}
                    max={10000}
                    precision={3}
                    className="!w-full"
                  />
                </Form.Item>
                <div className="portal-weight-presets">
                  {Array.from({ length: 14 }, (_, i) => (i + 1) / 2).map(
                    (weight) => (
                      <button
                        key={weight}
                        type="button"
                        className={
                          Number(values.weightKg) === weight ? "is-active" : ""
                        }
                        onClick={() => {
                          const preset = options.data?.dimensions.find(
                            (r: Row) => Number(r.weight) >= weight * 1000,
                          );
                          form.setFieldsValue({
                            weightKg: weight,
                            ...(preset
                              ? {
                                  length: preset.length,
                                  breadth: preset.breadth,
                                  height: preset.height,
                                }
                              : {}),
                          });
                          dirty({});
                        }}
                      >
                        {weight} kg
                      </button>
                    ),
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {["length", "breadth", "height"].map((n) => (
                    <Form.Item
                      key={n}
                      name={n}
                      label={`${n} · CM`}
                      rules={required}
                    >
                      <InputNumber min={0.1} className="!w-full" />
                    </Form.Item>
                  ))}
                </div>
                <p className="portal-subtitle mb-5">
                  Auto volumetric weight:{" "}
                  {(
                    (Number(values.length ?? 0) *
                      Number(values.breadth ?? 0) *
                      Number(values.height ?? 0)) /
                    5000
                  ).toFixed(2)}{" "}
                  kg
                </p>

            <details className="rounded-xl border border-slate-300 bg-white mb-5" open={businessOpen} onToggle={(event) => setBusinessOpen(event.currentTarget.open)}>
              <summary className="cursor-pointer px-4 py-3 font-semibold text-slate-900">B2B / heavy load: company, boxes and invoice <span className="font-normal text-slate-600">{orderType === "B2B" ? "(required)" : "(add when needed)"}</span></summary>
              <div className="border-t border-slate-200 p-4 space-y-3">
                <label className="flex items-center gap-2 text-sm font-medium text-slate-900"><input type="checkbox" checked={orderType === "B2B"} onChange={(event) => { setBusinessOpen(true); setParams({ ...Object.fromEntries(params), type: event.target.checked ? "B2B" : "B2C" }); setRates([]); setChosen(undefined); }} />Book as business freight</label>
                <p className="text-sm text-slate-600">Enter company, invoice and box details when booking a business freight service. For a parcel with multiple boxes, add each box here.</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                   {text("companyName", "Company Name", orderType !== "B2B")}
                  {text("companyGst", "GSTIN", true)}
                </div>
                <Form.List name="packages">
                  {(fields, { add, remove }) => (
                    <>
                      {fields.map(({ key, name }) => (
                        <div
                          className="border border-border-light rounded-xl p-4 mb-4"
                          key={key}
                        >
                           <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <Form.Item
                              name={[name, "boxId"]}
                              label="Box ID"
                              rules={orderType === "B2B" ? required : []}
                            >
                              <Input />
                            </Form.Item>
                            {[
                              "quantity",
                              "weight",
                              "length",
                              "breadth",
                              "height",
                            ].map((n) => (
                              <Form.Item
                                key={n}
                                name={[name, n]}
                                label={n === "weight" ? "Weight · KG" : n}
                                rules={orderType === "B2B" ? required : []}
                              >
                                <InputNumber
                                  min={n === "quantity" ? 1 : 0.01}
                                  className="!w-full"
                                />
                              </Form.Item>
                            ))}
                          </div>
                          {fields.length > 1 && (
                            <Button
                              onClick={() => remove(name)}
                              icon={<Trash2 size={13} />}
                            >
                              Remove Box
                            </Button>
                          )}
                        </div>
                      ))}
                      <Button
                        onClick={() =>
                          add({
                            boxId: `BOX-${fields.length + 1}`,
                            quantity: 1,
                            weight: 0.5,
                            length: 10,
                            breadth: 10,
                            height: 10,
                          })
                        }
                        icon={<Plus size={13} />}
                      >
                        Add Box
                      </Button>
                    </>
                  )}
                </Form.List>

                <Form.List name="invoices">{(fields, { add, remove }) => <div className="space-y-3">
                  <h3 className="font-semibold text-slate-900">Invoices and e-way bills</h3>
                  {fields.map(({ key, name }) => <div key={key} className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 p-3 sm:grid-cols-3">
                    <Form.Item name={[name, "invoiceNumber"]} label="Invoice number" rules={orderType === "B2B" ? required : []}><Input /></Form.Item>
                    <Form.Item name={[name, "invoiceDate"]} label="Invoice date" rules={orderType === "B2B" ? required : []}><Input type="date" /></Form.Item>
                    <Form.Item name={[name, "invoiceValue"]} label="Invoice value (₹)" rules={orderType === "B2B" ? required : []}><InputNumber min={0} className="!w-full" /></Form.Item>
                    <Form.Item name={[name, "ebn"]} label="E-way bill number"><Input /></Form.Item>
                    <Form.Item name={[name, "ebnExpiry"]} label="E-way bill expiry"><Input type="date" /></Form.Item>
                    <Form.Item name={[name, "fileUrl"]} hidden rules={orderType === "B2B" && selectedRate?.requiresInvoicePdf ? required : []}><Input /></Form.Item>
                    <label className="text-sm font-medium text-slate-800">Invoice PDF {orderType === "B2B" && selectedRate?.requiresInvoicePdf ? "(required by selected courier)" : "(optional)"}
                      <input type="file" accept={orderType === "B2B" ? ".pdf,application/pdf" : ".pdf,.png,.jpg,.jpeg"} className="mt-1 block w-full text-sm" onChange={async (event) => {
                        const file = event.target.files?.[0];
                        if (!file) return;
                        if (!seller) { message.error("Select a seller first"); return; }
                        const body = new FormData(); body.append("document", file); body.append("sellerId", seller);
                        try { const response = await publicApi.post<{fileUrl: string}>("/orders/invoice-upload", body, { headers: { "Content-Type": "multipart/form-data" } });
                          form.setFieldValue(["invoices", name, "fileUrl"], response.data.fileUrl);
                          message.success("Invoice uploaded");
                        } catch (error: any) { message.error(error?.response?.data?.error || "Invoice upload failed"); }
                      }} />
                      {values.invoices?.[name]?.fileUrl && <button type="button" className="mt-1 rounded-md border border-blue-400 px-2 py-1 text-xs font-semibold text-blue-800" onClick={async () => {
                        const match = /^order-invoices\/([a-f0-9-]{36})\/([a-f0-9-]{36}\.(?:pdf|png|jpg))$/i.exec(values.invoices[name].fileUrl);
                        if (!match) return;
                        try {
                          const response = await publicApi.get(`/orders/invoice-file/${match[1]}/${match[2]}`, { responseType: "blob" });
                          const url = URL.createObjectURL(response.data);
                          const link = document.createElement("a"); link.href = url; link.download = `invoice.${match[2].split(".").pop()}`; link.click();
                          setTimeout(() => URL.revokeObjectURL(url), 1000);
                        } catch { message.error("Could not download invoice"); }
                      }}>Download uploaded invoice</button>}
                    </label>
                    {fields.length > 1 && <Button onClick={() => remove(name)}>Remove invoice</Button>}
                  </div>)}
                  <Button type="dashed" onClick={() => add({ invoiceNumber: "", invoiceDate: "", invoiceValue: 0 })}>Add invoice</Button>
                </div>}</Form.List>
              </div>
            </details>
            <Form.List name="products">
              {(fields, { add, remove }) => (
                <div className="mt-5">
                  {fields.map(({ key, name }) => (
                    <div
                      className="grid grid-cols-[2fr_1fr_70px_1fr_auto] gap-2 items-start"
                      key={key}
                    >
                      <Form.Item
                        name={[name, "name"]}
                        label="Product"
                        rules={required}
                      >
                        <Input placeholder="Product name" />
                      </Form.Item>
                      <Form.Item name={[name, "hsn"]} label="HSN">
                        <Input />
                      </Form.Item>
                      <Form.Item
                        name={[name, "quantity"]}
                        label="Qty"
                        rules={required}
                      >
                        <InputNumber
                          min={1}
                          precision={0}
                          className="!w-full"
                        />
                      </Form.Item>
                      <Form.Item
                        name={[name, "unitPrice"]}
                        label="Amount (₹)"
                        rules={required}
                      >
                        <InputNumber
                          min={0}
                          precision={2}
                          className="!w-full"
                        />
                      </Form.Item>
                      {fields.length > 1 && (
                        <Button
                          className="mt-6"
                          icon={<Trash2 size={13} />}
                          onClick={() => {
                            remove(name);
                            dirty({ products: form.getFieldValue("products") });
                          }}
                        />
                      )}
                    </div>
                  ))}
                  <Button
                    type="dashed"
                    icon={<Plus size={13} />}
                    onClick={() => add({ name: "", quantity: 1, unitPrice: 0 })}
                  >
                    Add product
                  </Button>
                </div>
              )}
            </Form.List>
            <div className="grid sm:grid-cols-2 gap-x-4 mt-6">
              {text("orderId", "Reference Number", true)}
              <Form.Item name="invoiceNumber" label="Invoice Number">
                <Input maxLength={32} />
              </Form.Item>
            </div>
            <Form.Item name="orderAmount" hidden>
              <InputNumber />
            </Form.Item>
          </Section>
          <Section title="Additional Services" number="04" icon={CreditCard}>
            <Form.Item name="paymentType" label="Payment Mode">
              <Radio.Group className="portal-payment-options">
                <Radio.Button value="prepaid">
                  Prepaid<small>Payment collected online</small>
                </Radio.Button>
                <Radio.Button value="cod">
                  Cash on delivery<small>Collect from customer</small>
                </Radio.Button>
              </Radio.Group>
            </Form.Item>
            {values.paymentType === "cod" && (
              <Form.Item
                name="codAmount"
                label="COD Amount (₹)"
                rules={required}
              >
                <InputNumber min={0} precision={2} className="!w-full" />
              </Form.Item>
            )}
          </Section>
        </div>
        <aside className="portal-booking-summary">
          <section className="portal-welcome">
            <small>
              SHIPMENT SUMMARY <span className="float-right">DRAFT</span>
            </small>
            <div className="portal-booking-route">
              <div>
                <small>FROM</small>
                <strong>{pickup?.city || values.pickup?.city || "—"}</strong>
                <small>
                  {pickup?.pincode || values.pickup?.pincode || "—"}
                </small>
              </div>
              <ArrowRight size={19} />
              <div>
                <small>TO</small>
                <strong>{values.city || "—"}</strong>
                <small>{values.pincode || "—"}</small>
              </div>
            </div>
            <div className="portal-booking-totals">
              <div>
                <small>CHARGEABLE WT</small>
                <b>{chargeable.toFixed(2)} kg</b>
              </div>
              <div>
                <small>DECLARED VALUE</small>
                <b>{formatCurrency(values.orderAmount ?? productTotal)}</b>
              </div>
            </div>
          </section>
          <div className="flex justify-between items-center mt-5 text-xs">
            <span className="portal-subtitle">
              SELECTED · {selectedRate?.name || "NONE"}
            </span>
            <strong className="text-xl">
              {formatCurrency(selectedRate?.rate.totalCharge ?? 0)}
            </strong>
          </div>
          <div className="grid grid-cols-[1fr_2fr] gap-3 my-3">
            <Button
              danger
              icon={<Trash2 size={14} />}
              onClick={() => {
                form.resetFields();
                setRates([]);
                setChosen(undefined);
                setParams({ type: orderType });
              }}
            >
              Clear form
            </Button>
            <Button type="primary" loading={busy} onClick={() => void action()}>
              Save <ArrowRight size={14} />
            </Button>
          </div>
          <Button
            block
            type="primary"
            loading={busy}
            className="portal-check-rates"
            onClick={() => void action(true)}
          >
            Check Rates <ArrowRight size={14} />
          </Button>
        </aside>
      </div>
      <Modal
        title="Select Courier Partner"
        open={rateOpen}
        width={1000}
        onCancel={() => setRateOpen(false)}
        footer={
          <Button
            type="primary"
            disabled={!chosen}
            loading={busy}
            onClick={() =>
              Modal.confirm({
                title: "Book this shipment?",
                content: `The seller wallet will be charged ${formatCurrency(selectedRate?.rate.totalCharge ?? 0)} using the selected courier quote.`,
                onOk: book,
              })
            }
          >
            Book Shipment
          </Button>
        }
      >
        <div className="admin-courier-picker">
          <div className="wow-courier-summary">
            <span><Truck size={15} /> <strong>{rates.length} options</strong></span>
            {rates[0]?.chargeableWeight && <span><Package size={15} /> {Number(rates[0].chargeableWeight).toLocaleString("en-IN")} g · {rates[0].zone?.name || rates[0].zone?.code}</span>}
          </div>
          <div className="wow-courier-list" role="radiogroup" aria-label="Available courier services">
            {rates.map((r) => {
              const active = chosen === r.courierId;
              return <div className={`wow-courier-option${active ? " is-selected" : ""}`} key={r.courierId}>
                <button type="button" role="radio" aria-checked={active} onClick={() => setChosen(r.courierId)}>
                  <span className="wow-courier-radio" aria-hidden="true" />
                  <CourierBrandLogo name={r.name} logoUrl={r.logo} />
                  <strong className="wow-courier-name" title={r.name}>{r.name}</strong>
                  <span className="wow-courier-price"><strong>{formatCurrency(r.rate.totalCharge)}</strong><small>Shipping</small></span>
                </button>
                {active && <div className="wow-courier-breakdown">
                  <div className="wow-courier-breakdown-heading"><strong>Rate breakdown</strong><span>Chargeable: {Number(r.chargeableWeight).toLocaleString("en-IN")} g</span></div>
                  <div><span>Freight charge</span><span>{formatCurrency(r.rate.freightCharge ?? r.rate.forward ?? r.rate.totalCharge)}</span></div>
                  {Number(r.rate.codCharges) > 0 && <div><span>COD charge</span><span>{formatCurrency(r.rate.codCharges)}</span></div>}
                  {Number(r.rate.otherCharges) > 0 && <div><span>Other charges</span><span>{formatCurrency(r.rate.otherCharges)}</span></div>}
                  <div className="wow-courier-total"><strong>Total</strong><strong>{formatCurrency(r.rate.totalCharge)}</strong></div>
                </div>}
              </div>;
            })}
          </div>
        </div>
      </Modal>
    </Form>
  );
}
