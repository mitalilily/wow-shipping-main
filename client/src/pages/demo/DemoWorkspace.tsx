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
import {
  DemoPageControls,
  initialView,
  stageMatches,
  type ViewFilters,
} from "./DemoPageControls";
import {
  SellerSelect,
  dateBounds,
} from "@/components/dashboard/SellerControls";
import { DemoOrderForm } from "./DemoOrderForm";
import { DemoBulkOrder } from "./DemoBulkOrder";
import { DemoRateCard } from "./DemoRateCard";
import { DemoCalculator } from "./DemoCalculator";
import { DemoCompanyProfile } from "./DemoCompanyProfile";
import { SettingsPage } from "@/pages/settings/SettingsPage";
import { supportCategories } from "./supportCategories";
import { settingsCategory } from "@/pages/settings/sellerSettingsGroups";
import { DemoLabelPreferences } from "./DemoLabelPreferences";
import { DemoInvoicePreferences } from "./DemoInvoicePreferences";
import { DemoSettingsExtras, hasDemoSettings } from "./DemoSettingsExtras";
import { OperationsToolsPage } from "@/pages/tools/OperationsToolsPage";
import { DemoPickupAddresses } from "./DemoPickupAddresses";
import { DemoManageUsers } from "./DemoManageUsers";
import { DemoCourierSettings } from "./DemoCourierSettings";
import { DemoAccountSettings } from "./DemoAccountSettings";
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
  paginate = true,
}: {
  columns: { name: ReactNode; cell: (item: any) => ReactNode }[];
  items: any[];
  empty?: string;
  paginate?: boolean;
}) {
  const [current, setCurrent] = useState(1),
    [size, setSize] = useState(15);
  useEffect(() => {
    setCurrent(1);
  }, [items.length]);
  const pageItems = paginate
    ? items.slice((current - 1) * size, current * size)
    : items;
  return (
    <>
      <div className="demo-table-wrap">
        <table className="demo-table">
          <thead>
            <tr>
              {columns.map((c, i) => (
                <th key={i}>{c.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pageItems.map((item, i) => (
              <tr key={item.id || i}>
                {columns.map((c, i) => (
                  <td key={i}>{c.cell(item)}</td>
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
      {paginate && (
        <div className="demo-pagination">
          <span>
            Items per page:{" "}
            <select
              aria-label="Items per page"
              value={size}
              onChange={(e) => {
                setSize(Number(e.target.value));
                setCurrent(1);
              }}
            >
              {[15, 30, 50].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>{" "}
            · {items.length} records
          </span>
          <button
            className="seller-button"
            disabled={current === 1}
            onClick={() => setCurrent((p) => p - 1)}
          >
            Previous
          </button>
          <span>
            {current} / {Math.max(1, Math.ceil(items.length / size))}
          </span>
          <button
            className="seller-button"
            disabled={current * size >= items.length}
            onClick={() => setCurrent((p) => p + 1)}
          >
            Next
          </button>
        </div>
      )}
    </>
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
    [bulkNdr, setBulkNdr] = useState(""),
    [filter, setFilter] = useState("all"),
    [page, setPage] = useState(1),
    [notice, setNotice] = useState(""),
    [modal, setModal] = useState("");
  const [view, setView] = useState<ViewFilters>({
    ...initialView,
    stage:
      new URLSearchParams(search).get("stage") ||
      (pathname.includes("/ndr")
        ? "Unsuccessful Deliveries"
        : pathname.includes("discrepanc")
          ? "New Discrepancies"
          : pathname.includes("freeze")
            ? "Suggested Weight Freeze"
            : pathname === "/wallet"
              ? "Recharge History"
              : pathname === "/billings"
                ? "Invoices"
                : pathname === "/cod-remittance"
                  ? "COD Remitted"
                  : pathname.startsWith("/support")
                    ? "Open"
                    : pathname === "/reports"
                      ? "Download Reports"
                      : pathname.startsWith("/orders")
                        ? "New"
                        : "All"),
  });
  const [pageSize, setPageSize] = useState(15),
    [selected, setSelected] = useState<string[]>([]),
    [subtab, setSubtab] = useState("New");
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
      category: "Select category",
      subcategory: "Select subcategory",
      awbs: "",
      message: "",
    }),
    [reply, setReply] = useState("");
  const [tracked, setTracked] = useState(
      new URLSearchParams(search).get("awb") || "",
    ),
    [trackingResult, setTrackingResult] = useState<any>(null);
  const [profile, setProfile] = useState<any>({}),
    [bank, setBank] = useState<any>({}),
    [preferences, setPreferences] = useState<any>({}),
    [freeze, setFreeze] = useState({
      sku: "WOW-SKU-105",
      product: "Sample product",
      weight: 0.5,
    });
  useEffect(() => {
    const stage = new URLSearchParams(search).get("stage");
    if (new URLSearchParams(search).get("resetSamples") === "true")
      setModal("reset");
    if (stage) setView((v) => ({ ...v, stage }));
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
  if (!initialized.current)
    return (
      <div className="demo-loading" role="status">
        Loading your saved sample settings…
      </div>
    );
  const orders: any[] = state.orders;
  const [dateFrom, dateTo] = dateBounds(view.period, view.custom);
  const updateView = (v: ViewFilters) => {
    setView(v);
    setPage(1);
    setSelected([]);
  };
  const visibleRecords = (list: any[]) =>
    list.filter((item) => {
      const d = String(item.createdAt || item.date || "").slice(0, 10);
      return (
        stageMatches(view.stage, item) &&
        view.shipmentType !== "International" &&
        (!d ||
          view.stage === "Upcoming COD" ||
          (d >= dateFrom && d <= dateTo)) &&
        (view.courier === "All Couriers" ||
          !item.courier ||
          item.courier === view.courier) &&
        (view.payment === "Payment Mode" ||
          view.payment === "Sample Credits" ||
          !item.paymentMode ||
          item.paymentMode === view.payment) &&
        (view.status === "All Statuses" ||
          (view.status === "successful" && !!item.type) ||
          item.status === view.status ||
          item.type === view.status) &&
        (!term ||
          JSON.stringify(item).toLowerCase().includes(term.toLowerCase()))
      );
    });
  const filtered = (list: any[]) =>
    visibleRecords(list).filter(
      (item) =>
        (filter === "all" || item.status === filter) &&
        (!term ||
          JSON.stringify(item).toLowerCase().includes(term.toLowerCase())),
    );
  const title = pathname.startsWith("/orders")
    ? "Orders"
    : pathname.includes("ndr")
      ? "NDR"
      : pathname.includes("discrepanc")
        ? "Weight Discrepancies"
        : pathname.includes("freeze")
          ? "Weight Freeze"
          : pathname === "/wallet"
            ? "Wallet Transactions"
            : pathname === "/cod-remittance"
              ? "COD Remittance"
              : pathname === "/billings"
                ? "Bills"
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
      name: (
        <input
          type="checkbox"
          aria-label="Select all filtered orders"
          checked={
            filtered(orders).length > 0 &&
            filtered(orders).every((o) => selected.includes(o.id))
          }
          onChange={(e) =>
            setSelected(
              e.target.checked ? filtered(orders).map((o) => o.id) : [],
            )
          }
        />
      ),
      cell: (o: any) => (
        <input
          type="checkbox"
          aria-label={`Select ${o.orderId}`}
          checked={selected.includes(o.id)}
          onChange={(e) =>
            setSelected((ids) =>
              e.target.checked
                ? [...ids, o.id]
                : ids.filter((id) => id !== o.id),
            )
          }
        />
      ),
    },
    {
      name: "Order Details",
      cell: (o: any) => (
        <Link className="demo-order-link" to={`/orders/${o.id}`}>
          {o.orderId}
          <small>{date(o.createdAt)}</small>
        </Link>
      ),
    },
    {
      name: "Customer Details",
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
      name: "Product Details",
      cell: (o: any) => (
        <>
          {o.product}
          <small>
            SKU: {o.sku} · Qty: {o.quantity}
          </small>
        </>
      ),
    },
    {
      name: "Package Details",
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
    {
      name: "Pickup Address",
      cell: (o: any) => (
        <>
          {o.pickup?.nickname || "Demo Warehouse"}
          <small>
            {o.pickup?.city || "New Delhi"} · {o.pickup?.pincode || "110001"}
          </small>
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
    if (/pincode-zone|bulk-action|activity-logs/.test(pathname))
      return <OperationsToolsPage />;
    if (pathname.includes("rate-calculator")) return <DemoCalculator />;
    if (pathname.includes("rate-card")) return <DemoRateCard />;
    if (pathname.includes("bulk-upload"))
      return (
        <DemoBulkOrder
          template={blankOrder}
          create={(data) => perform("order.create", undefined, data)}
        />
      );
    if (pathname === "/settings") return <SettingsPage />;
    if (isCreate)
      return (
        <DemoOrderForm
          form={form}
          setForm={setForm}
          pending={action.isPending}
          save={async (draft, ship) => {
            const editId = pathname.match(/^\/orders\/([^/]+)\/edit$/)?.[1];
            const result = await perform(
              editId ? "order.edit" : "order.create",
              editId,
              {
                ...form,
                draft,
              },
            );
            if (!result) return;
            if (ship) {
              setForm(result.result);
              setModal("book");
            } else navigate(`/orders/${result.result.id}`);
          }}
        />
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
      const list = filtered(orders)
        .filter(() => view.stage !== "New" || subtab === "New")
        .filter((o) =>
          pathname.includes("/draft") ? o.status === "draft" : true,
        );
      const items = list.slice((page - 1) * pageSize, page * pageSize);
      return (
        <>
          <DemoPageControls
            path={pathname}
            state={state}
            view={view}
            setView={updateView}
            onReset={() => updateView({ ...initialView, stage: view.stage })}
            onRange={(custom) => updateView({ ...view, custom })}
            beforeFilters={
              view.stage === "New" ? (
                <div className="seller-subtabs">
                  {["New", "Duplicate Orders", "On Hold"].map((t) => (
                    <button
                      key={t}
                      className={subtab === t ? "active" : ""}
                      onClick={() => {
                        setSubtab(t);
                        setPage(1);
                      }}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              ) : undefined
            }
            extra={
              <div className="demo-row-actions">
                <button
                  className="seller-button"
                  aria-label="Export Orders"
                  onClick={() => csv("WOW-demo-orders.csv", list)}
                >
                  <Download size={16} />
                </button>
                <SellerSelect
                  label="Bulk Action"
                  disabled={!selected.length}
                  value="Select Bulk Action"
                  options={[
                    "Select Bulk Action",
                    "Ship Orders",
                    "Download Labels",
                    "Export Selected",
                  ]}
                  onChange={async (v) => {
                    if (!selected.length) {
                      setNotice("Select one or more orders first.");
                      return;
                    }
                    if (v === "Ship Orders") setModal("bulkbook");
                    if (v === "Export Selected")
                      csv(
                        "WOW-selected-orders.csv",
                        orders.filter((o) => selected.includes(o.id)),
                      );
                    if (v === "Download Labels") {
                      const booked = orders.filter(
                        (o) => selected.includes(o.id) && o.awb,
                      );
                      if (!booked.length)
                        setNotice(
                          "Selected orders need a demo booking before labels can be downloaded.",
                        );
                      if (booked.length) {
                        try {
                          const { data } = await api.post(
                            "/demo/workspace/documents",
                            {
                              kind: "label",
                              orderIds: booked.map((o) => o.id),
                            },
                            { responseType: "blob" },
                          );
                          const url = URL.createObjectURL(data),
                            a = document.createElement("a");
                          a.href = url;
                          a.download = "WOW-DEMO-labels.pdf";
                          a.click();
                          setTimeout(() => URL.revokeObjectURL(url), 1000);
                        } catch (error) {
                          setNotice((error as Error).message);
                        }
                      }
                    }
                  }}
                />
              </div>
            }
          />
          <p className="seller-count">
            {list.length} Orders for {view.period}
          </p>
          <Table columns={orderColumns} items={items} paginate={false} />
          <div className="demo-pagination">
            <span>
              Items per page:{" "}
              <select
                aria-label="Items per page"
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
              >
                {[15, 30, 50].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>{" "}
              · {list.length} orders
            </span>
            <Btn
              secondary
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous
            </Btn>
            <span>
              {page} / {Math.max(1, Math.ceil(list.length / pageSize))}
            </span>
            <Btn
              secondary
              disabled={page * pageSize >= list.length}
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
          <div className="seller-ndr-notice">
            <p>
              Action needed: orders require seller inputs, some might require
              urgent action.
            </p>
            <Btn secondary onClick={() => setModal("bulkndr")}>
              Upload Bulk NDR
            </Btn>
          </div>
          <Table
            items={filtered(
              orders
                .filter((o) =>
                  view.stage === "Delivered"
                    ? o.status === "delivered"
                    : view.stage === "RTO"
                      ? o.status.startsWith("rto")
                      : o.status === "ndr",
                )
                .filter(
                  () =>
                    (!view.reasons?.length ||
                      view.reasons.includes("Customer Not Available")) &&
                    view.inputRequired !== "No" &&
                    view.criticalRequired !== "Yes",
                ),
            )}
            columns={[
              {
                name: "Delivery Attempt Details",
                cell: () => (
                  <>
                    1st Attempt<small>Customer unavailable</small>
                  </>
                ),
              },
              orderColumns[1],
              orderColumns[2],
              {
                name: "Delivery Address",
                cell: (o) => (
                  <>
                    {o.address}
                    <small>
                      {o.city} · {o.pincode}
                    </small>
                  </>
                ),
              },
              {
                name: "Shipment Details",
                cell: (o) => (
                  <>
                    {o.courier}
                    <small>{o.awb}</small>
                  </>
                ),
              },
              {
                name: "Last Action By",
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
            items={visibleRecords(state.discrepancies)}
            columns={[
              {
                name: "Discrepancy Details",
                cell: (d) => (
                  <>
                    {d.awb}
                    <small>{d.product}</small>
                  </>
                ),
              },
              { name: "Product Details", cell: (d) => d.product },
              { name: "Applied Weight", cell: (d) => `${d.declaredWeight} kg` },
              { name: "Courier Weight", cell: (d) => `${d.chargedWeight} kg` },
              { name: "Charged Weight", cell: (d) => `${d.chargedWeight} kg` },
              {
                name: "Excess Weight & Charge",
                cell: (d) => (
                  <>
                    {(d.chargedWeight - d.declaredWeight).toFixed(2)} kg
                    <small>{money(d.difference)}</small>
                  </>
                ),
              },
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
            items={visibleRecords(state.freezes).sort(
              (a, b) =>
                (view.sort === "Newest First" ? -1 : 1) *
                a.createdAt.localeCompare(b.createdAt),
            )}
            columns={[
              { name: "Product ID", cell: (f) => f.sku },
              { name: "Product Name", cell: (f) => f.product },
              { name: "Channel", cell: () => "Custom" },
              { name: "Suggested Weight", cell: (f) => `${f.weight} kg` },
              { name: "Status", cell: (f) => <Badge value={f.status} /> },
              { name: "Requested", cell: (f) => date(f.createdAt) },
            ]}
          />
        </>
      );
    if (pathname === "/wallet")
      return (
        <>
          <Table
            items={visibleRecords(state.transactions)}
            columns={[
              {
                name: "Transaction ID",
                cell: (t) => <>{t.id.slice(0, 8)}</>,
              },
              { name: "Transaction Date", cell: (t) => date(t.createdAt) },
              { name: "Status", cell: () => <Badge value="success" /> },
              { name: "Payment Mode", cell: () => "Sample Credits" },
              { name: "Description", cell: (t) => t.description },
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
        items = visibleRecords(cod ? state.remittances : state.invoices);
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
                name: cod ? "CRF" : "Invoice ID",
                cell: (i) => <strong>{i.number}</strong>,
              },
              { name: "Date", cell: (i) => date(i.date) },
              ...(cod
                ? [
                    { name: "UTR", cell: () => "DEMO-UTR" },
                    {
                      name: "COD Available",
                      cell: (i: any) => money(i.amount),
                    },
                    { name: "Deductions", cell: () => money(0) },
                  ]
                : [{ name: "Service Type", cell: () => "Shipping Charges" }]),
              {
                name: cod ? "Remitted Amount" : "Total Amount (₹)",
                cell: (i) => money(i.amount),
              },
              ...(cod
                ? [{ name: "Remittance Method", cell: () => "Sample Bank" }]
                : []),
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
    if (pathname.startsWith("/support"))
      return (
        <>
          <Table
            items={visibleRecords(state.tickets)
              .filter(
                (t) =>
                  (!view.subcategory ||
                    view.subcategory === "Choose Subcategory" ||
                    (t.subcategory || t.category) === view.subcategory) &&
                  view.raisedBy !== "Buyer",
              )
              .sort(
                (a, b) =>
                  Date.parse(
                    view.sort === "Most Recently Updated"
                      ? b.messages[b.messages.length - 1]?.at || b.createdAt
                      : b.createdAt,
                  ) -
                  Date.parse(
                    view.sort === "Most Recently Updated"
                      ? a.messages[a.messages.length - 1]?.at || a.createdAt
                      : a.createdAt,
                  ),
              )}
            columns={[
              {
                name: "Ticket ID",
                cell: (t) => (
                  <>
                    <strong>{t.subject}</strong>
                    <small>
                      #{t.id.slice(0, 8)} · {date(t.createdAt)}
                    </small>
                  </>
                ),
              },
              { name: "AWB(s)", cell: (t) => t.awbs || "DEMO-DOM-830104" },
              { name: "Subcategory", cell: (t) => t.subcategory || t.category },
              {
                name: "Ticket Status",
                cell: (t) => <Badge value={t.status} />,
              },
              {
                name: "Resolution Due By",
                cell: (t) =>
                  date(
                    new Date(
                      Date.parse(t.createdAt) + 3 * 86400000,
                    ).toISOString(),
                  ),
              },
              {
                name: "Last Updated",
                cell: (t) =>
                  date(t.messages[t.messages.length - 1]?.at || t.createdAt),
              },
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
        <>
          <div className="seller-settings-breadcrumb">
            <Link to="/settings">Settings</Link>
            <span>&rsaquo;</span>
            {settingsCategory(pathname).title}
            <span>&rsaquo;</span>
            <strong>
              {
                settingsCategory(pathname).items.find(
                  (i) => i.href === pathname,
                )?.title
              }
            </strong>
          </div>
          <div className="demo-settings-layout">
            <nav>
              <h3>{settingsCategory(pathname).title.toUpperCase()}</h3>
              {settingsCategory(pathname).items.map((item) => (
                <Link
                  key={item.href}
                  className={pathname === item.href ? "active" : ""}
                  to={item.href}
                >
                  {item.title}
                </Link>
              ))}
            </nav>
            <div className="demo-pane-scroll">
              <section className="demo-card">
                {pathname.includes("company-profile") ? (
                  <DemoCompanyProfile
                    profile={profile}
                    setProfile={setProfile}
                    pending={action.isPending}
                    save={() => perform("profile.save", undefined, profile)}
                  />
                ) : pathname.includes("pickup-addresses") ? (
                  <DemoPickupAddresses />
                ) : pathname.includes("user-management") ||
                  pathname.includes("api-integration") ? (
                  <DemoManageUsers
                    apiUsers={pathname.includes("api-integration")}
                  />
                ) : /courier-priority|courier-selection|courier-rules|courier-activity-logs|courier-auto-assignment|pincode-block-list/.test(
                    pathname,
                  ) ? (
                  <DemoCourierSettings section={pathname.split("/").pop()!} />
                ) : pathname.includes("label-configuration") ? (
                  <DemoLabelPreferences
                    values={preferences}
                    setValues={setPreferences}
                    pending={action.isPending}
                    save={() =>
                      perform("preferences.save", undefined, preferences)
                    }
                  />
                ) : pathname.includes("invoice-preferences") ? (
                  <DemoInvoicePreferences
                    values={preferences.invoice}
                    profile={profile}
                    onSave={(invoice) =>
                      perform("preferences.save", undefined, {
                        ...preferences,
                        invoice,
                      })
                    }
                  />
                ) : /billing-preferences|bank-details|change-password|notifications|webhooks/.test(
                    pathname,
                  ) ? (
                  <DemoAccountSettings
                    section={pathname.split("/").pop()!}
                    profile={profile}
                    bank={bank}
                    onBankSave={(value) =>
                      perform("bank.save", undefined, value)
                    }
                  />
                ) : hasDemoSettings(pathname.split("/").pop() || "") ? (
                  <DemoSettingsExtras
                    key={pathname}
                    section={pathname.split("/").pop() || ""}
                  />
                ) : pathname.includes("bank-details") ? (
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
                      International KYC provides a separate interactive
                      submission and review workflow with placeholder documents.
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
                      onClick={() =>
                        perform("profile.save", undefined, profile)
                      }
                    >
                      Save Profile
                    </Btn>
                  </>
                )}
              </section>
            </div>
          </div>
        </>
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
    <div
      className={`demo-workspace ${pathname === "/orders" ? "demo-orders-list" : ""}`}
    >
      {!pathname.startsWith("/settings") &&
        !/pincode-zone|bulk-action|activity-logs/.test(pathname) && (
          <div className="demo-page-heading">
            <div>
              <span className="demo-eyebrow">
                WOW SHIPPINGS · INTERACTIVE DEMO
              </span>
              <h1>
                {isCreate ? "Add Order" : detail ? "Order Details" : title}
              </h1>
              {pathname.startsWith("/orders") && !isCreate && !detail && (
                <SellerSelect
                  label="Order type"
                  value="Domestic"
                  options={["Domestic", "International"]}
                  onChange={(v) => {
                    if (v === "International")
                      navigate("/international/orders");
                  }}
                />
              )}
            </div>
            {!isCreate &&
              !detail &&
              !pathname.startsWith("/settings") &&
              !pathname.includes("rate-") &&
              pathname !== "/reports" &&
              !pathname.startsWith("/support") && (
                <label className="demo-search seller-page-search">
                  <Search size={15} />
                  <input
                    aria-label="Search page records"
                    placeholder={
                      pathname.startsWith("/support")
                        ? "Search by Ticket ID, AWB, Pickup ID"
                        : "Search for Order ID, AWB, name"
                    }
                    value={term}
                    onChange={(e) => {
                      setTerm(e.target.value);
                      setPage(1);
                    }}
                  />
                </label>
              )}
            <div className="demo-row-actions">
              {pathname === "/wallet" && (
                <>
                  <Btn onClick={() => setModal("credit")}>Recharge Wallet</Btn>
                  <Btn
                    secondary
                    onClick={() =>
                      csv(
                        "WOW-demo-transactions.csv",
                        visibleRecords(state.transactions),
                      )
                    }
                  >
                    <Download size={15} />
                  </Btn>
                </>
              )}
              {pathname.includes("/ndr") && (
                <Btn
                  secondary
                  onClick={() =>
                    csv(
                      "WOW-demo-NDR.csv",
                      filtered(orders.filter((o) => o.status === "ndr")),
                    )
                  }
                >
                  Download NDR Reports
                </Btn>
              )}
              {pathname.startsWith("/support") && (
                <Btn onClick={() => setModal("ticket")}>Create Ticket</Btn>
              )}
              {pathname.startsWith("/orders") && !isCreate && !detail && (
                <>
                  <Link className="wow-primary" to="/orders/create">
                    <Plus size={15} />
                    Add Order
                  </Link>
                </>
              )}
              <button
                className="demo-reset sr-only"
                type="button"
                onClick={() => setModal("reset")}
              >
                <RefreshCw size={14} />
                Reset Samples
              </button>
            </div>
          </div>
        )}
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
      {!pathname.startsWith("/orders") && pathname !== "/reports" && (
        <DemoPageControls
          path={pathname}
          state={state}
          beforeTabs={
            pathname.startsWith("/support") ? (
              <label className="demo-search seller-support-search">
                <Search size={15} />
                <input
                  aria-label="Search page records"
                  placeholder="Search by Ticket ID, AWB, Pickup ID"
                  value={term}
                  onChange={(e) => {
                    setTerm(e.target.value);
                    setPage(1);
                  }}
                />
              </label>
            ) : undefined
          }
          view={view}
          setView={updateView}
          onReset={() => updateView({ ...initialView, stage: view.stage })}
          onRange={(custom) => updateView({ ...view, custom })}
        />
      )}
      <div className="demo-page-body">{body()}</div>
      {modal && (
        <Modal
          title={
            {
              book: "Review Demo Booking",
              bulkbook: "Review Demo Bulk Booking",
              cancel: "Cancel Sample Order",
              reattempt: "Schedule Delivery Reattempt",
              bulkndr: "Upload Bulk NDR",
              credit: "Add Sample Credits",
              ticket: "Create Ticket",
              conversation: form.subject || "Support Ticket",
              freeze: "Request Weight Freeze",
              reset: "Restore Sample Workspace",
            }[modal] || "Demo"
          }
          onClose={() => setModal("")}
        >
          {modal === "bulkndr" ? (
            <>
              <p>Apply reattempt instructions to up to 500 sample AWBs.</p>
              <Btn
                secondary
                onClick={() =>
                  csv("WOW-NDR-template.csv", [
                    {
                      AWB:
                        orders.find((o) => o.status === "ndr")?.awb ||
                        "DEMO-AWB",
                      Instructions: "Customer available after 2 pm",
                    },
                  ])
                }
              >
                Download Sample File
              </Btn>
              <Field title="Upload CSV or Excel">
                <input
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    try {
                      const xlsx = await import("xlsx"),
                        book = xlsx.read(await file.arrayBuffer(), {
                          type: "array",
                        });
                      setBulkNdr(
                        xlsx.utils.sheet_to_csv(
                          book.Sheets[book.SheetNames[0]],
                        ),
                      );
                    } catch {
                      setNotice("Choose a valid sample CSV or Excel file.");
                    }
                  }}
                />
              </Field>
              <Field title="AWBs and instructions">
                <textarea
                  rows={7}
                  placeholder="AWB,Instructions"
                  value={bulkNdr}
                  onChange={(e) => setBulkNdr(e.target.value)}
                />
              </Field>
              <Btn
                disabled={action.isPending}
                onClick={async () => {
                  if (!bulkNdr.trim()) {
                    setNotice("Enter between 1 and 500 AWBs.");
                    return;
                  }
                  const xlsx = await import("xlsx"),
                    book = xlsx.read(bulkNdr, { type: "string", raw: true });
                  const rows = xlsx.utils
                    .sheet_to_json<string[]>(book.Sheets[book.SheetNames[0]], {
                      header: 1,
                      defval: "",
                    })
                    .filter(
                      (row) =>
                        String(row[0] || "").trim() &&
                        !/^AWB$/i.test(String(row[0]).trim()),
                    );
                  if (!rows.length || rows.length > 500) {
                    setNotice("Enter between 1 and 500 AWBs.");
                    return;
                  }
                  const matched = rows.map((line) => {
                    const [rawAwb, ...note] = line;
                    const awb = String(rawAwb || "");
                    return {
                      o: orders.find(
                        (o) => o.awb === awb.trim() && o.status === "ndr",
                      ),
                      note: note.join(",").trim(),
                    };
                  });
                  if (matched.some((r) => !r.o)) {
                    setNotice("Every AWB must belong to an open sample NDR.");
                    return;
                  }
                  for (const r of matched) {
                    if (
                      !(await perform("ndr.reattempt", r.o.id, {
                        note: r.note,
                      }))
                    )
                      return;
                  }
                  setBulkNdr("");
                  setModal("");
                }}
              >
                Upload
              </Btn>
            </>
          ) : modal === "bulkbook" ? (
            <>
              <p>
                {selected.length} selected orders. Only unbooked sample orders
                will be booked, using 85 virtual credits each.
              </p>
              <p className="seller-live-disabled">
                Live courier booking is disabled. This creates sample AWBs only.
              </p>
              <Btn
                disabled={action.isPending}
                onClick={async () => {
                  for (const o of orders.filter(
                    (o) =>
                      selected.includes(o.id) &&
                      ["draft", "ready"].includes(o.status),
                  )) {
                    if (!(await perform("order.book", o.id))) return;
                  }
                  setModal("");
                  setSelected([]);
                }}
              >
                Confirm Demo Bulk Booking
              </Btn>
            </>
          ) : modal === "book" ? (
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
                  if (await perform("order.book", form.id)) {
                    setModal("");
                    if (isCreate) navigate(`/orders/${form.id}`);
                  }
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
              <p>Create a ticket by entering the following details</p>
              <Field title="Select Category">
                <SellerSelect
                  label="Select category"
                  value={ticket.category}
                  options={[
                    "Select category",
                    ...Object.keys(supportCategories),
                  ]}
                  onChange={(category) =>
                    setTicket({
                      ...ticket,
                      category,
                      subcategory: "Select subcategory",
                    })
                  }
                />
              </Field>
              <Field title="Select Subcategory">
                <SellerSelect
                  label="Select subcategory"
                  value={ticket.subcategory}
                  options={[
                    "Select subcategory",
                    ...(supportCategories[ticket.category] || []),
                  ]}
                  onChange={(subcategory) =>
                    setTicket({ ...ticket, subcategory })
                  }
                />
              </Field>
              <Field title="Enter your AWB(s)">
                <textarea
                  placeholder="For e.g: DEMO-DOM-830104"
                  value={ticket.awbs}
                  onChange={(e) =>
                    setTicket({ ...ticket, awbs: e.target.value })
                  }
                />
              </Field>
              <Btn
                disabled={
                  action.isPending ||
                  !supportCategories[ticket.category]?.includes(
                    ticket.subcategory,
                  ) ||
                  !ticket.awbs.trim()
                }
                onClick={async () => {
                  if (
                    await perform("ticket.create", undefined, {
                      ...ticket,
                      subject: ticket.subcategory,
                      message: `${ticket.subcategory}: ${ticket.awbs}`,
                    })
                  ) {
                    setModal("");
                    setTicket({
                      subject: "",
                      category: "Select category",
                      subcategory: "Select subcategory",
                      awbs: "",
                      message: "",
                    });
                  }
                }}
              >
                Create Ticket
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
