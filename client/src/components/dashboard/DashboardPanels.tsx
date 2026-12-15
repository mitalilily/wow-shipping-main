import { Fragment, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import dayjs from "dayjs";
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { BarChart3, ChevronRight } from "lucide-react";
import type { SellerDashboardData } from "@/lib/dashboardApi";
type Props = {
  tab: string;
  rows: any[];
  workspace: any;
  summary?: SellerDashboardData;
  demo: boolean;
  from: string;
  to: string;
  previous: number;
};
const statuses = [
  "Ready To Ship",
  "Pickup Pending",
  "In Transit",
  "Delivered",
  "NDR",
  "RTO",
  "Other Statuses",
];
function stage(o: any) {
  return ["ready", "draft", "ready_to_ship"].includes(o.status)
    ? "Ready To Ship"
    : ["booked", "processing", "pickup_initiated"].includes(o.status)
      ? "Pickup Pending"
      : ["picked_up", "in_transit", "out_for_delivery"].includes(o.status)
        ? "In Transit"
        : o.status === "delivered"
          ? "Delivered"
          : o.status === "ndr"
            ? "NDR"
            : o.status.startsWith("rto")
              ? "RTO"
              : "Other Statuses";
}
function Empty() {
  return (
    <div className="seller-empty">
      <BarChart3 />
      <h3>No Data Available!</h3>
      <p>Adjust or clear filters to find relevant results.</p>
    </div>
  );
}
function Panel({
  title,
  children,
  actions,
}: {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className="seller-card seller-performance">
      <div className="seller-section-heading">
        <h2>{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}
function Cards({ items }: { items: [string, ReactNode][] }) {
  return (
    <div className="seller-analysis-cards">
      {items.map(([k, v]) => (
        <div key={k}>
          <span>{k}</span>
          <strong>{v}</strong>
        </div>
      ))}
    </div>
  );
}
function Breakdown({
  title,
  items,
  percent = false,
  controls,
}: {
  title: string;
  items: { name: string; value: number }[];
  percent?: boolean;
  controls?: ReactNode;
}) {
  const [table, setTable] = useState(false);
  return (
    <Panel
      title={title}
      actions={
        <div className="seller-subtabs">
          <button
            className={!table ? "active" : ""}
            onClick={() => setTable(false)}
          >
            Graph
          </button>
          <button
            className={table ? "active" : ""}
            onClick={() => setTable(true)}
          >
            Table
          </button>
        </div>
      }
    >
      {controls}
      {!items.length ? (
        <Empty />
      ) : table ? (
        <div className="demo-table-wrap">
          <table className="demo-table">
            <thead>
              <tr>
                <th>
                  {title.includes("Courier")
                    ? "Courier"
                    : title.includes("Zone")
                      ? "Zone"
                      : "Category"}
                </th>
                <th>{percent ? "Performance" : "Shipments"}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.name}>
                  <td>{i.name}</td>
                  <td>
                    {i.value}
                    {percent ? "%" : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="seller-analysis-chart">
          <ResponsiveContainer width="100%" height={255}>
            <BarChart data={items}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="name" fontSize={12} />
              <YAxis fontSize={12} allowDecimals={percent} />
              <Tooltip />
              <Bar
                dataKey="value"
                name={percent ? "Performance (%)" : "Shipments"}
                fill="#1e3a6e"
                radius={[3, 3, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Panel>
  );
}
export function DashboardPanels({
  tab,
  rows,
  workspace,
  summary,
  demo,
  from,
  to,
  previous,
}: Props) {
  const [metric, setMetric] = useState("Total Shipments"),
    [payment, setPayment] = useState("Overall"),
    [expanded, setExpanded] = useState<string[]>([]),
    [courierMetric, setCourierMetric] = useState("Delivery Rate"),
    [pickupWindow, setPickupWindow] = useState("Within 48 hrs");
  const total = demo ? rows.length : summary?.kpis.totalOrders.current || 0;
  const count = (name: string, list = rows) =>
    demo
      ? list.filter((o) => stage(o) === name).length
      : name === "In Transit"
        ? summary?.pipeline.inTransit || 0
        : name === "Ready To Ship"
          ? summary?.pipeline.created || 0
          : name === "Pickup Pending"
            ? summary?.pipeline.processing || 0
            : name === "NDR"
              ? summary?.pipeline.ndr || 0
              : name === "RTO"
                ? summary?.pipeline.rto || 0
                : name === "Delivered"
                  ? Math.round(
                      (total * (summary?.kpis.deliveryRate.current || 0)) / 100,
                    )
                  : 0;
  const pct = (a: number, b: number) =>
    b ? `${((a / b) * 100).toFixed(2).replace(/\.00$/, "")}%` : "NA";
  const delivered = count("Delivered"),
    ndr = count("NDR"),
    rto = count("RTO"),
    attempted = delivered + ndr + rto;
  const picked = rows.filter((o) =>
    (o.history || []).some((h: any) => /picked.up/i.test(h.title)),
  );
  const pickupHours = (o: any) => {
    const first = o.history?.find((h: any) => /picked.up/i.test(h.title));
    return first
      ? (Date.parse(first.at) - Date.parse(o.createdAt)) / 3600000
      : Infinity;
  };
  const within24 = picked.filter((o) => pickupHours(o) <= 24).length,
    within48 = picked.filter(
      (o) => pickupHours(o) > 24 && pickupHours(o) <= 48,
    ).length;
  const pickups: [string, ReactNode][] = [
    ["Within 24 hours", pct(within24, picked.length)],
    ["Within 24 - 48 hrs", pct(within48, picked.length)],
    [
      "Beyond 48 hours",
      pct(picked.length - within24 - within48, picked.length),
    ],
  ];
  const deliveries: [string, ReactNode][] = [
    ["Delivered Shipments", pct(delivered, attempted)],
    [
      "First Attempt Delivery",
      pct(
        rows.filter(
          (o) =>
            o.status === "delivered" &&
            !o.history?.some((h: any) =>
              /unsuccessful|ndr|reattempt/i.test(h.title),
            ),
        ).length,
        delivered,
      ),
    ],
    ["Delivery Attempted within EDD", "NA"],
  ];
  const days = Math.max(
    1,
    Math.min(92, dayjs(to).diff(dayjs(from), "day") + 1),
  );
  const chart = Array.from({ length: days }, (_, i) => {
    const date = dayjs(from).add(i, "day").format("YYYY-MM-DD"),
      list = rows.filter(
        (o) =>
          o.createdAt.slice(0, 10) === date &&
          (metric === "Total Shipments" || stage(o) === metric),
      );
    return {
      date: dayjs(date).format("DD MMM"),
      COD: list.filter((o) => o.paymentMode === "COD").length,
      Prepaid: list.filter((o) => o.paymentMode === "Prepaid").length,
    };
  });
  const courierNames = [...new Set(rows.map((o) => o.courier))].filter(Boolean);
  const courierItems = demo
    ? courierNames
        .map((name) => ({
          name,
          value: rows.filter((o) => o.courier === name).length,
        }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 3)
    : summary?.courierScorecard
        .slice(0, 3)
        .map((c) => ({ name: c.courier, value: c.totalOrders })) || [];
  const zoneItems = ["A", "B", "C", "D", "E"].map((z) => ({
    name: `Zone ${z}`,
    value: rows.filter(
      (o) =>
        (o.city === "New Delhi"
          ? "A"
          : ["Mumbai", "Bengaluru", "Chennai"].includes(o.city)
            ? "C"
            : "D") === z,
    ).length,
  }));
  const statusCards = (
    <div className="seller-shipment-cards">
      {statuses.map((name) => (
        <Link
          key={name}
          to={`/orders?stage=${encodeURIComponent(name === "Other Statuses" ? "All" : name)}`}
        >
          <div>
            <span>{name}</span>
            <strong>{count(name)}</strong>
          </div>
          <svg width="74" height="26" viewBox="0 0 74 26" aria-hidden="true">
            <polyline
              points={Array.from({ length: 7 }, (_, i) => {
                const day = dayjs(to)
                    .subtract(6 - i, "day")
                    .format("YYYY-MM-DD"),
                  n = rows.filter(
                    (o) =>
                      o.createdAt.slice(0, 10) === day && stage(o) === name,
                  ).length;
                return `${i * 12},${24 - Math.min(22, n * 6)}`;
              }).join(" ")}
              fill="none"
              stroke="#1e3a6e"
              strokeWidth="1"
            />
          </svg>
        </Link>
      ))}
    </div>
  );
  const shipment = (
    <Panel title="Shipment Overview">
      <p className="seller-total-shipments">
        Total Shipments: <strong>{total}</strong>{" "}
        <span>
          {total - previous >= 0 ? "+" : ""}
          {total - previous}
        </span>
      </p>
      {total ? statusCards : <Empty />}
    </Panel>
  );
  const deliveryMetrics = (name: string) =>
    courierNames
      .map((c) => {
        const list = rows.filter((o) => o.courier === c),
          den = list.filter((o) =>
            ["Delivered", "NDR", "RTO"].includes(stage(o)),
          ).length;
        return {
          name: c,
          value: den
            ? Math.round(
                (list.filter(
                  (o) =>
                    stage(o) ===
                    (name === "NDR"
                      ? "NDR"
                      : name === "RTO"
                        ? "RTO"
                        : "Delivered"),
                ).length /
                  den) *
                  10000,
              ) / 100
            : 0,
        };
      })
      .slice(0, 3);
  if (tab === "Performance Overview")
    return (
      <>
        {shipment}
        <Panel title="Pickup Performance">
          {total ? <Cards items={pickups} /> : <Empty />}
        </Panel>
        <Panel title="Delivery Performance">
          {total ? <Cards items={deliveries} /> : <Empty />}
        </Panel>
        <Panel title="SLA Adherence">
          <Empty />
        </Panel>
        <Panel title="NDR Delivery Report">
          <Cards
            items={[
              ["NDR Shipments", ndr],
              [
                "NDR Shipments Delivered",
                rows.filter(
                  (o) =>
                    o.status === "delivered" &&
                    o.history?.some((h: any) =>
                      /unsuccessful|ndr/i.test(h.title),
                    ),
                ).length,
              ],
            ]}
          />
          <h3>NDR Reasons Breakdown</h3>
          {ndr ? (
            <p>Customer unavailable · {ndr} sample shipments</p>
          ) : (
            <Empty />
          )}
        </Panel>
        <Panel title="Weight Discrepancies">
          <Cards
            items={[
              ["Total Discrepancies", workspace?.discrepancies.length || 0],
              [
                "Open Discrepancies",
                workspace?.discrepancies.filter((d: any) => d.status === "open")
                  .length || 0,
              ],
              [
                "Closed Discrepancies",
                workspace?.discrepancies.filter(
                  (d: any) => d.status === "accepted",
                ).length || 0,
              ],
              [
                "Excess Charge",
                `₹${workspace?.discrepancies.reduce((n: number, d: any) => n + d.difference, 0) || 0}`,
              ],
            ]}
          />
        </Panel>
        <Panel title="COD Remittance">
          <Cards
            items={[
              [
                "COD Remitted",
                `₹${workspace?.remittances.filter((r: any) => r.status === "remitted").reduce((n: number, r: any) => n + r.amount, 0) || 0}`,
              ],
              [
                "Upcoming COD",
                `₹${workspace?.remittances.filter((r: any) => r.status === "pending").reduce((n: number, r: any) => n + r.amount, 0) || summary?.codPending.amount || 0}`,
              ],
            ]}
          />
          <Link className="seller-button" to="/cod-remittance">
            View Details
          </Link>
        </Panel>
      </>
    );
  if (tab === "Shipments")
    return (
      <>
        <Panel title="Shipment Overview">
          <div className="seller-shipment-selector">
            {["Total Shipments", ...statuses].map((s) => (
              <button
                key={s}
                className={s === metric ? "active" : ""}
                onClick={() => setMetric(s)}
              >
                <span>{s}</span>
                <strong>{s === "Total Shipments" ? total : count(s)}</strong>
              </button>
            ))}
          </div>
          <div className="seller-subtabs">
            {["Overall", "COD", "Prepaid"].map((p) => (
              <button
                key={p}
                className={payment === p ? "active" : ""}
                onClick={() => setPayment(p)}
              >
                {p}
              </button>
            ))}
          </div>
          <div className="seller-analysis-chart">
            <ResponsiveContainer width="100%" height={270}>
              <LineChart data={chart}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="date" fontSize={11} minTickGap={30} />
                <YAxis fontSize={11} allowDecimals={false} />
                <Tooltip />
                {payment !== "Prepaid" && (
                  <Line
                    type="monotone"
                    dataKey="COD"
                    stroke="#f97316"
                    dot={false}
                  />
                )}
                {payment !== "COD" && (
                  <Line
                    type="monotone"
                    dataKey="Prepaid"
                    stroke="#1e3a6e"
                    dot={false}
                  />
                )}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel title="Detailed Shipment Summary">
          <div className="demo-table-wrap">
            <table className="demo-table">
              <thead>
                <tr>
                  {["Date Range", "Total Shipments", ...statuses].map((n) => (
                    <th key={n}>{n}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: Math.ceil(days / 7) }, (_, i) => {
                  const start = dayjs(from).add(i * 7, "day"),
                    end = dayjs(from).add(Math.min(days - 1, i * 7 + 6), "day"),
                    list = rows.filter(
                      (o) =>
                        o.createdAt.slice(0, 10) >=
                          start.format("YYYY-MM-DD") &&
                        o.createdAt.slice(0, 10) <= end.format("YYYY-MM-DD"),
                    ),
                    key = `Week ${i + 1}`;
                  return (
                    <Fragment key={key}>
                      {
                        <tr key={key}>
                          <td>
                            <button
                              className="seller-week-toggle"
                              onClick={() =>
                                setExpanded((v) =>
                                  v.includes(key)
                                    ? v.filter((k) => k !== key)
                                    : [...v, key],
                                )
                              }
                            >
                              <ChevronRight size={14} />
                              {key}
                            </button>
                            <small>
                              {start.format("MMM DD")} – {end.format("MMM DD")}
                            </small>
                          </td>
                          <td>{list.length}</td>
                          {statuses.map((s) => (
                            <td key={s}>
                              {list.filter((o) => stage(o) === s).length}
                            </td>
                          ))}
                        </tr>
                      }
                      {expanded.includes(key) &&
                        Array.from(
                          { length: end.diff(start, "day") + 1 },
                          (_, n) => {
                            const date = start
                                .add(n, "day")
                                .format("YYYY-MM-DD"),
                              daily = list.filter(
                                (o) => o.createdAt.slice(0, 10) === date,
                              );
                            return (
                              <tr key={date}>
                                <td>{date}</td>
                                <td>{daily.length}</td>
                                {statuses.map((s) => (
                                  <td key={s}>
                                    {daily.filter((o) => stage(o) === s).length}
                                  </td>
                                ))}
                              </tr>
                            );
                          },
                        )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
        <Breakdown title="Top 3 Courier Overview" items={courierItems} />
        <Breakdown title="Zone Wise Shipment" items={zoneItems} />
        <Breakdown
          title="Weight Shipment Split"
          items={[
            [0, 0.5],
            [0.5, 1],
            [1, 1.5],
            [1.5, 2],
            [2, 5],
            [5, Infinity],
          ].map(([a, b]) => ({
            name: b === Infinity ? "More than 5 kg" : `${a} kg - ${b} kg`,
            value: rows.filter((o) => o.weight > a && o.weight <= b).length,
          }))}
        />
      </>
    );
  if (tab === "Pickup Performance")
    return (
      <>
        <Panel title="Pickup Performance Summary">
          <Cards
            items={pickups.map(([k, v]) => [`Pickup ${k.toLowerCase()}`, v])}
          />
        </Panel>
        <Breakdown
          title="Pickup Within 48 Hrs"
          items={chart.map((d, i) => ({
            name: d.date,
            value: picked.filter(
              (o) =>
                o.createdAt.slice(0, 10) ===
                  dayjs(from).add(i, "day").format("YYYY-MM-DD") &&
                pickupHours(o) <= (pickupWindow === "Within 24 hrs" ? 24 : 48),
            ).length,
          }))}
          controls={
            <div className="seller-subtabs">
              {["Within 48 hrs", "Within 24 hrs"].map((v) => (
                <button
                  className={pickupWindow === v ? "active" : ""}
                  key={v}
                  onClick={() => setPickupWindow(v)}
                >
                  {v}
                </button>
              ))}
            </div>
          }
        />
        <Breakdown
          title="Top 3 Courier Pickup Performance"
          percent
          items={courierNames.map((name) => {
            const list = picked.filter((o) => o.courier === name);
            return {
              name,
              value: list.length
                ? Math.round(
                    (list.filter((o) => pickupHours(o) <= 48).length /
                      list.length) *
                      10000,
                  ) / 100
                : 0,
            };
          })}
        />
        <Breakdown
          title="Top 3 Warehouse Pickup Performance"
          percent
          items={
            picked.length
              ? [
                  {
                    name: "Pickup locations",
                    value:
                      Math.round(
                        ((within24 + within48) / picked.length) * 10000,
                      ) / 100,
                  },
                ]
              : []
          }
        />
      </>
    );
  return (
    <>
      <Panel title="Delivery Performance Summary">
        <Cards
          items={[
            ["Delivery Rate", pct(delivered, attempted)],
            deliveries[1],
            ["Delivery Attempted within EDD", "NA"],
            ["Delivery Attempted within SLA", "NA"],
          ]}
        />
      </Panel>
      <Breakdown
        title="Delivery Rate"
        items={deliveryMetrics("Delivery Rate")}
        percent
      />
      <Breakdown
        title="Delivered within First Attempt"
        items={deliveryMetrics("First Attempt Delivery")}
        percent
      />
      <div className="seller-subtabs">
        {["Delivery Rate", "First Attempt Delivery", "NDR", "RTO"].map((m) => (
          <button
            key={m}
            className={courierMetric === m ? "active" : ""}
            onClick={() => setCourierMetric(m)}
          >
            {m}
          </button>
        ))}
      </div>
      <Breakdown
        title="Top 3 Couriers Delivery Performance"
        items={deliveryMetrics(courierMetric)}
        percent
      />
      <Breakdown
        title="Zone Wise Delivery Performance"
        percent
        items={zoneItems.map((z) => {
          const list = rows.filter(
              (o) =>
                `Zone ${o.city === "New Delhi" ? "A" : ["Mumbai", "Bengaluru", "Chennai"].includes(o.city) ? "C" : "D"}` ===
                z.name,
            ),
            done = list.filter((o) =>
              ["Delivered", "NDR", "RTO"].includes(stage(o)),
            );
          return {
            name: z.name,
            value: done.length
              ? Math.round(
                  (done.filter((o) => o.status === "delivered").length /
                    done.length) *
                    10000,
                ) / 100
              : 0,
          };
        })}
      />
      <Breakdown title="Delivery Attempted within EDD" items={[]} />
      <Breakdown title="Delivery Attempted within SLA" items={[]} />
    </>
  );
}
