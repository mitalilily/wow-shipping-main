import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { DatePicker } from "antd";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Repeat2 } from "lucide-react";
import dayjs from "dayjs";
import { useAuth } from "@/contexts/AuthContext";
import { useDashboard } from "@/queries/useDashboard";
import { api } from "@/lib/api";
import {
  SellerDate,
  SellerSelect,
  SellerTabs,
  SellerFilters,
  dateBounds,
} from "@/components/dashboard/SellerControls";
import { DashboardPanels } from "@/components/dashboard/DashboardPanels";
import { LegacyDashboardPage } from "./LegacyDashboardPage";
const tabs = [
  "Performance Overview",
  "Shipments",
  "Pickup Performance",
  "Delivery Performance",
];
export function DashboardPage() {
  const { user } = useAuth(),
    navigate = useNavigate(),
    [params, setParams] = useSearchParams();
  const tab =
    tabs.find(
      (t) => t.toLowerCase().replace(/ /g, "-") === params.get("tab"),
    ) || tabs[0];
  const [period, setPeriod] = useState("Last 30 Days"),
    [compare, setCompare] = useState("Previous Period"),
    [payment, setPayment] = useState("Payment Mode"),
    [custom, setCustom] = useState<[string, string]>(),
    [comparison, setComparison] = useState<[string, string]>(),
    [legacy, setLegacy] = useState(false),
    [stress, setStress] = useState("Overall");
  const emptyFilters = {
    courier: "All Couriers",
    pickup: "All Pickup Addresses",
    zone: "All Zones",
  };
  const [draft, setDraft] = useState(emptyFilters),
    [filters, setFilters] = useState(emptyFilters);
  const [from, to] = dateBounds(period, custom),
    summary = useDashboard({ from, to });
  const workspace = useQuery({
    queryKey: ["demo-workspace"],
    queryFn: async () => (await api.get("/demo/workspace")).data,
    enabled: !!user?.isDemo,
  });
  const allRows: any[] = workspace.data?.orders || [];
  const inScope = (o: any, start: string, end: string) => {
    const date = o.createdAt.slice(0, 10);
    return (
      !!o.awb &&
      date >= start &&
      date <= end &&
      (payment === "Payment Mode" || o.paymentMode === payment) &&
      (filters.courier === "All Couriers" || o.courier === filters.courier) &&
      (filters.zone === "All Zones" ||
        filters.zone ===
          `Zone ${o.city === "New Delhi" ? "A" : ["Mumbai", "Bengaluru", "Chennai"].includes(o.city) ? "C" : "D"}`)
    );
  };
  const periodRows = allRows.filter((o) => inScope(o, from, to)),
    selected = periodRows.filter(
      (o) =>
        stress === "Overall" ||
        (stress === "Stressed" ? o.status === "ndr" : o.status !== "ndr"),
    );
  const duration = Math.max(1, dayjs(to).diff(dayjs(from), "day") + 1),
    previousDays =
      compare === "Previous Week"
        ? 7
        : compare === "Previous Month"
          ? 30
          : duration;
  const [previousFrom, previousTo] =
    compare === "Custom" && comparison
      ? comparison
      : [
          dayjs(from).subtract(previousDays, "day").format("YYYY-MM-DD"),
          dayjs(from).subtract(1, "day").format("YYYY-MM-DD"),
        ];
  const previous = user?.isDemo
    ? allRows.filter((o) => inScope(o, previousFrom, previousTo)).length
    : summary.data?.kpis.totalOrders.previous || 0;
  if (legacy)
    return (
      <>
        <button className="seller-button" onClick={() => setLegacy(false)}>
          <Repeat2 size={15} />
          Switch to New Dashboard
        </button>
        <LegacyDashboardPage />
      </>
    );
  const total = user?.isDemo
      ? periodRows.length
      : summary.data?.kpis.totalOrders.current || 0,
    stressed = periodRows.filter((o) => o.status === "ndr").length;
  return (
    <div className="seller-dashboard">
      <div className="seller-page-heading">
        <div>
          <h1>Dashboard</h1>
          <SellerSelect
            label="Dashboard type"
            value="Domestic"
            options={["Domestic", "International"]}
            onChange={(v) => {
              if (v === "International") navigate("/international/orders");
            }}
          />
        </div>
        <button className="seller-button" onClick={() => setLegacy(true)}>
          <Repeat2 size={16} />
          Switch to Old Dashboard
        </button>
      </div>
      <SellerTabs
        tabs={tabs}
        value={tab}
        onChange={(value) => {
          setParams({ tab: value.toLowerCase().replace(/ /g, "-") });
          setStress("Overall");
        }}
      />
      {["Shipments", "Delivery Performance"].includes(tab) && (
        <div className="seller-stress-tabs">
          {["Overall", "Stressed", "Non Stressed"].map((s) => (
            <button
              key={s}
              className={stress === s ? "active" : ""}
              onClick={() => setStress(s)}
            >
              {s} (
              {s === "Overall"
                ? total
                : s === "Stressed"
                  ? stressed
                  : total - stressed}
              )
            </button>
          ))}
          <span>
            {user?.isDemo ? "Sample shipment groups" : "Shipment groups"}
          </span>
        </div>
      )}
      <div className="seller-filter-row">
        <SellerDate value={period} onChange={setPeriod} onRange={setCustom} />
        <div className="seller-compare">
          <span>Compare</span>
          <SellerSelect
            label="Compare period"
            value={compare}
            onChange={setCompare}
            options={[
              "Previous Period",
              "Previous Week",
              "Previous Month",
              "Custom",
            ]}
          />
        </div>
        {compare === "Custom" && (
          <DatePicker.RangePicker
            aria-label="Comparison date range"
            onChange={(r) => {
              if (r?.[0] && r[1])
                setComparison([
                  r[0].format("YYYY-MM-DD"),
                  r[1].format("YYYY-MM-DD"),
                ]);
            }}
          />
        )}
        <SellerSelect
          label="Payment Mode"
          value={payment}
          onChange={setPayment}
          options={["Payment Mode", "Prepaid", "COD"]}
        />
        <SellerFilters
          count={
            Object.values(filters).filter((v) => !v.startsWith("All")).length
          }
          onOpen={() => setDraft(filters)}
          onApply={() => setFilters(draft)}
          onReset={() => {
            setDraft(emptyFilters);
            setFilters(emptyFilters);
          }}
        >
          <label>
            Couriers
            <SellerSelect
              label="Couriers"
              value={draft.courier}
              onChange={(courier) => setDraft({ ...draft, courier })}
              options={[
                "All Couriers",
                ...new Set(allRows.map((o) => o.courier)),
              ]}
            />
          </label>
          <label>
            Pickup Address
            <SellerSelect
              label="Pickup Address"
              value={draft.pickup}
              onChange={(pickup) => setDraft({ ...draft, pickup })}
              options={["All Pickup Addresses", "Demo Warehouse"]}
            />
          </label>
          <label>
            Zone
            <SellerSelect
              label="Zone"
              value={draft.zone}
              onChange={(zone) => setDraft({ ...draft, zone })}
              options={[
                "All Zones",
                "Zone A",
                "Zone B",
                "Zone C",
                "Zone D",
                "Zone E",
              ]}
            />
          </label>
        </SellerFilters>
      </div>
      <p className="seller-filter-description">
        Shipments assigned to a courier, created during the selected date range.
      </p>
      {(user?.isDemo ? workspace.isLoading : summary.isLoading) ? (
        <div className="seller-card seller-empty" role="status">
          Loading performance data…
        </div>
      ) : (user?.isDemo ? workspace.isError : summary.isError) ? (
        <div role="alert" className="seller-card">
          Unable to load performance data.
          <button
            className="seller-button"
            onClick={() => {
              void summary.refetch();
              void workspace.refetch();
            }}
          >
            Retry
          </button>
        </div>
      ) : (
        <DashboardPanels
          key={tab}
          tab={tab}
          rows={selected}
          workspace={workspace.data}
          summary={summary.data}
          demo={!!user?.isDemo}
          from={from}
          to={to}
          previous={previous}
        />
      )}
    </div>
  );
}
