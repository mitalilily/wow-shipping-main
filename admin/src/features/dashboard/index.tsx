import { useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, DatePicker, Select, message } from "antd";
import dayjs from "dayjs";
import {
  Package,
  Clock,
  Truck,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Download,
  Wallet,
  Users,
  Zap,
  MapPin,
  Activity,
} from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
} from "recharts";
import { api } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { useUsers } from "@/features/users/queries";
import { formatCurrency, downloadBlob } from "@/lib/utils";

const shipmentStages = [
  {
    key: "all",
    label: "All Shipment",
    icon: Package,
    color: "#18375d",
    statuses: [],
  },
  {
    key: "pickup",
    label: "Pending Pickup",
    icon: Clock,
    color: "#e28a10",
    statuses: ["created", "processing", "booked", "pickup_initiated"],
  },
  {
    key: "transit",
    label: "In-Transit",
    icon: Truck,
    color: "#365b98",
    statuses: ["shipped", "in_transit"],
  },
  {
    key: "out",
    label: "Out For Delivery",
    icon: Truck,
    color: "#0eaaa1",
    statuses: ["out_for_delivery"],
  },
  {
    key: "delivered",
    label: "Delivered",
    icon: CheckCircle2,
    color: "#15ac65",
    statuses: ["delivered"],
  },
  {
    key: "ndr",
    label: "NDR",
    icon: AlertTriangle,
    color: "#f16a27",
    statuses: ["ndr"],
  },
  {
    key: "rto",
    label: "RTO",
    icon: RotateCcw,
    color: "#e94472",
    statuses: ["rto_initiated", "rto_in_transit", "rto_delivered"],
  },
];
function InfoCard({
  title,
  children,
  to,
  action,
}: {
  title: string;
  children: ReactNode;
  to?: string;
  action?: string;
}) {
  return (
    <section className="portal-info-card">
      <h3>{title}</h3>
      {children}
      {to && <Link to={to}>{action}</Link>}
    </section>
  );
}
const line = (label: string, value: ReactNode) => (
  <div className="portal-info-row" key={label}>
    <span>{label}</span>
    <b>{value}</b>
  </div>
);

export default function DashboardPage() {
  const { user } = useAuth();
  const [seller, setSeller] = useState<string>();
  const [staff, setStaff] = useState<string>();
  const [courier, setCourier] = useState("all");
  const [dates, setDates] = useState<[string, string]>([
    dayjs().format("YYYY-MM-DD"),
    dayjs().format("YYYY-MM-DD"),
  ]);
  const { data: sellers } = useUsers({ limit: 500 });
  const query = useQuery({
    queryKey: ["portal-dashboard", seller, staff, dates],
    queryFn: async () =>
      (
        await api.get("/portal/dashboard", {
          params: {
            userId: seller,
            staffId: staff,
            from: dates[0],
            to: dates[1],
          },
        })
      ).data,
    staleTime: 60000,
  });
  const d = query.data;
  const money = (n: unknown) => (n == null ? "—" : formatCurrency(Number(n)));
  const counts: Record<string, number> = d?.stages ?? {};
  const total = Number(d?.total ?? 0);
  const count = (key: string) =>
    key === "all" ? total : Number(counts[key] ?? 0);
  const percent = (n: number) => (total ? Math.round((n / total) * 100) : 0);
  const distribution = [
    { name: "Delivered", value: count("delivered"), color: "#18b76c" },
    { name: "In Transit", value: count("transit"), color: "#193866" },
    { name: "RTO", value: count("rto"), color: "#ee575e" },
    {
      name: "Pending",
      value: Math.max(
        0,
        total - count("delivered") - count("transit") - count("rto"),
      ),
      color: "#efa20d",
    },
  ];
  const courierRows = (d?.couriers ?? []).filter(
    (r: any) => courier === "all" || r.courier === courier,
  );
  const courierStages = shipmentStages
    .slice(1)
    .map((s) => ({
      name: s.label,
      count: courierRows
        .filter((r: any) => r.stage === s.key)
        .reduce((n: number, r: any) => n + Number(r.count), 0),
    }));
  async function exportStage(stage: (typeof shipmentStages)[number]) {
    try {
      const response = await api.get("/portal/shipments/export", {
        params: {
          stage: stage.key,
          from: dates[0],
          to: dates[1],
          userId: seller,
          staffId: staff,
        },
        responseType: "blob",
      });
      downloadBlob(response.data, `WOW-${stage.label}.xlsx`);
    } catch (e: any) {
      message.error(e.message || "Unable to export shipments");
    }
  }
  async function exportRisk() {
    const XLSX = await import("xlsx");
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(
        (d?.risk ?? []).map((r: any) => ({
          Pincode: r.pincode,
          Orders: r.orders,
          RTO: r.rto,
          "RTO %": Math.round((Number(r.rto) / Number(r.orders)) * 100),
        })),
      ),
      "Delivery Zones",
    );
    XLSX.writeFile(workbook, "WOW-delivery-risk-zones.xlsx");
  }
  const pipelineColumns = [
    "Client",
    "Total",
    "Ready",
    "Pickup",
    "Transit",
    "Out",
    "Delivered",
    "RTO",
  ];
  return (
    <div className="portal-dashboard">
      <div className="portal-dashboard-filters">
        <Select
          aria-label="Dashboard user filter"
          allowClear
          showSearch
          optionFilterProp="label"
          placeholder="All Users"
          value={seller}
          onChange={setSeller}
          options={(sellers?.users ?? []).map((u) => ({
            value: u.id,
            label: u.businessName || u.name || u.email || u.id,
          }))}
        />
        <Select
          aria-label="Dashboard staff filter"
          allowClear
          placeholder="All Staff"
          value={staff}
          onChange={setStaff}
          options={(d?.staffOptions ?? []).map((u: any) => ({
            value: u.id,
            label: u.name || u.email,
          }))}
        />
        <DatePicker.RangePicker
          allowClear={false}
          value={[dayjs(dates[0]), dayjs(dates[1])]}
          format="DD MMM YYYY"
          onChange={(value) => {
            if (value?.[0] && value[1])
              setDates([
                value[0].format("YYYY-MM-DD"),
                value[1].format("YYYY-MM-DD"),
              ]);
          }}
        />
      </div>
      {query.isError && (
        <Alert
          type="error"
          message="Unable to load dashboard data"
          action={<Button onClick={() => void query.refetch()}>Retry</Button>}
        />
      )}
      <section className="portal-welcome">
        <div>
          <small>WELCOME BACK</small>
          <h2>Hello, {user?.name || "WOW Shipping"} 👋</h2>
          <p>
            Here's what's happening across your logistics network today.
            <br />
            You have{" "}
            <strong>
              {count("pickup") + count("transit") + count("out")} active orders
            </strong>{" "}
            and{" "}
            <strong style={{ color: "#f28d4e" }}>
              {d?.clients.pending ?? 0} pending client requests.
            </strong>
          </p>
          <div className="portal-welcome-actions">
            <Link to="/orders/create">
              <Package size={15} />
              Book Shipment
            </Link>
            <Link to="/orders?panel=track">
              <Truck size={15} />
              Track Order
            </Link>
          </div>
        </div>
        <div className="portal-welcome-wallet">
          <span>
            Available Wallet Balance{" "}
            <Wallet size={15} className="float-right" />
          </span>
          <strong>{money(d?.wallet)}</strong>
          <div>
            <span>Today's Recharge</span>
            <b>{money(d?.recharge?.amount)}</b>
          </div>
        </div>
      </section>
      <div className="portal-shipment-cards">
        {shipmentStages.map((s) => (
          <section
            className="portal-shipment-card"
            key={s.key}
            style={{ "--stage": s.color } as CSSProperties}
          >
            <span>{s.label}</span>
            <div>
              <strong>{count(s.key).toLocaleString("en-IN")}</strong>
              {s.key !== "all" && <small>{percent(count(s.key))}%</small>}
            </div>
            <button onClick={() => void exportStage(s)}>
              <Download size={10} />
              Download
            </button>
            <span className="stage-icon">
              <s.icon size={18} />
            </span>
          </section>
        ))}
      </div>
      <div className="portal-kpis">
        {[
          {
            label: "Total Orders",
            value: total.toLocaleString("en-IN"),
            icon: Package,
            sub: "Portal orders this period",
          },
          {
            label: "Wallet Balance",
            value: money(d?.wallet),
            icon: Wallet,
            sub: `Recharged ${money(d?.recharge?.amount)} today`,
          },
          {
            label: "Today's Recharge",
            value: money(d?.recharge?.amount),
            icon: Zap,
            sub: `${d?.recharge?.count ?? 0} transactions processed`,
          },
          {
            label: "Active Clients",
            value: d?.clients.active ?? 0,
            icon: Users,
            sub: "Registered clients",
          },
        ].map((k) => (
          <section className="portal-kpi" key={k.label}>
            <div className="portal-kpi-icon">
              <k.icon size={22} />
            </div>
            <span>{k.label}</span>
            <strong>{k.value}</strong>
            <div className="portal-kpi-line">
              <i />
            </div>
            <small>{k.sub}</small>
          </section>
        ))}
      </div>
      <div className="portal-dashboard-charts">
        <section className="portal-chart">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h3>Courier-Wise Count</h3>
              <p>Shipment stage distribution</p>
            </div>
            <Select
              size="small"
              aria-label="Courier chart filter"
              value={courier}
              onChange={setCourier}
              options={[
                { value: "all", label: "All Couriers" },
                ...[
                  ...new Set<string>(
                    (d?.couriers ?? []).map((r: any) => String(r.courier)),
                  ),
                ].map((value) => ({ value, label: value })),
              ]}
              style={{ maxWidth: 140 }}
            />
          </div>
          <div className="portal-chart-body">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={courierStages}>
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 8 }}
                  interval={0}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis hide />
                <Tooltip />
                <Bar dataKey="count" fill="#193866" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
        <section className="portal-chart">
          <h3>Shipment Trends</h3>
          <p>Daily volume · selected period</p>
          <div className="portal-chart-body">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={d?.trends ?? []}>
                <defs>
                  <linearGradient id="wow-volume" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#2865bc" stopOpacity={0.25} />
                    <stop offset="1" stopColor="#2865bc" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="2 4" vertical={false} />
                <XAxis
                  dataKey="date"
                  tickFormatter={(v: string) => dayjs(v).format("DD MMM")}
                  tick={{ fontSize: 9 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis hide />
                <Tooltip
                  labelFormatter={(v: any) => dayjs(v).format("DD MMM YYYY")}
                />
                <Area
                  dataKey="orders"
                  stroke="#2865bc"
                  fill="url(#wow-volume)"
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>
        <section className="portal-chart">
          <h3>Order Status</h3>
          <p>Delivery lifecycle breakdown</p>
          <div className="portal-chart-body flex items-center gap-2">
            <div className="relative w-1/2 h-full">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={
                      total
                        ? distribution
                        : [{ name: "No orders", value: 1, color: "#edf0f4" }]
                    }
                    dataKey="value"
                    innerRadius="70%"
                    outerRadius="95%"
                    stroke="none"
                  >
                    {(total ? distribution : [{ color: "#edf0f4" }]).map(
                      (r, i) => (
                        <Cell key={i} fill={r.color} />
                      ),
                    )}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <strong className="text-xl">{total}</strong>
                <small>Total</small>
              </div>
            </div>
            <div className="flex-1 space-y-3">
              {distribution.map((r) => (
                <div
                  key={r.name}
                  className="flex items-center gap-2 text-[10px]"
                >
                  <i
                    className="h-2 w-2 rounded"
                    style={{ background: r.color }}
                  />
                  <span className="flex-1">{r.name}</span>
                  <b>{percent(r.value)}%</b>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>
      <div className="portal-dashboard-grid">
        <InfoCard
          title="Remittance & Payout"
          to="/cod-remittance"
          action="View Payouts"
        >
          {line("Total COD Amount", money(d?.cod?.total))}
          {line("Pending COD Remittance", money(d?.cod?.pending))}
          {line(
            `Last Payout${d?.lastPayout?.date ? " · " + dayjs(d.lastPayout.date).format("DD MMM") : ""}`,
            d?.lastPayout ? money(d.lastPayout.amount) : "—",
          )}
          {line(
            `Upcoming${d?.upcoming?.date ? " · " + dayjs(d.upcoming.date).format("DD MMM") : ""}`,
            d?.upcoming ? money(d.upcoming.amount) : "—",
          )}
        </InfoCard>
        <InfoCard
          title="Client Insights"
          to="/users-management?tab=not_onboarded"
          action="Review Requests"
        >
          {line("Active Clients", d?.clients.active ?? 0)}
          {line("Pending KYC Requests", d?.clients.kyc ?? 0)}
          {line("Pending Request Clients", d?.clients.pending ?? 0)}
        </InfoCard>
        <InfoCard title="NDR Status">
          {line("Total NDR Orders", d?.ndr?.total ?? count("ndr"))}
          {line("Resolved NDR", d?.ndr?.resolved ?? 0)}
          {line("Pending NDR", d?.ndr?.pending ?? count("ndr"))}
          <div className="portal-kpi-line">
            <i
              style={{
                width: `${d?.ndr?.total ? (d.ndr.resolved / d.ndr.total) * 100 : 0}%`,
              }}
            />
          </div>
          <small>
            {d?.ndr?.resolved ?? 0} of {d?.ndr?.total ?? count("ndr")} resolved
          </small>
        </InfoCard>
        <InfoCard
          title="Tickets & Support"
          to="/support-tickets"
          action="Open Tickets"
        >
          {line("Total Tickets", d?.tickets.total ?? 0)}
          {line("Open Tickets", d?.tickets.open ?? 0)}
          {line("Closed Tickets", d?.tickets.closed ?? 0)}
        </InfoCard>
        <InfoCard title="High-Risk Delivery Zones">
          <div className="flex items-center justify-between -mt-1 mb-3">
            <MapPin size={17} />
            <button
              onClick={() => void exportRisk()}
              className="portal-inline-link"
            >
              Download in Excel ↓
            </button>
          </div>
          <table>
            <thead>
              <tr>
                {["Pincode", "Orders", "RTO", "RTO %"].map((v) => (
                  <th key={v}>{v}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(d?.risk ?? []).slice(0, 5).map((r: any) => (
                <tr key={r.pincode}>
                  <td>{r.pincode}</td>
                  <td>{r.orders}</td>
                  <td>{r.rto}</td>
                  <td>
                    {Math.round((Number(r.rto) / Number(r.orders)) * 100)}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!d?.risk?.length && (
            <p className="portal-empty">No risk zones detected</p>
          )}
        </InfoCard>
        <InfoCard title="Recent Activity">
          {(d?.recent ?? []).map((r: any) => (
            <div className="flex gap-3 mb-5 text-xs" key={r.id}>
              <Activity size={14} className="text-green-500" />
              <div>
                <b>COD remittance {money(r.amount)} paid</b>
                <p className="portal-row-secondary">
                  {r.date
                    ? dayjs(r.date).format("DD MMM YYYY")
                    : "Date unavailable"}
                </p>
              </div>
            </div>
          ))}
          {!d?.recent?.length && (
            <p className="portal-empty">No recent activity</p>
          )}
        </InfoCard>
      </div>
      <section className="portal-info-card">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="!mb-1">Top Clients</h3>
            <small>Order pipeline by client</small>
          </div>
          <Link to="/users-management" className="portal-inline-link">
            View all →
          </Link>
        </div>
        <div className="overflow-auto">
          <table className="mt-4">
            <thead>
              <tr>
                {pipelineColumns.map((v) => (
                  <th key={v}>{v}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(d?.pipeline ?? []).map((r: any) => (
                <tr key={r.id}>
                  <td>
                    <Link to={`/users-management/${r.id}`}>
                      <b>{r.name}</b>
                    </Link>
                    <p className="portal-row-secondary">{r.code}</p>
                  </td>
                  {[
                    "total",
                    "ready",
                    "pickup",
                    "transit",
                    "out",
                    "delivered",
                    "rto",
                  ].map((k) => (
                    <td key={k}>{r[k]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {!d?.pipeline?.length && (
            <p className="portal-empty">No client data available</p>
          )}
        </div>
      </section>
    </div>
  );
}
