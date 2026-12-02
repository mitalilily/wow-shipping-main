import { useState, useMemo } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { Select, DatePicker, message } from "antd";
import dayjs from "dayjs";
import {
  HandCoins,
  IndianRupee,
  Clock,
  CheckCircle2,
  Hourglass,
  Download,
  TrendingUp,
} from "lucide-react";
import { ResponsiveTable, CollapsibleFilters, localDateString } from "@/components/common";
import type { ResponsiveColumnsType } from "@/components/common";
import { useDeferredFilters } from "@/hooks/useDeferredFilters";
import { formatCurrency, formatDate } from "@/lib/utils";
import { useCodRemittanceStats, useCodRemittances, useCodRemittanceBatches } from "@/queries/useCodRemittance";
import { codRemittanceApi } from "@/lib/codRemittanceApi";
import type { CodRemittanceItem, CodRemittanceUserGroup } from "@/lib/codRemittanceApi";

const PAGE_SIZE = 10;

const DATE_PRESETS = [
  { label: "All Dates", days: null },
  { label: "Today", days: 0 },
  { label: "Yesterday", days: -1 },
  { label: "Last 7 days", days: 7 },
  { label: "Last 30 days", days: 30 },
  { label: "Last 90 days", days: 90 },
] as const;

function dateRange(days: number): { from: string; to: string } {
  const end = new Date();
  if (days === -1) end.setDate(end.getDate() - 1);
  const start = new Date(end);
  if (days > 0) start.setDate(start.getDate() - (days - 1));
  const from = localDateString(start);
  const to = localDateString(end);
  return { from, to };
}

function isCreditedStatus(status: string): boolean {
  return status === "credited" || status === "remitted";
}

type Filters = {
  [key: string]: unknown;
  status: string | undefined;
  dateFrom: string | undefined;
  dateTo: string | undefined;
};

const INITIAL_FILTERS: Filters = {
  status: undefined,
  dateFrom: undefined,
  dateTo: undefined,
};

// ── Stat Card ──

function StatCard({
  icon: Icon,
  iconBg,
  label,
  value,
  subtext,
  index,
}: {
  icon: typeof HandCoins;
  iconBg: string;
  label: string;
  value: string;
  subtext?: string;
  index: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.08, duration: 0.3 }}
      className="flex items-start sm:items-center gap-2 sm:gap-3 p-3 sm:p-4 rounded-xl border border-border-light bg-background-elevated"
    >
      <div className={`w-8 h-8 sm:w-10 sm:h-10 rounded-lg flex items-center justify-center shrink-0 ${iconBg}`}>
        <Icon size={16} className="text-white sm:hidden" />
        <Icon size={20} className="text-white hidden sm:block" />
      </div>
      <div className="min-w-0">
        <p className="text-[10px] sm:text-xs text-muted leading-tight">{label}</p>
        <p className="text-sm sm:text-lg font-bold text-foreground tabular-nums">{value}</p>
        {subtext && <p className="text-[10px] sm:text-xs text-muted">{subtext}</p>}
      </div>
    </motion.div>
  );
}

// ── Page ──

export function CodRemittancePage() {
  const [page, setPage] = useState(1);
  const [sortField, setSortField] = useState<string | undefined>();
  const [sortOrder, setSortOrder] = useState<"asc" | "desc" | undefined>();
  // Show completed remittances first; both views use newest-first ordering.
  const [batchView, setBatchView] = useState<"upcoming" | "remitted">("remitted");

  const { draft, applied, setFilter, apply, clearAll } = useDeferredFilters<Filters>(
    INITIAL_FILTERS,
    () => setPage(1),
  );
  const [customDateOpen, setCustomDateOpen] = useState(false);

  const { data: stats } = useCodRemittanceStats();
  const { data, isLoading } = useCodRemittances({
    groupBy: "user",
    status: applied.status,
    dateFrom: applied.dateFrom,
    dateTo: applied.dateTo,
    page,
    limit: PAGE_SIZE,
    sortField,
    sortOrder,
  });
  const { data: batchData, isLoading: batchesLoading } = useCodRemittanceBatches();

  const userGroups = data?.groups ?? [];
  const pagination = data?.pagination;

  const activeCount = useMemo(() => {
    let c = 0;
    if (applied.status) c++;
    if (applied.dateFrom || applied.dateTo) c++;
    return c;
  }, [applied]);

  function applyDatePreset(days: number | null) {
    const range = days === null ? { from: undefined, to: undefined } : dateRange(days);
    setCustomDateOpen(false);
    setFilter("dateFrom", range.from);
    setFilter("dateTo", range.to);
  }

  const remittanceColumns: ResponsiveColumnsType<CodRemittanceItem> = [
    {
      title: "Order Number",
      key: "orderNumber",
      width: 150,
      mobileTitle: true,
      render: (_, r) => (
        <Link to={`/orders/${r.orderId}`} className="block group">
          <div className="text-sm font-medium text-foreground group-hover:text-primary transition-colors">{r.orderNumber}</div>
          <div className="text-xs text-muted">AWB: {r.awbNumber}</div>
        </Link>
      ),
    },
    {
      title: "Courier",
      dataIndex: "courierPartner",
      key: "courier",
      width: 120,
      mobileHidden: true,
      render: (v: string) => <span className="text-sm capitalize text-foreground">{v}</span>,
    },
    {
      title: "COD Amount",
      dataIndex: "codAmount",
      key: "codAmount",
      width: 120,
      align: "right",
      sorter: true,
      sortDirections: ["descend", "ascend"] as const,
      render: (v: number) => <span className="text-sm tabular-nums text-foreground">{formatCurrency(v)}</span>,
    },
    {
      title: "Remittable",
      dataIndex: "remittableAmount",
      key: "remittable",
      width: 120,
      align: "right",
      sorter: true,
      sortDirections: ["descend", "ascend"] as const,
      render: (v: number) => (
        <span className="text-sm font-bold text-emerald-500 tabular-nums">{formatCurrency(v)}</span>
      ),
    },
    {
      title: "Status",
      dataIndex: "status",
      key: "status",
      width: 110,
      render: (status: string) => (
        <span
          className={`inline-flex items-center gap-1.5 text-xs font-medium px-2 py-1 rounded-full ${
            isCreditedStatus(status)
              ? "bg-emerald-500/10 text-emerald-500"
              : "bg-amber-500/10 text-amber-500"
          }`}
        >
          {isCreditedStatus(status) ? (
            <CheckCircle2 size={12} />
          ) : (
            <Hourglass size={12} />
          )}
          {isCreditedStatus(status) ? "Credited" : "Processing"}
        </span>
      ),
    },
    {
      title: "Collected",
      dataIndex: "collectedAt",
      key: "collected",
      width: 110,
      mobileHidden: true,
      sorter: true,
      sortDirections: ["descend", "ascend"] as const,
      render: (v: string) => <span className="text-xs text-muted">{formatDate(v)}</span>,
    },
    {
      title: "Credited At",
      dataIndex: "creditedAt",
      key: "credited",
      width: 130,
      mobileHidden: true,
      render: (v: string | undefined) => (
        <span className="text-xs text-muted">{v ? formatDate(v) : "—"}</span>
      ),
    },
  ];

  const groupColumns: ResponsiveColumnsType<CodRemittanceUserGroup> = [
    {
      title: "Seller",
      key: "seller",
      width: 260,
      render: (_, group) => (
        <div className="min-w-0">
          <div className="text-sm font-semibold text-foreground truncate">
            {group.user.businessName || group.user.name || group.user.email || "Seller"}
          </div>
          <div className="text-xs text-muted truncate">{group.user.email || group.userId}</div>
        </div>
      ),
    },
    {
      title: "Orders",
      key: "orders",
      width: 120,
      align: "center",
      render: (_, group) => (
        <div className="inline-flex items-center gap-1.5 rounded-full bg-background px-2.5 py-1 text-xs font-medium text-foreground">
          <span className="tabular-nums">{group.remittanceCount}</span>
          <span className="text-muted">orders</span>
        </div>
      ),
    },
    {
      title: "Cycle",
      key: "cycle",
      width: 90,
      render: (_, group) => (
        <span className="inline-flex rounded-md bg-background px-2.5 py-1 text-xs font-medium text-foreground">
          {group.user.codRemittanceCycleType === "weekly"
            ? `Weekly - ${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][group.user.codRemittanceCycleWeekday ?? 5]}`
            : `D+${group.user.codRemittanceCycleDays ?? 7}`}
        </span>
      ),
    },
    {
      title: "COD Amount",
      dataIndex: "totalCodAmount",
      key: "codAmount",
      width: 145,
      align: "right",
      render: (value: number) => (
        <span className="text-sm tabular-nums">{formatCurrency(Number(value ?? 0))}</span>
      ),
    },
    {
      title: "Remittable",
      dataIndex: "totalRemittableAmount",
      key: "remittableAmount",
      width: 145,
      align: "right",
      render: (value: number) => (
        <span className="text-sm font-bold text-emerald-500 tabular-nums">
          {formatCurrency(Number(value ?? 0))}
        </span>
      ),
    },
    {
      title: "Status Split",
      key: "statusSplit",
      width: 150,
      render: (_, group) => (
        <div className="flex flex-wrap items-center gap-1.5">
          {group.pendingCount > 0 && (
            <span className="rounded-md bg-amber-500/10 px-2 py-1 text-xs text-amber-500">
              Processing {group.pendingCount}
            </span>
          )}
          {group.creditedCount > 0 && (
            <span className="rounded-md bg-emerald-500/10 px-2 py-1 text-xs text-emerald-500">
              Credited {group.creditedCount}
            </span>
          )}
        </div>
      ),
    },
    {
      title: "Latest Collection",
      dataIndex: "latestCollectedAt",
      key: "collectedAt",
      width: 140,
      render: (value: string | null) => (
        <span className="text-xs text-muted">{value ? formatDate(value) : "—"}</span>
      ),
    },
  ];

  const expandedRemittanceTable = (group: CodRemittanceUserGroup) => (
    <div className="py-2">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-semibold uppercase text-muted">Individual orders</span>
        <span className="text-xs text-muted">{group.remittances.length} entries</span>
      </div>
      <ResponsiveTable
        columns={remittanceColumns}
        dataSource={group.remittances}
        rowKey="id"
        size="small"
        pagination={false}
        tableLayout="fixed"
        locale={{ emptyText: "No order remittances found" }}
      />
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-xl font-bold text-foreground">COD Remittance</h1>
        <p className="text-sm text-muted mt-0.5">
          Track your Cash-on-Delivery collections and settlements
        </p>
      </div>

      {/* Stats */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
          <StatCard
            icon={IndianRupee}
            iconBg="bg-purple-500"
            label="Remitted Till Date"
            value={formatCurrency(stats.remittedTillDate)}
            subtext={`${stats.remittedCount} orders`}
            index={0}
          />
          <StatCard
            icon={TrendingUp}
            iconBg="bg-gray-500"
            label="Last Remittance"
            value={formatCurrency(stats.lastRemittanceAmount)}
            subtext={stats.lastRemittanceDate ? `Remitted on ${formatDate(stats.lastRemittanceDate)}` : undefined}
            index={1}
          />
          <StatCard
            icon={Clock}
            iconBg="bg-pink-500"
            label="Next Remittance (Expected)"
            value={formatCurrency(stats.nextExpectedAmount ?? stats.pendingAmount)}
            subtext={
              stats.nextExpectedDate
                ? `${stats.nextExpectedCount ?? 0} orders - due ${formatDate(stats.nextExpectedDate)}`
                : stats.remittanceCycleType === "weekly"
                  ? `Weekly payout with a ${stats.remittanceCycleHoldDays ?? 7}-day hold`
                  : `D+${stats.remittanceCycleDays ?? 7} cycle`
            }
            index={2}
          />
          <StatCard
            icon={HandCoins}
            iconBg="bg-orange-500"
            label="Total Remittance Due"
            value={formatCurrency(stats.pendingAmount)}
            subtext={`${stats.pendingCount} orders`}
            index={3}
          />
        </div>
      )}

      {/* Filters + Export */}
      <div className="flex items-center justify-between gap-4">
        <div className="flex-1">
          <CollapsibleFilters
            activeCount={activeCount}
            onApply={apply}
            onClearAll={clearAll}
            primary={[
              {
                key: "status",
                label: "Status",
                width: "180px",
                render: (
                  <Select
                    allowClear
                    placeholder="All statuses"
                    value={draft.status}
                    onChange={(v) => setFilter("status", v || undefined)}
                    className="w-full"
                    size="middle"
                    options={[
                      { label: "Processing", value: "pending" },
                      { label: "Credited", value: "credited" },
                    ]}
                  />
                ),
              },
              {
                key: "dateRange",
                label: "Date Range",
                width: "420px",
                render: (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      {DATE_PRESETS.map((preset) => (
                        <button
                          key={preset.days ?? "all"}
                          type="button"
                          onClick={() => applyDatePreset(preset.days)}
                          className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-background text-muted border border-border-light hover:border-primary/20 hover:text-foreground"
                        >
                          {preset.label}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setCustomDateOpen((v) => !v)}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors ${
                          customDateOpen
                            ? "bg-primary text-white border-primary"
                            : "bg-background text-muted border-border-light hover:border-primary/20 hover:text-foreground"
                        }`}
                      >
                        Custom Date
                      </button>
                    </div>
                    {customDateOpen && (
                      <div className="flex items-center gap-2">
                        <DatePicker
                          className="w-full"
                          placeholder="From date"
                          value={draft.dateFrom ? dayjs(draft.dateFrom) : null}
                          onChange={(d) => setFilter("dateFrom", d?.format("YYYY-MM-DD"))}
                          disabledDate={(date) => Boolean(
                            draft.dateTo && date.isAfter(dayjs(draft.dateTo), "day"),
                          )}
                          size="middle"
                        />
                        <DatePicker
                          className="w-full"
                          placeholder="To date"
                          value={draft.dateTo ? dayjs(draft.dateTo) : null}
                          onChange={(d) => setFilter("dateTo", d?.format("YYYY-MM-DD"))}
                          disabledDate={(date) => Boolean(
                            draft.dateFrom && date.isBefore(dayjs(draft.dateFrom), "day"),
                          )}
                          size="middle"
                        />
                      </div>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </div>
        <button
          onClick={() =>
            codRemittanceApi.export({
              status: applied.status,
              dateFrom: applied.dateFrom,
              dateTo: applied.dateTo,
            })
          }
          className="flex items-center gap-2 px-4 py-2 rounded-xl text-[12px] font-semibold border border-border-light bg-background-elevated hover:bg-background transition-colors text-foreground"
        >
          <Download size={14} />
          Export CSV
        </button>
      </div>

      {/* Table */}
      <div className="flex items-center gap-1 border-b border-border-light">
        {(["remitted", "upcoming"] as const).map((view) => (
          <button key={view} onClick={() => setBatchView(view)} className={`px-3 py-2 text-xs font-medium border-b-2 ${batchView === view ? "border-primary text-primary" : "border-transparent text-muted"}`}>
            {view === "upcoming" ? "Upcoming COD" : "COD Remitted"}
          </button>
        ))}
      </div>
      <ResponsiveTable
        columns={batchView === "upcoming" ? [
          { title: "Expected Date of Remittance", key: "date", render: (_: unknown, r: any) => formatDate(r.expectedDate ?? "") },
          { title: "Total AWBs", dataIndex: "totalAwbs", key: "totalAwbs" },
          { title: "Total COD to be Remitted", key: "amount", render: (_: unknown, r: any) => formatCurrency(Math.max(0, Number(r.codAvailable) - Number(r.deductions))) },
          { title: "Action", key: "action", width: 90, align: "center" as const, render: (_: unknown, r: any) => <button type="button" title="Download AWB report" aria-label="Download AWB report" onClick={() => void codRemittanceApi.downloadBatchReport(r.id, `${r.batchNumber}.xls`).catch(() => message.error("Report download failed"))} className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border-light text-muted hover:border-primary hover:text-primary"><Download size={15} /></button> },
        ] : [
          { title: "Date", key: "date", render: (_: unknown, r: any) => formatDate(r.remittanceDate ?? "") },
          { title: "CRF", dataIndex: "batchNumber", key: "batchNumber" },
          { title: "UTR", dataIndex: "utrNumber", key: "utrNumber", render: (value: unknown) => value || "-" },
          { title: "COD Available", key: "codAvailable", render: (_: unknown, r: any) => formatCurrency(Number(r.codAvailable)) },
          { title: "Deductions", key: "deductions", render: (_: unknown, r: any) => formatCurrency(Number(r.deductions)) },
          {
            title: "Settlement breakdown",
            key: "amount",
            render: (_: unknown, r: any) => {
              const creditAdjusted = Number(r.creditAdjusted ?? 0);
              const bankPayout = Number(r.bankPayout ?? 0);
              const manualPayout = Number(r.manualPayout ?? 0);
              return (
                <div className="space-y-0.5 whitespace-nowrap text-xs tabular-nums">
                  <div className="font-semibold text-foreground">Total settled: {formatCurrency(Number(r.remittedAmount))}</div>
                  {manualPayout > 0 && <div className="text-muted">Manual payout: {formatCurrency(manualPayout)}</div>}
                  {creditAdjusted > 0 && <div className="text-violet-700">Credit settlement: {formatCurrency(creditAdjusted)}</div>}
                  {bankPayout > 0 && creditAdjusted > 0 && <div className="text-emerald-700">Bank payout: {formatCurrency(bankPayout)}</div>}
                </div>
              );
            },
          },
          { title: "Remittance Method", dataIndex: "remittanceMethod", key: "remittanceMethod" },
          { title: "Status", key: "status", render: () => <span className="text-xs font-semibold text-emerald-600">SUCCESS</span> },
          { title: "Action", key: "action", width: 90, align: "center" as const, render: (_: unknown, r: any) => <button type="button" title="Download AWB report" aria-label="Download AWB report" onClick={() => void codRemittanceApi.downloadBatchReport(r.id, `${r.batchNumber}.xls`).catch(() => message.error("Report download failed"))} className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border-light text-muted hover:border-primary hover:text-primary"><Download size={15} /></button> },
        ]}
        dataSource={(batchData?.batches ?? []).filter((batch) => batch.status === (batchView === "upcoming" ? "upcoming" : "remitted"))}
        rowKey="id"
        loading={batchesLoading}
        pagination={false}
        scroll={{ x: batchView === "upcoming" ? 720 : 1300 }}
      />
      {false && <ResponsiveTable
        columns={groupColumns}
        dataSource={userGroups}
        rowKey="userId"
        loading={isLoading}
        size="middle"
        onChange={(_p, _f, sorter) => {
          if (!Array.isArray(sorter) && sorter.order) {
            setSortField(sorter.columnKey as string);
            setSortOrder(sorter.order === "ascend" ? "asc" : "desc");
          } else {
            setSortField(undefined);
            setSortOrder(undefined);
          }
        }}
        pagination={
          pagination
            ? {
                current: pagination?.page ?? 1,
                pageSize: pagination?.limit ?? PAGE_SIZE,
                total: pagination?.total ?? 0,
                onChange: (p: number) => setPage(p),
                showTotal: (total: number, range: [number, number]) =>
                  `${range[0]}–${range[1]} of ${total}`,
              }
            : false
        }
        expandable={{
          expandedRowRender: expandedRemittanceTable,
          rowExpandable: (record) => record.remittances.length > 0,
          expandedRowClassName: () => "cod-remittance-expanded-row",
        }}
        scroll={{ x: 1060 }}
        locale={{ emptyText: "No COD remittances yet" }}
      />}
    </div>
  );
}
