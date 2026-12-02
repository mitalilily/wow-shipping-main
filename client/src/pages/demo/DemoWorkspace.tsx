import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import {
  Plus,
  Download,
  Search,
  ArrowUpRight,
  Package,
  Truck,
  CheckCircle2,
  RefreshCw,
  X,
  MessageSquare,
} from "lucide-react";
import "./demo-workspace.css";

const money = (n: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(n);
const label = (s: string) =>
  s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const date = (s: string) =>
  new Date(s).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
function Badge({ value }: { value: string }) {
  return <span className={`demo-badge status-${value}`}>{label(value)}</span>;
}
function Btn({
  children,
  onClick,
  secondary = false,
  disabled = false,
}: {
  children: ReactNode;
  onClick?: () => void;
  secondary?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={secondary ? "wow-secondary" : "wow-primary"}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
function Field({ title, children }: { title: string; children: ReactNode }) {
  return (
    <label className="wow-field">
      <span>{title}</span>
      {children}
    </label>
  );
}
function Table({
  columns,
  items,
  empty = "No results. Try another search or add a sample record.",
}: {
  columns: { name: string; cell: (item: any) => ReactNode }[];
  items: any[];
  empty?: string;
}) {
  return (
    <div className="demo-table-wrap">
      <table className="demo-table">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.name}>{c.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((item, i) => (
            <tr key={item.id || i}>
              {columns.map((c) => (
                <td key={c.name}>{c.cell(item)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!items.length && (
        <div className="demo-empty">
          <Package />
          <h3>Nothing here yet</h3>
          <p>{empty}</p>
        </div>
      )}
    </div>
  );
}
function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    return () => ref.current?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="demo-dialog"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="demo-dialog-heading">
        <h2>{title}</h2>
        <button type="button" onClick={onClose} aria-label="Close dialog">
          <X size={19} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
function csv(name: string, items: any[]) {
  if (!items.length) return;
  const keys = Object.keys(items[0]).filter(
    (k) => typeof items[0][k] !== "object",
  );
  const escape = (v: any) => {
    const s = String(v ?? "");
    return '"' + (/^[=+@-]/.test(s) ? "\t" : "") + s.replace(/"/g, '""') + '"';
  };
  const content =
    "\ufeff" +
    [
      keys.map(escape).join(","),
      ...items.map((item) => keys.map((k) => escape(item[k])).join(",")),
    ].join("\r\n");
  const url = URL.createObjectURL(
    new Blob([content], { type: "text/csv;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const blankOrder = {
  name: "Alex Demo",
  email: "customer@example.invalid",
  phone: "9999999999",
  address: "24 Sample Avenue",
  city: "Mumbai",
  pincode: "400001",
  product: "Cotton T-shirt",
  sku: "WOW-SKU-101",
  quantity: 1,
  amount: 1299,
  weight: 0.5,
  length: 20,
  breadth: 15,
  height: 10,
  paymentMode: "Prepaid",
  courier: "Delhivery",
};

export function DemoWorkspace() {
  const { pathname, search } = useLocation(),
    navigate = useNavigate(),
    qc = useQueryClient();
  const [term, setTerm] = useState(""),
    [filter, setFilter] = useState("all"),
    [page, setPage] = useState(1),
    [notice, setNotice] = useState(""),
    [modal, setModal] = useState("");
  const query = useQuery({
    queryKey: ["demo-workspace"],
    queryFn: async () => (await api.get("/demo/workspace")).data,
    staleTime: 10000,
  });
  const state = query.data;
  const initialized = useRef(false);
  const action = useMutation({
    mutationFn: async ({
      kind,
      id,
      data,
    }: {
      kind: string;
      id?: string;
      data?: any;
    }) => (await api.post("/demo/workspace/actions", { kind, id, data })).data,
    onSuccess: (_result, variables) => {
      if (variables.kind === "reset") initialized.current = false;
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "auth" });
      setNotice(
        "Saved in the demo. Your changes are stored. No real shipment or payment was made.",
      );
    },
  });
  const perform = async (kind: string, id?: string, data?: any) => {
    setNotice("");
    try {
      return await action.mutateAsync({ kind, id, data });
    } catch {
      return null;
    }
  };
  const [form, setForm] = useState<any>(blankOrder),
    [credit, setCredit] = useState(5000),
    [ticket, setTicket] = useState({
      subject: "",
      category: "Pickup",
      message: "",
    }),
    [reply, setReply] = useState("");
  const [tracked, setTracked] = useState(
      new URLSearchParams(search).get("awb") || "",
    ),
    [trackingResult, setTrackingResult] = useState<any>(null);
  const [calculator, setCalculator] = useState({
      pickup: "110001",
      destination: "400001",
      weight: 0.5,
      length: 20,
      breadth: 15,
      height: 10,
      paymentMode: "Prepaid",
    }),
    [quotes, setQuotes] = useState<any[] | null>(null);
  const [profile, setProfile] = useState<any>({}),
    [bank, setBank] = useState<any>({}),
    [preferences, setPreferences] = useState<any>({}),
    [freeze, setFreeze] = useState({
      sku: "WOW-SKU-105",
      product: "Sample product",
      weight: 0.5,
    });
  useEffect(() => {
    setTerm("");
    setFilter("all");
    setPage(1);
    setNotice("");
    setTrackingResult(null);
    setTracked(new URLSearchParams(search).get("awb") || "");
  }, [pathname, search]);
  useEffect(() => {
    if (!state || initialized.current) return;
    initialized.current = true;
    setProfile(state.profile);
    setBank(state.bank);
    setPreferences(state.preferences);
    const id = pathname.match(/^\/orders\/([^/]+)\/(edit)$/)?.[1];
    if (pathname === "/orders/create" || id)
      setForm(
        id
          ? state.orders.find((o: any) => o.id === id) || blankOrder
          : blankOrder,
      );
  }, [state, pathname]);
  if (query.isLoading)
    return (
      <div className="demo-loading" role="status">
        <RefreshCw className="animate-spin" />
        Loading your sample workspace…
      </div>
    );
  if (query.error || !state)
    return (
      <div className="wow-notice wow-error" role="alert">
        {(query.error as Error)?.message || "Unable to load the demo"}{" "}
        <Btn onClick={() => query.refetch()}>Retry</Btn>
      </div>
    );
  const orders: any[] = state.orders;
  const filtered = (list: any[]) =>
    list.filter(
      (item) =>
        (filter === "all" || item.status === filter) &&
        (!term ||
          JSON.stringify(item).toLowerCase().includes(term.toLowerCase())),
    );
  const title = pathname.startsWith("/orders")
    ? "Orders"
    : pathname.includes("ndr")
      ? "Non-Delivery Reports"
      : pathname.includes("discrepanc")
        ? "Weight Discrepancies"
        : pathname.includes("freeze")
          ? "Weight Freeze"
          : pathname === "/wallet"
            ? "Wallet"
            : pathname === "/cod-remittance"
              ? "COD Remittance"
              : pathname === "/billings"
                ? "Billing"
                : pathname === "/reports"
                  ? "Reports"
                  : pathname.startsWith("/support")
                    ? "Help & Support"
                    : pathname.includes("rate-calculator")
                      ? "Shipping Rate Calculator"
                      : pathname.includes("rate-card")
                        ? "Rate Card"
                        : pathname.includes("tracking")
                          ? "Track a Shipment"
                          : pathname.startsWith("/settings")
                            ? "Settings"
                            : "Shipping Tools";
  const toolbar = (statuses: string[] = []) => (
    <div className="demo-toolbar">
      <label className="demo-search">
        <Search size={16} />
        <input
          aria-label="Search sample records"
          placeholder="Search orders, AWB, customer…"
          value={term}
          onChange={(e) => {
            setTerm(e.target.value);
            setPage(1);
          }}
        />
      </label>
      {statuses.length > 0 && (
        <select
          aria-label="Filter by status"
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="all">All statuses</option>
          {statuses.map((s) => (
            <option key={s} value={s}>
              {label(s)}
            </option>
          ))}
        </select>
      )}
      <Btn
        secondary
        onClick={() =>
          csv(
            `wow-demo-${title.toLowerCase().replace(/\W/g, "-")}.csv`,
            filtered(orders),
          )
        }
      >
        <Download size={14} />
        Export Orders
      </Btn>
    </div>
  );
  const downloadDoc = async (id: string, kind: string) => {
    try {
      const { data } = await api.get(
        `/demo/workspace/orders/${id}/documents/${kind}`,
        { responseType: "blob" },
      );
      const url = URL.createObjectURL(data),
        a = document.createElement("a");
      a.href = url;
      a.download = `DEMO-${kind}.pdf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setNotice((e as Error).message);
    }
  };
  const orderColumns = [
    {
      name: "Order",
      cell: (o: any) => (
        <Link className="demo-order-link" to={`/orders/${o.id}`}>
          {o.orderId}
          <small>{date(o.createdAt)}</small>
        </Link>
      ),
    },
    {
      name: "Customer",
      cell: (o: any) => (
        <>
          {o.name}
          <small>
            {o.city} · {o.pincode}
          </small>
        </>
      ),
    },
    {
      name: "Shipment",
      cell: (o: any) => (
        <>
          {o.courier}
          <small>
            {o.awb || "Not booked"} · {o.weight} kg
          </small>
        </>
      ),
    },
    {
      name: "Payment",
      cell: (o: any) => (
        <>
          {money(o.amount)}
          <small>{o.paymentMode}</small>
        </>
      ),
    },
    { name: "Status", cell: (o: any) => <Badge value={o.status} /> },
    {
      name: "Actions",
      cell: (o: any) => (
        <div className="demo-row-actions">
          <button onClick={() => navigate(`/orders/${o.id}`)}>
            View <ArrowUpRight size={13} />
          </button>
          {["draft", "ready"].includes(o.status) && (
            <button
              disabled={action.isPending}
              onClick={() => {
                setForm(o);
                setModal("book");
              }}
            >
              Ship
            </button>
          )}
        </div>
      ),
    },
  ];
  const detailId = pathname.match(/^\/orders\/([^/]+)$/)?.[1],
    detail = orders.find((o) => o.id === detailId);
  const isCreate =
    pathname === "/orders/create" || /\/orders\/[^/]+\/edit$/.test(pathname);
  const body = () => {
    if (isCreate)
      return (
        <form
          className="demo-order-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const id = pathname.match(/^\/orders\/([^/]+)\/edit$/)?.[1];
            const r = await perform(
              id ? "order.edit" : "order.create",
              id,
              form,
            );
            if (r) navigate(`/orders/${r.result.id}`);
          }}
        >
          <div className="demo-pane-scroll">
            <section className="demo-card">
              <div className="demo-section-title">
                <span>01</span>
                <h3>Pickup & Delivery Details</h3>
              </div>
              <div className="wow-field-grid">
                <Field title="Pickup address">
                  <select>
                    <option>Demo Warehouse · New Delhi 110001</option>
                  </select>
                </Field>
                <Field title="Customer name">
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                  />
                </Field>
                {[
                  ["email", "Email"],
                  ["phone", "Phone"],
                  ["address", "Delivery address"],
                  ["city", "City"],
                  ["pincode", "Pincode"],
                ].map(([key, text]) => (
                  <Field key={key} title={text}>
                    <input
                      required={key !== "email"}
                      value={form[key]}
                      onChange={(e) =>
                        setForm({ ...form, [key]: e.target.value })
                      }
                    />
                  </Field>
                ))}
              </div>
            </section>
            <section className="demo-card">
              <div className="demo-section-title">
                <span>02</span>
                <h3>Product & Package</h3>
              </div>
              <div className="wow-field-grid">
                {[
                  ["product", "Product name"],
                  ["sku", "SKU"],
                  ["quantity", "Quantity"],
                  ["amount", "Order value (₹)"],
                  ["weight", "Actual weight (kg)"],
                  ["length", "Length (cm)"],
                  ["breadth", "Breadth (cm)"],
                  ["height", "Height (cm)"],
                ].map(([key, text]) => (
                  <Field key={key} title={text}>
                    <input
                      required
                      type={
                        ["product", "sku"].includes(key) ? "text" : "number"
                      }
                      min="0.01"
                      step="any"
                      value={form[key]}
                      onChange={(e) =>
                        setForm({ ...form, [key]: e.target.value })
                      }
                    />
                  </Field>
                ))}
                <Field title="Payment mode">
                  <select
                    value={form.paymentMode}
                    onChange={(e) =>
                      setForm({ ...form, paymentMode: e.target.value })
                    }
                  >
                    <option>Prepaid</option>
                    <option>COD</option>
                  </select>
                </Field>
                <Field title="Courier">
                  <select
                    value={form.courier}
                    onChange={(e) =>
                      setForm({ ...form, courier: e.target.value })
                    }
                  >
                    <option>Delhivery</option>
                    <option>DTDC</option>
                    <option>Blue Dart</option>
                  </select>
                </Field>
              </div>
            </section>
          </div>
          <div className="demo-form-footer">
            <Link className="wow-secondary" to="/orders">
              Cancel
            </Link>
            <Btn
              secondary
              disabled={action.isPending || pathname.endsWith("/edit")}
              onClick={async () => {
                const r = await perform("order.create", undefined, {
                  ...form,
                  draft: true,
                });
                if (r) navigate("/orders");
              }}
            >
              Save Draft
            </Btn>
            <button className="wow-primary" disabled={action.isPending}>
              Save Order
            </button>
          </div>
        </form>
      );
    if (detail)
      return (
        <div className="demo-pane-scroll">
          <div className="demo-detail-heading">
            <div>
              <span className="demo-eyebrow">{detail.orderId}</span>
              <h2>{detail.name}</h2>
              <Badge value={detail.status} />
            </div>
            <div className="demo-row-actions">
              {["draft", "ready"].includes(detail.status) ? (
                <>
                  <Link
                    className="wow-secondary"
                    to={`/orders/${detail.id}/edit`}
                  >
                    Edit Order
                  </Link>
                  <Btn
                    onClick={() => {
                      setForm(detail);
                      setModal("book");
                    }}
                  >
                    Ship Order
                  </Btn>
                </>
              ) : (
                <Btn
                  secondary
                  onClick={() =>
                    navigate(`/tools/order-tracking?awb=${detail.awb}`)
                  }
                >
                  Track Shipment
                </Btn>
              )}
              {!["cancelled", "delivered"].includes(detail.status) && (
                <Btn
                  secondary
                  onClick={() => {
                    setForm(detail);
                    setModal("cancel");
                  }}
                >
                  Cancel Order
                </Btn>
              )}
            </div>
          </div>
          <div className="demo-detail-grid">
            <section className="demo-card">
              <h3>Delivery Details</h3>
              <p>
                {detail.name}
                <br />
                {detail.address}
                <br />
                {detail.city} – {detail.pincode}
                <br />
                {detail.phone}
                <br />
                {detail.email}
              </p>
              <h3>Package & Payment</h3>
              <p>
                {detail.product} × {detail.quantity}
                <br />
                {detail.weight} kg · {detail.length} × {detail.breadth} ×{" "}
                {detail.height} cm
                <br />
                {money(detail.amount)} · {detail.paymentMode}
              </p>
            </section>
            <section className="demo-card">
              <h3>Shipment Journey</h3>
              <div className="demo-timeline">
                {detail.history.map((h: any, i: number) => (
                  <div key={i}>
                    <span />
                    <strong>{h.title}</strong>
                    <small>{new Date(h.at).toLocaleString("en-IN")}</small>
                  </div>
                ))}
              </div>
              {["picked_up", "in_transit", "out_for_delivery"].includes(
                detail.status,
              ) && (
                <Btn
                  disabled={action.isPending}
                  onClick={() => perform("order.advance", detail.id)}
                >
                  Simulate Next Update
                </Btn>
              )}
            </section>
          </div>
          <section className="demo-card">
            <h3>Sample Documents</h3>
            <div className="demo-row-actions">
              {["label", "invoice", "packing-list"].map((kind) => (
                <Btn
                  key={kind}
                  secondary
                  disabled={kind === "label" && !detail.awb}
                  onClick={() => downloadDoc(detail.id, kind)}
                >
                  <Download size={14} />
                  {label(kind.replace("-", " "))}
                </Btn>
              ))}
            </div>
          </section>
        </div>
      );
    if (pathname.startsWith("/orders")) {
      const list = filtered(orders).filter((o) =>
          pathname.includes("/draft") ? o.status === "draft" : true,
        ),
        items = list.slice((page - 1) * 8, page * 8);
      return (
        <>
          {toolbar([
            "draft",
            "ready",
            "picked_up",
            "in_transit",
            "out_for_delivery",
            "delivered",
            "ndr",
            "cancelled",
          ])}
          <Table columns={orderColumns} items={items} />
          <div className="demo-pagination">
            <span>
              {list.length} sample orders ·{" "}
              {Math.min((page - 1) * 8 + 1, list.length)}–
              {Math.min(page * 8, list.length)}
            </span>
            <Btn
              secondary
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous
            </Btn>
            <span>
              {page} / {Math.max(1, Math.ceil(list.length / 8))}
            </span>
            <Btn
              secondary
              disabled={page * 8 >= list.length}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Btn>
          </div>
        </>
      );
    }
    if (pathname.includes("/ndr"))
      return (
        <>
          {toolbar(["ndr", "out_for_delivery"])}
          <Table
            items={filtered(orders.filter((o) => o.status === "ndr"))}
            columns={[
              ...orderColumns.slice(0, 4),
              {
                name: "Reason",
                cell: () => (
                  <>
                    <Badge value="action_required" />
                    <small>Customer unavailable · first attempt</small>
                  </>
                ),
              },
              {
                name: "Take Action",
                cell: (o) => (
                  <Btn
                    secondary
                    disabled={action.isPending}
                    onClick={() => {
                      setForm(o);
                      setModal("reattempt");
                    }}
                  >
                    Request Reattempt
                  </Btn>
                ),
              },
            ]}
          />
        </>
      );
    if (pathname.includes("discrepanc") || pathname === "/weight-management")
      return (
        <>
          <p className="demo-description">
            Review measured weights and accept charges or submit a sample
            dispute.
          </p>
          <Table
            items={state.discrepancies}
            columns={[
              {
                name: "Shipment",
                cell: (d) => (
                  <>
                    {d.awb}
                    <small>{d.product}</small>
                  </>
                ),
              },
              { name: "Declared", cell: (d) => `${d.declaredWeight} kg` },
              { name: "Charged", cell: (d) => `${d.chargedWeight} kg` },
              { name: "Difference", cell: (d) => money(d.difference) },
              { name: "Status", cell: (d) => <Badge value={d.status} /> },
              {
                name: "Actions",
                cell: (d) => (
                  <div className="demo-row-actions">
                    <Btn
                      secondary
                      disabled={d.status !== "open" || action.isPending}
                      onClick={() =>
                        perform("weight.action", d.id, { action: "accept" })
                      }
                    >
                      Accept
                    </Btn>
                    <Btn
                      secondary
                      disabled={d.status !== "open" || action.isPending}
                      onClick={() =>
                        perform("weight.action", d.id, { action: "dispute" })
                      }
                    >
                      Raise Dispute
                    </Btn>
                  </div>
                ),
              },
            ]}
          />
        </>
      );
    if (pathname.includes("freeze"))
      return (
        <>
          <div className="demo-toolbar">
            <p className="demo-description">
              Register consistent product weights for future orders.
            </p>
            <Btn onClick={() => setModal("freeze")}>
              <Plus size={14} />
              Request Weight Freeze
            </Btn>
          </div>
          <Table
            items={state.freezes}
            columns={[
              { name: "SKU", cell: (f) => f.sku },
              { name: "Product", cell: (f) => f.product },
              { name: "Weight", cell: (f) => `${f.weight} kg` },
              { name: "Status", cell: (f) => <Badge value={f.status} /> },
              { name: "Requested", cell: (f) => date(f.createdAt) },
            ]}
          />
        </>
      );
    if (pathname === "/wallet")
      return (
        <>
          <div className="demo-wallet-card">
            <div>
              <span>SAMPLE WALLET BALANCE</span>
              <strong>{money(state.balance)}</strong>
              <p>Virtual demo credits. No real money or payment gateway.</p>
            </div>
            <Btn onClick={() => setModal("credit")}>
              <Plus size={16} />
              Add Sample Credits
            </Btn>
          </div>
          <div className="demo-section-heading">
            <h3>Transaction History</h3>
            <Btn
              secondary
              onClick={() =>
                csv("wow-demo-transactions.csv", state.transactions)
              }
            >
              <Download size={14} />
              Download
            </Btn>
          </div>
          <Table
            items={state.transactions}
            columns={[
              {
                name: "Transaction",
                cell: (t) => (
                  <>
                    {t.description}
                    <small>{t.id.slice(0, 8)}</small>
                  </>
                ),
              },
              { name: "Date", cell: (t) => date(t.createdAt) },
              { name: "Type", cell: (t) => <Badge value={t.type} /> },
              {
                name: "Amount",
                cell: (t) => (
                  <strong className={t.amount > 0 ? "demo-positive" : ""}>
                    {t.amount > 0 ? "+" : ""}
                    {money(t.amount)}
                  </strong>
                ),
              },
            ]}
          />
        </>
      );
    if (pathname === "/cod-remittance" || pathname === "/billings") {
      const cod = pathname === "/cod-remittance",
        items = cod ? state.remittances : state.invoices;
      return (
        <>
          <p className="demo-description">
            {cod
              ? "Preview sample COD settlement batches and download reports."
              : "Preview billing and settle sample invoices using virtual wallet credits."}
          </p>
          <Table
            items={items}
            columns={[
              {
                name: cod ? "Batch" : "Invoice",
                cell: (i) => <strong>{i.number}</strong>,
              },
              { name: "Date", cell: (i) => date(i.date) },
              { name: "Amount", cell: (i) => money(i.amount) },
              { name: "Status", cell: (i) => <Badge value={i.status} /> },
              {
                name: "Actions",
                cell: (i) => (
                  <div className="demo-row-actions">
                    <Btn
                      secondary
                      onClick={() => csv(`DEMO-${i.number}.csv`, [i])}
                    >
                      <Download size={14} />
                      Download
                    </Btn>
                    {!cod && i.status === "unpaid" && (
                      <Btn
                        disabled={action.isPending}
                        onClick={() => perform("invoice.pay", i.id)}
                      >
                        Pay with Sample Credits
                      </Btn>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </>
      );
    }
    if (pathname.includes("rate-calculator"))
      return (
        <div className="demo-pane-scroll">
          <div className="demo-detail-grid">
            <section className="demo-card">
              <nav className="wow-tabs">
                <Link aria-current="page" to="/tools/rate-calculator">
                  Domestic
                </Link>
                <Link to="/tools/international-rate-calculator">
                  International
                </Link>
              </nav>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const weight = Math.max(
                    Number(calculator.weight),
                    (Number(calculator.length) *
                      Number(calculator.breadth) *
                      Number(calculator.height)) /
                      5000,
                  );
                  setQuotes(
                    ["Delhivery", "DTDC", "Blue Dart"].map((courier, i) => ({
                      courier,
                      weight: Math.ceil(weight * 2) / 2,
                      price:
                        Math.ceil(weight * 2) * (45 + i * 12) +
                        (calculator.paymentMode === "COD" ? 35 : 0),
                      days: [3, 4, 2][i],
                    })),
                  );
                }}
              >
                <div className="wow-field-grid">
                  {Object.entries(calculator)
                    .filter(([k]) => k !== "paymentMode")
                    .map(([k, v]) => (
                      <Field
                        key={k}
                        title={
                          {
                            pickup: "Pickup Pincode",
                            destination: "Delivery Pincode",
                            weight: "Actual Weight (kg)",
                            length: "Length (cm)",
                            breadth: "Breadth (cm)",
                            height: "Height (cm)",
                          }[k] || k
                        }
                      >
                        <input
                          required
                          pattern={
                            ["pickup", "destination"].includes(k)
                              ? "[0-9]{6}"
                              : undefined
                          }
                          type={
                            ["pickup", "destination"].includes(k)
                              ? "text"
                              : "number"
                          }
                          min="0.05"
                          step="any"
                          value={v}
                          onChange={(e) =>
                            setCalculator({
                              ...calculator,
                              [k]: e.target.value,
                            })
                          }
                        />
                      </Field>
                    ))}
                  <Field title="Payment mode">
                    <select
                      value={calculator.paymentMode}
                      onChange={(e) =>
                        setCalculator({
                          ...calculator,
                          paymentMode: e.target.value,
                        })
                      }
                    >
                      <option>Prepaid</option>
                      <option>COD</option>
                    </select>
                  </Field>
                </div>
                <button className="wow-primary">Calculate Rates</button>
              </form>
            </section>
            <section className="demo-card demo-guide">
              <Package size={30} />
              <h3>A clear view before you ship.</h3>
              <p>
                Compare sample freight and transit times. Chargeable weight uses
                the greater of actual and volumetric weight, rounded to the next
                half kilogram.
              </p>
              <span>Length × Breadth × Height ÷ 5000</span>
            </section>
          </div>
          {quotes && (
            <section className="demo-card">
              <h3>Available Courier Estimates</h3>
              <div className="demo-rate-grid">
                {quotes.map((q) => (
                  <div key={q.courier}>
                    <Truck size={22} />
                    <h3>{q.courier}</h3>
                    <strong>{money(q.price)}</strong>
                    <p>
                      {q.weight} kg · {q.days} working days
                    </p>
                    <Link className="wow-secondary" to="/orders/create">
                      Create Order
                    </Link>
                  </div>
                ))}
              </div>
              <small>
                Illustrative estimates only. No live courier quotes or
                purchases.
              </small>
            </section>
          )}
        </div>
      );
    if (pathname.includes("rate-card"))
      return (
        <>
          <nav className="wow-tabs">
            <Link aria-current="page" to="/tools/rate-card">
              Domestic
            </Link>
            <Link to="/tools/international-rate-calculator">International</Link>
          </nav>
          <Table
            items={["Delhivery", "DTDC", "Blue Dart"].map((courier, i) => ({
              id: courier,
              courier,
              local: 45 + i * 12,
              metro: 65 + i * 12,
              roi: 85 + i * 12,
            }))}
            columns={[
              { name: "Courier", cell: (c) => <strong>{c.courier}</strong> },
              { name: "Local · 0.5 kg", cell: (c) => money(c.local) },
              { name: "Metro · 0.5 kg", cell: (c) => money(c.metro) },
              { name: "Rest of India · 0.5 kg", cell: (c) => money(c.roi) },
              {
                name: "Next Step",
                cell: () => (
                  <Link className="demo-order-link" to="/tools/rate-calculator">
                    Calculate your package →
                  </Link>
                ),
              },
            ]}
          />
          <p className="demo-description">
            Sample rate cards for demonstration. Taxes, surcharges and actual
            serviceability are not quoted.
          </p>
        </>
      );
    if (pathname.includes("tracking")) {
      const found =
        trackingResult ||
        orders.find(
          (o) => o.awb && o.awb === new URLSearchParams(search).get("awb"),
        );
      return (
        <div className="demo-pane-scroll">
          <section className="demo-card">
            <h3>Track your shipment</h3>
            <form
              className="demo-tracking-search"
              onSubmit={(e) => {
                e.preventDefault();
                const o = orders.find((o) => o.awb === tracked.trim());
                setTrackingResult(o || { missing: true });
              }}
            >
              <input
                required
                aria-label="AWB number"
                value={tracked}
                placeholder="Enter a sample AWB"
                onChange={(e) => setTracked(e.target.value)}
              />
              <button className="wow-primary">Track</button>
              <Btn
                secondary
                onClick={() => {
                  const o = orders.find((o) => o.status === "in_transit");
                  if (o) {
                    setTracked(o.awb);
                    setTrackingResult(o);
                  }
                }}
              >
                Try Sample AWB
              </Btn>
            </form>
          </section>
          {found?.missing ? (
            <div className="wow-notice">
              No sample shipment found. Try a demo AWB from Orders.
            </div>
          ) : (
            found && (
              <section className="demo-card">
                <div className="demo-section-heading">
                  <h3>{found.awb}</h3>
                  <Badge value={found.status} />
                </div>
                <p>
                  {found.courier} · New Delhi → {found.city}
                </p>
                <div className="demo-timeline">
                  {(orders.find((o) => o.id === found.id) || found).history.map(
                    (h: any, i: number) => (
                      <div key={i}>
                        <span />
                        <strong>{h.title}</strong>
                        <small>{new Date(h.at).toLocaleString("en-IN")}</small>
                      </div>
                    ),
                  )}
                </div>
                <Btn
                  disabled={
                    action.isPending ||
                    !["picked_up", "in_transit", "out_for_delivery"].includes(
                      (orders.find((o) => o.id === found.id) || found).status,
                    )
                  }
                  onClick={async () => {
                    const r = await perform("order.advance", found.id);
                    if (r) setTrackingResult(r.result);
                  }}
                >
                  Simulate Next Update
                </Btn>
              </section>
            )
          )}
        </div>
      );
    }
    if (pathname === "/reports") {
      const report = filtered(orders);
      return (
        <>
          <div className="demo-toolbar">
            <label className="demo-search">
              <Search size={16} />
              <input
                placeholder="Search report data"
                value={term}
                onChange={(e) => setTerm(e.target.value)}
              />
            </label>
            <select
              aria-label="Report status"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            >
              <option value="all">All shipments</option>
              {["delivered", "in_transit", "ndr", "cancelled"].map((s) => (
                <option key={s} value={s}>
                  {label(s)}
                </option>
              ))}
            </select>
            <Btn onClick={() => csv("wow-demo-shipment-report.csv", report)}>
              <Download size={14} />
              Generate Report
            </Btn>
          </div>
          <div className="demo-stats">
            {[
              ["Shipments", report.length],
              [
                "Order Value",
                money(report.reduce((sum, o) => sum + o.amount, 0)),
              ],
              [
                "Delivered",
                report.filter((o) => o.status === "delivered").length,
              ],
              [
                "COD Orders",
                report.filter((o) => o.paymentMode === "COD").length,
              ],
            ].map(([k, v]) => (
              <div key={k}>
                <small>{k}</small>
                <strong>{v}</strong>
              </div>
            ))}
          </div>
          <Table columns={orderColumns.slice(0, 5)} items={report} />
        </>
      );
    }
    if (pathname.startsWith("/support"))
      return (
        <>
          <div className="demo-toolbar">
            <p className="demo-description">
              Create a request, add replies and resolve sample tickets.
            </p>
            <Btn onClick={() => setModal("ticket")}>
              <Plus size={14} />
              Create Ticket
            </Btn>
          </div>
          <Table
            items={state.tickets}
            columns={[
              {
                name: "Ticket",
                cell: (t) => (
                  <>
                    <strong>{t.subject}</strong>
                    <small>
                      #{t.id.slice(0, 8)} · {date(t.createdAt)}
                    </small>
                  </>
                ),
              },
              { name: "Category", cell: (t) => t.category },
              { name: "Status", cell: (t) => <Badge value={t.status} /> },
              { name: "Replies", cell: (t) => t.messages.length },
              {
                name: "Actions",
                cell: (t) => (
                  <Btn
                    secondary
                    onClick={() => {
                      setForm(t);
                      setModal("conversation");
                    }}
                  >
                    <MessageSquare size={14} />
                    Open Ticket
                  </Btn>
                ),
              },
            ]}
          />
        </>
      );
    if (pathname.startsWith("/settings"))
      return (
        <div className="demo-settings-layout">
          <nav>
            {[
              ["company-profile", "Company Profile"],
              ["pickup-addresses", "Pickup Addresses"],
              ["bank-details", "Bank Details"],
              ["label-configuration", "Label Configuration"],
              ["kyc", "KYC"],
              ["integrations", "Store Integrations"],
              ["international/kyc", "International Settings"],
            ].map(([path, name]) => (
              <Link
                key={path}
                className={pathname === `/settings/${path}` ? "active" : ""}
                to={`/settings/${path}`}
              >
                {name}
              </Link>
            ))}
          </nav>
          <div className="demo-pane-scroll">
            <section className="demo-card">
              {pathname.includes("bank-details") ? (
                <>
                  <h3>Bank Details · Sample Only</h3>
                  <p className="demo-description">
                    Use fictional details to preview submission. No real bank
                    verification occurs.
                  </p>
                  <div className="wow-field-grid">
                    {[
                      "bankName",
                      "beneficiary",
                      "accountNumber",
                      "ifsc",
                      "accountType",
                    ].map((k) => (
                      <Field
                        key={k}
                        title={label(k.replace(/([A-Z])/g, " $1"))}
                      >
                        <input
                          value={bank[k] || ""}
                          onChange={(e) =>
                            setBank({ ...bank, [k]: e.target.value })
                          }
                        />
                      </Field>
                    ))}
                  </div>
                  <Btn
                    disabled={action.isPending}
                    onClick={() => perform("bank.save", undefined, bank)}
                  >
                    Submit Sample Details
                  </Btn>
                  <Badge value={state.bank.status} />
                </>
              ) : pathname.includes("pickup-addresses") ? (
                <>
                  <h3>Pickup Address</h3>
                  <div className="demo-address">
                    <strong>Demo Warehouse</strong>
                    <Badge value="active" />
                    <p>
                      Sample Warehouse, Demo Industrial Area
                      <br />
                      New Delhi, Delhi 110001
                      <br />
                      Demo Dispatch Team · 9999999999
                    </p>
                    <Link
                      className="wow-secondary"
                      to="/international/orders/create"
                    >
                      Use for an Order
                    </Link>
                  </div>
                </>
              ) : pathname.includes("label-configuration") ? (
                <>
                  <h3>Label Configuration</h3>
                  <div
                    className={`demo-label-preview ${preferences.format === "A4" ? "demo-label-a4" : ""}`}
                  >
                    {preferences.showLogo && <strong>WOW SHIPPINGS</strong>}
                    <small>DEMO LABEL PREVIEW · {preferences.format}</small>
                    <div className="demo-barcode" />
                    <b>DEMO-DOM-830101</b>
                    <p>
                      Alex Demo
                      <br />
                      24 Sample Avenue, Mumbai 400001
                    </p>
                    {preferences.showPhone && <small>Phone: 9999999999</small>}
                    {preferences.showSku && (
                      <small>SKU: WOW-SKU-101 · Cotton T-shirt</small>
                    )}
                    {preferences.showPrice && (
                      <small>Order value: ₹1,299</small>
                    )}
                  </div>
                  <Field title="Label Size">
                    <select
                      value={preferences.format}
                      onChange={(e) =>
                        setPreferences({
                          ...preferences,
                          format: e.target.value,
                        })
                      }
                    >
                      <option>4x6</option>
                      <option>A4</option>
                    </select>
                  </Field>
                  {["showLogo", "showPrice", "showPhone", "showSku"].map(
                    (k) => (
                      <label className="demo-checkbox" key={k}>
                        <input
                          type="checkbox"
                          checked={!!preferences[k]}
                          onChange={(e) =>
                            setPreferences({
                              ...preferences,
                              [k]: e.target.checked,
                            })
                          }
                        />
                        {label(k.replace("show", "Show "))}
                      </label>
                    ),
                  )}
                  <Btn
                    disabled={action.isPending}
                    onClick={() =>
                      perform("preferences.save", undefined, preferences)
                    }
                  >
                    Save Preferences
                  </Btn>
                </>
              ) : pathname.includes("/kyc") ? (
                <>
                  <div className="demo-success-icon">
                    <CheckCircle2 />
                  </div>
                  <h3>Sample KYC Approved</h3>
                  <p>
                    Domestic demo verification is prefilled so clients can
                    explore the complete order journey.
                  </p>
                  <p className="demo-description">
                    International KYC provides a separate interactive submission
                    and review workflow with placeholder documents.
                  </p>
                  <Link
                    className="wow-primary"
                    to="/settings/international/kyc"
                  >
                    Explore International KYC
                  </Link>
                </>
              ) : pathname.includes("integrations") ? (
                <>
                  <h3>Store Integrations</h3>
                  {state.integrations.map((i: any) => (
                    <div key={i.id} className="demo-integration">
                      <strong>{i.name}</strong>
                      <Badge value={i.status} />
                      <p>
                        Sample Shopify connection · last sync{" "}
                        {new Date(i.lastSyncAt).toLocaleTimeString("en-IN")}
                      </p>
                      <Btn
                        disabled={action.isPending}
                        onClick={() => perform("integration.sync", i.id)}
                      >
                        Simulate Store Sync
                      </Btn>
                    </div>
                  ))}
                  <p className="demo-description">
                    No real store credentials, requests or imports are used.
                  </p>
                </>
              ) : (
                <>
                  <h3>Company Profile</h3>
                  <div className="wow-field-grid">
                    {[
                      "businessName",
                      "name",
                      "email",
                      "contactNumber",
                      "supportEmail",
                      "address",
                      "city",
                      "state",
                      "pincode",
                      "website",
                    ].map((k) => (
                      <Field
                        key={k}
                        title={label(k.replace(/([A-Z])/g, " $1"))}
                      >
                        <input
                          value={profile[k] || ""}
                          onChange={(e) =>
                            setProfile({ ...profile, [k]: e.target.value })
                          }
                        />
                      </Field>
                    ))}
                  </div>
                  <Btn
                    disabled={action.isPending}
                    onClick={() => perform("profile.save", undefined, profile)}
                  >
                    Save Profile
                  </Btn>
                </>
              )}
            </section>
          </div>
        </div>
      );
    return (
      <div className="demo-tool-grid">
        {[
          [
            "/tools/rate-calculator",
            "Shipping Rates",
            "Compare sample domestic courier rates.",
          ],
          [
            "/tools/international-rate-calculator",
            "International Rates",
            "Compare Aramex, DHL and FedEx estimates.",
          ],
          [
            "/tools/order-tracking",
            "Order Tracking",
            "Explore saved shipment events.",
          ],
          [
            "/reports",
            "Reports",
            "Filter and export your sample shipping data.",
          ],
          ["/wallet", "Wallet", "Try sample credits and transactions."],
        ].map(([path, name, description]) => (
          <Link className="demo-card" key={path} to={path}>
            <Package size={24} />
            <h3>{name}</h3>
            <p>{description}</p>
            <ArrowUpRight size={16} />
          </Link>
        ))}
      </div>
    );
  };
  return (
    <div className="demo-workspace">
      <div className="demo-page-heading">
        <div>
          <span className="demo-eyebrow">WOW SHIPPINGS · INTERACTIVE DEMO</span>
          <h1>
            {isCreate ? "Add Domestic Order" : detail ? "Order Details" : title}
          </h1>
        </div>
        <div className="demo-row-actions">
          {pathname.startsWith("/orders") && !isCreate && !detail && (
            <>
              <Link className="wow-secondary" to="/international/orders">
                International Orders
              </Link>
              <Link className="wow-primary" to="/orders/create">
                <Plus size={15} />
                Add Order
              </Link>
            </>
          )}
          <button
            className="demo-reset"
            type="button"
            onClick={() => setModal("reset")}
          >
            <RefreshCw size={14} />
            Reset Samples
          </button>
        </div>
      </div>
      {action.error && (
        <div role="alert" className="wow-notice wow-error">
          {(action.error as Error).message}
        </div>
      )}
      {notice && (
        <div role="status" className="demo-notice">
          {notice}
          <button
            onClick={() => setNotice("")}
            aria-label="Dismiss notification"
          >
            <X size={14} />
          </button>
        </div>
      )}
      <div className="demo-page-body">{body()}</div>
      {modal && (
        <Modal
          title={
            {
              book: "Review Demo Booking",
              cancel: "Cancel Sample Order",
              reattempt: "Schedule Delivery Reattempt",
              credit: "Add Sample Credits",
              ticket: "Create Support Ticket",
              conversation: form.subject || "Support Ticket",
              freeze: "Request Weight Freeze",
              reset: "Restore Sample Workspace",
            }[modal] || "Demo"
          }
          onClose={() => setModal("")}
        >
          {modal === "book" ? (
            <>
              <div className="demo-booking-summary">
                <Truck />
                <strong>{form.courier}</strong>
                <span>{form.orderId}</span>
              </div>
              <p>
                Demo freight: <b>85 sample credits</b>
              </p>
              <p className="demo-description">
                Creates a sample AWB and deducts virtual credits only. No live
                courier, pickup or payment is requested.
              </p>
              <Btn
                disabled={action.isPending}
                onClick={async () => {
                  if (await perform("order.book", form.id)) setModal("");
                }}
              >
                Confirm Demo Booking
              </Btn>
            </>
          ) : modal === "cancel" ? (
            <>
              <p>Cancel {form.orderId}? This changes only its sample status.</p>
              <Btn
                disabled={action.isPending}
                onClick={async () => {
                  if (await perform("order.cancel", form.id)) setModal("");
                }}
              >
                Confirm Cancellation
              </Btn>
            </>
          ) : modal === "reattempt" ? (
            <>
              <Field title="Delivery instructions">
                <textarea
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  placeholder="Customer available after 2 pm"
                />
              </Field>
              <Btn
                disabled={action.isPending}
                onClick={async () => {
                  if (
                    await perform("ndr.reattempt", form.id, { note: reply })
                  ) {
                    setModal("");
                    setReply("");
                  }
                }}
              >
                Schedule Sample Reattempt
              </Btn>
            </>
          ) : modal === "credit" ? (
            <>
              <p className="demo-description">
                These are virtual credits. You will not enter payment details or
                be charged.
              </p>
              <div className="demo-credit-options">
                {[1000, 5000, 10000].map((n) => (
                  <button
                    key={n}
                    className={credit === n ? "active" : ""}
                    onClick={() => setCredit(n)}
                  >
                    {money(n)}
                  </button>
                ))}
              </div>
              <Field title="Sample credit amount">
                <input
                  type="number"
                  min="100"
                  max="100000"
                  value={credit}
                  onChange={(e) => setCredit(Number(e.target.value))}
                />
              </Field>
              <Btn
                disabled={action.isPending}
                onClick={async () => {
                  if (
                    await perform("wallet.topup", undefined, { amount: credit })
                  )
                    setModal("");
                }}
              >
                Add {money(credit)} Sample Credits
              </Btn>
            </>
          ) : modal === "ticket" ? (
            <>
              <Field title="Subject">
                <input
                  value={ticket.subject}
                  onChange={(e) =>
                    setTicket({ ...ticket, subject: e.target.value })
                  }
                />
              </Field>
              <Field title="Category">
                <select
                  value={ticket.category}
                  onChange={(e) =>
                    setTicket({ ...ticket, category: e.target.value })
                  }
                >
                  {["Pickup", "Delivery", "Billing", "General"].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              <Field title="Message">
                <textarea
                  value={ticket.message}
                  onChange={(e) =>
                    setTicket({ ...ticket, message: e.target.value })
                  }
                />
              </Field>
              <Btn
                disabled={action.isPending}
                onClick={async () => {
                  if (await perform("ticket.create", undefined, ticket)) {
                    setModal("");
                    setTicket({ subject: "", category: "Pickup", message: "" });
                  }
                }}
              >
                Submit Sample Ticket
              </Btn>
            </>
          ) : modal === "conversation" ? (
            <>
              <div className="demo-conversation">
                {(
                  state.tickets.find((t: any) => t.id === form.id) || form
                ).messages.map((m: any, i: number) => (
                  <div className={`demo-message ${m.role}`} key={i}>
                    <small>
                      {m.role === "seller" ? "You" : "Demo Support"}
                    </small>
                    <p>{m.text}</p>
                  </div>
                ))}
              </div>
              <Field title="Reply">
                <textarea
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                />
              </Field>
              <div className="demo-row-actions">
                <Btn
                  disabled={action.isPending}
                  onClick={async () => {
                    if (
                      await perform("ticket.reply", form.id, { message: reply })
                    )
                      setReply("");
                  }}
                >
                  Send Reply
                </Btn>
                <Btn
                  secondary
                  disabled={
                    action.isPending ||
                    (state.tickets.find((t: any) => t.id === form.id) || form)
                      .status === "resolved"
                  }
                  onClick={async () => {
                    if (await perform("ticket.resolve", form.id)) setModal("");
                  }}
                >
                  Mark Resolved
                </Btn>
              </div>
            </>
          ) : modal === "freeze" ? (
            <>
              {["sku", "product", "weight"].map((k) => (
                <Field key={k} title={label(k)}>
                  <input
                    value={(freeze as any)[k]}
                    type={k === "weight" ? "number" : "text"}
                    step="any"
                    onChange={(e) =>
                      setFreeze({ ...freeze, [k]: e.target.value })
                    }
                  />
                </Field>
              ))}
              <Btn
                disabled={action.isPending}
                onClick={async () => {
                  if (await perform("freeze.create", undefined, freeze))
                    setModal("");
                }}
              >
                Submit Sample Request
              </Btn>
            </>
          ) : (
            <>
              <p>
                Restore the domestic sample orders, virtual wallet, reports,
                support tickets and settings to their starting data. This shared
                demo account’s other viewers will see the reset too.
              </p>
              <p className="demo-description">
                International orders and compliance submissions are retained.
              </p>
              <Btn
                disabled={action.isPending}
                onClick={async () => {
                  if (await perform("reset")) setModal("");
                }}
              >
                Reset Demo Samples
              </Btn>
            </>
          )}
          {action.error && (
            <p role="alert" className="wow-notice wow-error">
              {(action.error as Error).message}
            </p>
          )}
        </Modal>
      )}
    </div>
  );
}
