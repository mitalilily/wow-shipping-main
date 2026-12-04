import { useEffect, useMemo, useState } from "react";
import { Alert, Checkbox, Input, InputNumber, Modal, Segmented, Select, Tag, Tooltip, DatePicker, Popover, Dropdown, message } from "antd";
import dayjs from "dayjs";
import {
  HandCoins,
  IndianRupee,
  Clock,
  CheckCircle2,
  Users,
  Search,
  Upload,
  Download,
  Zap,
  CreditCard,
  StickyNote,
  MoreVertical,
  CalendarDays,
  ChevronDown,
} from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";

import PageHeader from "@/components/common/PageHeader";
import { localDateString } from "@/components/common/DatePresetFilter";
import { useIsMobile } from "@/hooks/useIsMobile";
import CollapsibleFilters from "@/components/common/CollapsibleFilters";
import ResponsiveTable, { type ResponsiveColumnsType } from "@/components/common/ResponsiveTable";
import { useDeferredFilters } from "@/hooks/useDeferredFilters";
import { useDebounce } from "@/hooks/useDebounce";
import { formatCurrency, formatDate } from "@/lib/utils";
import { useUsers } from "@/features/users/queries";
import {
  useCodRemittanceStats,
  useCodRemittances,
  useAutoCredit,
  useUpdateRemittanceCycle,
  useUpdateSellerRemittanceCycle,
  useConfirmSettlement,
  useCodRemittanceBatches,
} from "./queries";
import { codRemittanceApi } from "./api";
import type { CodRemittanceBatch, CodRemittanceItem, CodRemittanceUserGroup, ListRemittancesParams, RemittanceCyclePayload, CreditSettlementPreview } from "./types";
import CreditModal from "./components/CreditModal";
import NotesModal from "./components/NotesModal";
import SettlementCsvModal from "./components/SettlementCsvModal";

const DATE_PRESETS = [
  { label: "All Dates", days: null },
  { label: "Today", days: 0 },
  { label: "Yesterday", days: -1 },
  { label: "Last 7 days", days: 7 },
  { label: "Last 30 days", days: 30 },
  { label: "Last 90 days", days: 90 },
] as const;

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

function cycleLabel(cycle: {
  codRemittanceCycleType?: "dplus" | "weekly" | null;
  codRemittanceCycleDays?: number | null;
  codRemittanceCycleWeekday?: number | null;
}): string {
  return cycle.codRemittanceCycleType === "weekly"
    ? `Weekly - ${WEEKDAYS[cycle.codRemittanceCycleWeekday ?? 5].slice(0, 3)}`
    : `D+${cycle.codRemittanceCycleDays ?? 7}`;
}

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

export default function CodRemittancePage() {
  const [searchParams] = useSearchParams();
  const isMobile = useIsMobile();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [sortField, setSortField] = useState<string | undefined>();
  const [sortOrder, setSortOrder] = useState<"asc" | "desc" | undefined>();

  const filters = useDeferredFilters(
    {
      search: "" as string,
      status: (searchParams.get('status') || undefined) as string | undefined,
      dateFrom: undefined as string | undefined,
      dateTo: undefined as string | undefined,
    },
    () => setPage(1),
  );

  const debouncedSearch = useDebounce(filters.applied.search, 400);
  useEffect(()=>{filters.setFilterAndApply('status',searchParams.get('status')||undefined);},[searchParams.get('status')]);

  const params: ListRemittancesParams = {
    groupBy: "user",
    search: debouncedSearch || undefined,
    status: filters.applied.status,
    dateFrom: filters.applied.dateFrom,
    dateTo: filters.applied.dateTo,
    page,
    limit: pageSize,
    sortField,
    sortOrder,
  };

  const { data: statsData } = useCodRemittanceStats();
  const { data, isLoading } = useCodRemittances(params);
  const { data: batchData, isLoading: batchesLoading } = useCodRemittanceBatches();
  const { data: sellersData, isLoading: sellersLoading } = useUsers({ page: 1, limit: 1000 });
  const autoCredit = useAutoCredit();
  const updateCycle = useUpdateRemittanceCycle();
  const updateSellerCycle = useUpdateSellerRemittanceCycle();
  const confirmSettlement = useConfirmSettlement();

  const userGroups = data?.groups ?? [];
  const pagination = data?.pagination;
  const remittedBatches = useMemo(
    () => (batchData?.batches ?? []).filter((batch) => batch.status === "remitted"),
    [batchData?.batches],
  );

  // Auto-credit state
  const [autoCreditDays, setAutoCreditDays] = useState(30);
  const [autoCreditOpen, setAutoCreditOpen] = useState(false);
  const [completedSettlementsOpen, setCompletedSettlementsOpen] = useState(false);
  const [cycleOpen, setCycleOpen] = useState(false);
  const [cycleScope, setCycleScope] = useState<"all" | "specific">("all");
  const [cycleType, setCycleType] = useState<"dplus" | "weekly">("dplus");
  const [cycleDays, setCycleDays] = useState(7);
  const [cycleWeekday, setCycleWeekday] = useState(5);
  const [cycleHoldDays, setCycleHoldDays] = useState(7);
  const [cycleScopeUserId, setCycleScopeUserId] = useState<string | null>(null);
  const [customDateOpen, setCustomDateOpen] = useState(false);

  // Modal states
  const [creditTarget, setCreditTarget] = useState<CodRemittanceItem | null>(null);
  const [notesTarget, setNotesTarget] = useState<CodRemittanceItem | null>(null);
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [selectedRemittanceIds, setSelectedRemittanceIds] = useState<string[]>([]);
  const [bulkSettleOpen, setBulkSettleOpen] = useState(false);
  const [bulkUtrNumber, setBulkUtrNumber] = useState("");
  const [bulkMode, setBulkMode] = useState<"manual" | "credit">("manual");
  const [bulkCreditSummary, setBulkCreditSummary] = useState<CreditSettlementPreview[]>([]);
  const [bulkCreditLoading, setBulkCreditLoading] = useState(false);
  const [bulkCreditError, setBulkCreditError] = useState<string | null>(null);
  const [bulkCreditSettling, setBulkCreditSettling] = useState(false);

  const selectedPendingRemittances = useMemo(
    () =>
      userGroups
        .flatMap((group) => group.remittances)
        .filter((remittance) => selectedRemittanceIds.includes(remittance.id) && remittance.status === "pending"),
    [selectedRemittanceIds, userGroups],
  );

  const selectedRemittableTotal = selectedPendingRemittances.reduce(
    (sum, remittance) => sum + Number(remittance.remittableAmount || 0),
    0,
  );

  const sellers = sellersData?.users ?? [];
  const selectedCycleSeller = sellers.find((seller) => seller.id === cycleScopeUserId);
  const cyclePreview = useMemo(() => {
    const today = dayjs().startOf("day");
    const audience = cycleScope === "all"
      ? "all sellers"
      : selectedCycleSeller?.businessName || selectedCycleSeller?.name || selectedCycleSeller?.email || "the selected seller";
    if (cycleType === "dplus") {
      return {
        text: `COD collected today is expected on ${today.add(cycleDays, "day").format("D MMM YYYY")}, after ${cycleDays} day${cycleDays === 1 ? "" : "s"}, for ${audience}.`,
      };
    }
    const daysUntilPayout = (cycleWeekday - today.day() + 7) % 7;
    const payoutDate = today.add(daysUntilPayout, "day");
    const windowEnd = payoutDate.subtract(cycleHoldDays, "day");
    const windowStart = windowEnd.subtract(6, "day");
    return {
      text: `COD collected from ${windowStart.format("D MMM YYYY")} to ${windowEnd.format("D MMM YYYY")} is expected on ${WEEKDAYS[cycleWeekday]}, ${payoutDate.format("D MMM YYYY")}, with the latest ${cycleHoldDays} day${cycleHoldDays === 1 ? "" : "s"} held as a buffer, for ${audience}.`,
    };
  }, [cycleDays, cycleHoldDays, cycleScope, cycleType, cycleWeekday, selectedCycleSeller]);

  function handleAutoCredit() {
    autoCredit.mutate(autoCreditDays, {
      onSuccess: (data) => {
        message.success(data.message);
        setAutoCreditOpen(false);
      },
      onError: () => message.error("Auto-credit failed"),
    });
  }

  function handleExport() {
    codRemittanceApi.export({
      search: debouncedSearch || undefined,
      status: filters.applied.status,
      dateFrom: filters.applied.dateFrom,
      dateTo: filters.applied.dateTo,
    });
  }

  function handleUpdateCycle() {
    const onSuccess = (data: { message: string }) => {
      message.success(data.message);
      setCycleOpen(false);
      setCycleScopeUserId(null);
    };
    const onError = (err: any) => {
      message.error(err?.response?.data?.error || "Failed to update remittance cycle");
    };

    if (cycleScope === "specific" && !cycleScopeUserId) {
      message.error("Select a seller");
      return;
    }

    const payload: RemittanceCyclePayload = {
      cycleType,
      cycleDays,
      weeklyDay: cycleWeekday,
      holdDays: cycleHoldDays,
    };

    if (cycleScope === "specific" && cycleScopeUserId) {
      updateSellerCycle.mutate(
        { userId: cycleScopeUserId, ...payload },
        { onSuccess, onError },
      );
      return;
    }

    updateCycle.mutate(payload, {
      onSuccess,
      onError,
    });
  }

  function openSellerCycle(group: CodRemittanceUserGroup) {
    setCycleScope("specific");
    setCycleScopeUserId(group.userId);
    setCycleType(group.user?.codRemittanceCycleType === "weekly" ? "weekly" : "dplus");
    setCycleDays(group.user?.codRemittanceCycleDays ?? 7);
    setCycleWeekday(group.user?.codRemittanceCycleWeekday ?? 5);
    setCycleHoldDays(group.user?.codRemittanceCycleHoldDays ?? 7);
    setCycleOpen(true);
  }

  function openGlobalCycle() {
    setCycleScope("all");
    setCycleScopeUserId(null);
    setCycleType("dplus");
    setCycleDays(7);
    setCycleWeekday(5);
    setCycleHoldDays(7);
    setCycleOpen(true);
  }

  function selectCycleSeller(userId: string) {
    setCycleScopeUserId(userId);
    const seller = sellers.find((item) => item.id === userId);
    if (!seller) return;
    setCycleType(seller.codRemittanceCycleType === "weekly" ? "weekly" : "dplus");
    setCycleDays(seller.codRemittanceCycleDays ?? 7);
    setCycleWeekday(seller.codRemittanceCycleWeekday ?? 5);
    setCycleHoldDays(seller.codRemittanceCycleHoldDays ?? 7);
  }

  function toggleRemittanceSelection(remittance: CodRemittanceItem, checked: boolean) {
    if (remittance.status !== "pending") return;
    setSelectedRemittanceIds((current) => {
      if (checked) return Array.from(new Set([...current, remittance.id]));
      return current.filter((id) => id !== remittance.id);
    });
  }

  function toggleAllRemittances(group: CodRemittanceUserGroup, checked: boolean) {
    const groupPendingIds = group.remittances
      .filter((remittance) => remittance.status === "pending")
      .map((remittance) => remittance.id);
    if (!groupPendingIds.length) return;

    setSelectedRemittanceIds((current) => {
      if (checked) return Array.from(new Set([...current, ...groupPendingIds]));
      const groupPendingIdSet = new Set(groupPendingIds);
      return current.filter((id) => !groupPendingIdSet.has(id));
    });
  }

  function clearSelection() {
    setSelectedRemittanceIds([]);
  }

  async function handleBulkSettle() {
    const remittanceIds = selectedPendingRemittances.map((remittance) => remittance.id);
    if (!remittanceIds.length) {
      message.error("Select pending remittances first");
      return;
    }
    if (bulkMode === "credit") {
      if (bulkCreditLoading || bulkCreditError || !bulkCreditSummary.length) {
        message.error("Wait for a valid credit settlement summary before marking these remittances as settled");
        return;
      }
      const payout = bulkCreditSummary.reduce((sum, item) => sum + item.bankPayout, 0);
      if (payout > 0 && !bulkUtrNumber.trim()) {
        message.error("Enter UTR for the bank payout");
        return;
      }
      setBulkCreditSettling(true);
      try {
        const data = await codRemittanceApi.settleAgainstCredit(remittanceIds, bulkUtrNumber.trim() || undefined);
        message.success(data.message);
        setBulkSettleOpen(false);
        setBulkUtrNumber("");
        setBulkMode("manual");
        clearSelection();
      } catch (err: any) {
        message.error(err?.message || err?.response?.data?.error || "Failed to adjust remittances against credit");
      } finally {
        setBulkCreditSettling(false);
      }
      return;
    }
    if (!bulkUtrNumber.trim()) {
      message.error("Enter UTR number");
      return;
    }
    confirmSettlement.mutate(
      { remittanceIds, utrNumber: bulkUtrNumber.trim() },
      {
        onSuccess: (data) => {
          message.success(data.message);
          setBulkSettleOpen(false);
          setBulkUtrNumber("");
          clearSelection();
        },
        onError: (err: any) => {
          message.error(err?.response?.data?.error || "Failed to bulk settle remittances");
        },
      },
    );
  }

  useEffect(() => {
    if (!bulkSettleOpen || bulkMode !== "credit") {
      setBulkCreditError(null);
      return;
    }
    const remittanceIds = selectedPendingRemittances.map((item) => item.id);
    if (!remittanceIds.length) {
      setBulkCreditSummary([]);
      setBulkCreditError("Select at least one pending remittance.");
      return;
    }
    setBulkCreditLoading(true);
    setBulkCreditError(null);
    setBulkCreditSummary([]);
    let current = true;
    codRemittanceApi.creditSettlementPreview(remittanceIds)
      .then((result) => { if (current) setBulkCreditSummary(result.settlements ?? []); })
      .catch((error: any) => { if (current) setBulkCreditError(error?.response?.data?.message || error?.response?.data?.error || "Unable to load the credit settlement summary. Refresh the remittances and try again."); })
      .finally(() => { if (current) setBulkCreditLoading(false); });
    return () => { current = false; };
  }, [bulkSettleOpen, bulkMode, selectedPendingRemittances]);

  function applyDatePreset(days: number | null) {
    const range = days === null ? { from: undefined, to: undefined } : dateRange(days);
    setCustomDateOpen(false);
    filters.setFilter("dateFrom", range.from);
    filters.setFilter("dateTo", range.to);
  }

  const remittanceColumns: ResponsiveColumnsType<CodRemittanceItem> = [
    {
      title: "",
      key: "select",
      width: 44,
      align: "center",
      mobileHidden: true,
      render: (_, r) => (
        <Checkbox
          checked={selectedRemittanceIds.includes(r.id)}
          disabled={r.status !== "pending"}
          aria-label={`Select ${r.orderNumber}`}
          onChange={(event) => toggleRemittanceSelection(r, event.target.checked)}
          onClick={(event) => event.stopPropagation()}
        />
      ),
    },
    {
      title: "Order",
      key: "order",
      width: 150,
      render: (_, r) => (
        <Link to={`/orders/${r.orderId}`} className="block group">
          <div className="text-sm font-medium text-foreground group-hover:text-primary transition-colors">{r.orderNumber}</div>
          <Tooltip title={r.awbNumber}>
            <div className="text-xs text-muted truncate max-w-[125px]">AWB: {r.awbNumber}</div>
          </Tooltip>
        </Link>
      ),
    },
    {
      title: "Courier",
      dataIndex: "courierPartner",
      key: "courier",
      width: 190,
      mobileHidden: true,
      render: (v: string) => (
        <Tooltip title={v}>
          <Tag bordered={false} className="max-w-[170px] truncate capitalize align-middle">{v}</Tag>
        </Tooltip>
      ),
    },
    {
      title: "COD Amount",
      dataIndex: "codAmount",
      key: "codAmount",
      width: 120,
      align: "right",
      sorter: true,
      sortDirections: ["descend", "ascend"] as const,
      render: (v: number) => <span className="text-sm tabular-nums">{formatCurrency(v)}</span>,
    },
    {
      title: "Remittable",
      dataIndex: "remittableAmount",
      key: "remittable",
      width: 120,
      align: "right",
      sorter: true,
      sortDirections: ["descend", "ascend"] as const,
      render: (v: number) => <span className="text-sm font-bold text-emerald-600 tabular-nums">{formatCurrency(v)}</span>,
    },
    {
      title: "Status",
      dataIndex: "status",
      key: "status",
      width: 100,
      render: (status: string) => (
        <Tag
          color={isCreditedStatus(status) ? "green" : "orange"}
          bordered={false}
          className="capitalize"
        >
          {isCreditedStatus(status) ? "credited" : status}
        </Tag>
      ),
    },
    {
      title: "Collected",
      dataIndex: "collectedAt",
      key: "collected",
      width: 120,
      mobileHidden: true,
      sorter: true,
      sortDirections: ["descend", "ascend"] as const,
      render: (v: string) => <span className="text-xs text-muted">{formatDate(v)}</span>,
    },
    {
      title: "Credited",
      dataIndex: "creditedAt",
      key: "credited",
      width: 110,
      mobileHidden: true,
      sorter: true,
      sortDirections: ["descend", "ascend"] as const,
      render: (v: string | undefined) => (
        <span className="text-xs text-muted">{v ? formatDate(v) : "—"}</span>
      ),
    },
    {
      title: "Actions",
      key: "actions",
      width: 86,
      align: "right",
      fixed: "right",
      mobileMenu: (r: CodRemittanceItem) => [
        ...(r.status === "pending"
          ? [{
              key: "credit",
              icon: <CreditCard size={14} />,
              label: "Record Offline Payout",
              onClick: () => setCreditTarget(r),
            }]
          : []),
        {
          key: "notes",
          icon: <StickyNote size={14} />,
          label: r.notes ? "Edit Notes" : "Add Notes",
          onClick: () => setNotesTarget(r),
        },
      ],
      render: (_, r) => (
        <div className="flex items-center justify-end gap-1">
          {r.status === "pending" && (
            <Tooltip title="Record offline payout">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setCreditTarget(r);
                }}
                className="p-1.5 rounded hover:bg-background transition-colors text-muted hover:text-emerald-600"
              >
                <CreditCard size={15} />
              </button>
            </Tooltip>
          )}
          <Tooltip title={r.notes ? `Notes: ${r.notes}` : "Add notes"}>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setNotesTarget(r);
              }}
              className={`p-1.5 rounded hover:bg-background transition-colors ${r.notes ? "text-amber-500" : "text-muted hover:text-foreground"}`}
            >
              <StickyNote size={15} />
            </button>
          </Tooltip>
        </div>
      ),
    },
  ];

  const userGroupColumns: ResponsiveColumnsType<CodRemittanceUserGroup> = [
    {
      title: "Seller",
      key: "seller",
      width: 280,
      render: (_, group) => (
        <Link to={`/users-management/${group.userId}`} className="block min-w-0 group" onClick={(e) => e.stopPropagation()}>
          <div className="text-sm font-semibold text-foreground truncate group-hover:text-primary transition-colors">
            {group.user?.businessName || group.user?.name || group.user?.email || "Seller"}
          </div>
          <div className="text-xs text-muted truncate">{group.user?.email || group.userId}</div>
        </Link>
      ),
    },
    {
      title: "Orders",
      key: "orders",
      width: 130,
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
      mobileHidden: true,
      render: (_, group) => (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            openSellerCycle(group);
          }}
          className="inline-flex"
          aria-label={`Edit remittance cycle for ${group.user?.businessName || group.user?.name || "seller"}`}
        >
          <Tag bordered={false}>{cycleLabel(group.user)}</Tag>
        </button>
      ),
    },
    {
      title: "COD Amount",
      dataIndex: "totalCodAmount",
      key: "codAmount",
      width: 150,
      align: "right",
      sorter: true,
      sortDirections: ["descend", "ascend"] as const,
      render: (value: number) => (
        <span className="text-sm tabular-nums">{formatCurrency(Number(value ?? 0))}</span>
      ),
    },
    {
      title: "Remittable",
      dataIndex: "totalRemittableAmount",
      key: "remittableAmount",
      width: 150,
      align: "right",
      sorter: true,
      sortDirections: ["descend", "ascend"] as const,
      render: (value: number) => (
        <span className="text-sm font-bold text-emerald-600 tabular-nums">
          {formatCurrency(Number(value ?? 0))}
        </span>
      ),
    },
    {
      title: "Status Split",
      key: "statusSplit",
      width: 170,
      render: (_, group) => (
        <div className="flex flex-wrap items-center gap-1.5">
          {group.pendingCount > 0 && (
            <Tag color="orange" bordered={false}>Pending {group.pendingCount}</Tag>
          )}
          {group.creditedCount > 0 && (
            <Tag color="green" bordered={false}>Credited {group.creditedCount}</Tag>
          )}
        </div>
      ),
    },
    {
      title: "Latest Collection",
      dataIndex: "latestCollectedAt",
      key: "collectedAt",
      width: 150,
      mobileHidden: true,
      sorter: true,
      sortDirections: ["descend", "ascend"] as const,
      render: (value: string | null) => (
        <span className="text-xs text-muted">{value ? formatDate(value) : "—"}</span>
      ),
    },
  ];

  const expandedRemittanceTable = (group: CodRemittanceUserGroup) => (
    <div className="py-2">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <Checkbox
            checked={
              group.remittances.some((remittance) => remittance.status === "pending") &&
              group.remittances
                .filter((remittance) => remittance.status === "pending")
                .every((remittance) => selectedRemittanceIds.includes(remittance.id))
            }
            indeterminate={
              group.remittances.some(
                (remittance) =>
                  remittance.status === "pending" && selectedRemittanceIds.includes(remittance.id),
              ) &&
              !group.remittances
                .filter((remittance) => remittance.status === "pending")
                .every((remittance) => selectedRemittanceIds.includes(remittance.id))
            }
            disabled={!group.remittances.some((remittance) => remittance.status === "pending")}
            aria-label={`Select all pending orders for ${group.user.businessName || group.user.name || group.user.email || "seller"}`}
            onChange={(event) => toggleAllRemittances(group, event.target.checked)}
          >
            <span className="text-xs font-medium text-muted">Select all</span>
          </Checkbox>
          <span className="text-xs font-semibold uppercase text-muted">
            Individual orders
          </span>
        </div>
        {selectedPendingRemittances.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-foreground tabular-nums">
              {selectedPendingRemittances.length} selected - {formatCurrency(selectedRemittableTotal)}
            </span>
            <button
              type="button"
              onClick={() => setBulkSettleOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-700 transition-colors"
            >
              <CreditCard size={13} />
              Bulk Settle
            </button>
            <button
              type="button"
              onClick={clearSelection}
              className="px-2.5 py-1 text-xs rounded-md border border-border-light text-muted hover:text-foreground transition-colors"
            >
              Clear
            </button>
          </div>
        ) : (
          <span className="text-xs text-muted tabular-nums">
            {group.remittances.length} filtered row{group.remittances.length === 1 ? "" : "s"}
          </span>
        )}
      </div>
      <ResponsiveTable
        columns={remittanceColumns}
        dataSource={group.remittances}
        rowKey="id"
        size="small"
        pagination={false}
        tableLayout="fixed"
        rowClassName={(record) => (selectedRemittanceIds.includes(record.id) ? "cod-remittance-row-selected" : "")}
        locale={{ emptyText: "No order remittances found" }}
      />
    </div>
  );

  const remittedBatchColumns: ResponsiveColumnsType<CodRemittanceBatch> = [
    {
      title: "Date",
      key: "date",
      width: 110,
      render: (_, batch) => <span className="text-xs text-muted">{batch.remittanceDate ? formatDate(batch.remittanceDate) : "â€”"}</span>,
    },
    {
      title: "Seller / CRF",
      key: "seller",
      width: 250,
      render: (_, batch) => (
        <div>
          <div className="text-sm font-medium text-foreground">{batch.sellerName || batch.sellerEmail || "Seller"}</div>
          <div className="text-xs text-muted">{batch.batchNumber}</div>
        </div>
      ),
    },
    {
      title: "UTR",
      dataIndex: "utrNumber",
      key: "utr",
      width: 160,
      render: (value) => <span className="text-xs text-muted">{value || "â€”"}</span>,
    },
    {
      title: "Settlement breakdown",
      key: "breakdown",
      width: 240,
      render: (_, batch) => {
        const total = Number(batch.remittedAmount ?? 0);
        const manualPayout = Number(batch.manualPayout ?? 0);
        const creditAdjusted = Number(batch.creditAdjusted ?? 0);
        const bankPayout = Number(batch.bankPayout ?? 0);
        return (
          <div className="space-y-0.5 whitespace-nowrap text-xs tabular-nums">
            <div className="font-semibold text-foreground">Total settled: {formatCurrency(total)}</div>
            {manualPayout > 0 && <div className="text-muted">Manual payout: {formatCurrency(manualPayout)}</div>}
            {creditAdjusted > 0 && <div className="text-violet-700">Credit settlement: {formatCurrency(creditAdjusted)}</div>}
            {bankPayout > 0 && creditAdjusted > 0 && <div className="text-emerald-700">Bank payout: {formatCurrency(bankPayout)}</div>}
          </div>
        );
      },
    },
    {
      title: "AWBs",
      dataIndex: "totalAwbs",
      key: "awbs",
      width: 80,
      align: "right",
      render: (value) => <span className="text-sm tabular-nums">{value}</span>,
    },
    {
      title: "Report",
      key: "report",
      width: 80,
      align: "center",
      render: (_, batch) => (
        <Tooltip title="Download AWB report">
          <button
            type="button"
            onClick={() => void codRemittanceApi.downloadBatchReport(batch.id, `${batch.batchNumber}.xls`).catch(() => message.error("Report download failed"))}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border-light text-muted hover:border-primary hover:text-primary"
            aria-label={`Download ${batch.batchNumber} report`}
          >
            <Download size={15} />
          </button>
        </Tooltip>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        icon={HandCoins}
        title="COD Remittance"
        subtitle="Track and process COD settlements"
        stats={
          statsData
            ? [
                {
                  icon: Clock,
                  iconColor: "text-orange-500",
                  value: statsData.totalPending,
                  label: "pending (₹)",
                },
                {
                  icon: CheckCircle2,
                  iconColor: "text-emerald-500",
                  value: statsData.todayCredited,
                  label: "today credited (₹)",
                },
                {
                  icon: IndianRupee,
                  iconColor: "text-blue-500",
                  value: statsData.totalCredited,
                  label: "total credited (₹)",
                },
                {
                  icon: Users,
                  iconColor: "text-purple-500",
                  value: statsData.usersWithPending,
                  label: "users pending",
                },
              ]
            : undefined
        }
        filtersExtra={
          !isMobile ? (
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setCsvModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-border-light text-muted hover:text-foreground hover:border-foreground/20 bg-background-elevated transition-colors"
              >
                <Upload size={13} />
                Upload CSV
              </button>
              <Popover
                open={autoCreditOpen}
                onOpenChange={setAutoCreditOpen}
                trigger="click"
                placement="bottomRight"
                content={
                  <div className="w-56 space-y-3">
                    <p className="text-xs text-muted">
                      Credit all pending remittances older than:
                    </p>
                    <div className="flex items-center gap-2">
                      <InputNumber
                        min={1}
                        max={365}
                        value={autoCreditDays}
                        onChange={(v) => v && setAutoCreditDays(v)}
                        size="small"
                        className="w-20"
                      />
                      <span className="text-sm text-foreground">days</span>
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        onClick={() => setAutoCreditOpen(false)}
                        className="px-2.5 py-1 text-xs rounded border border-border-light text-muted hover:text-foreground transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={handleAutoCredit}
                        disabled={autoCredit.isPending}
                        className="px-2.5 py-1 text-xs rounded bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors"
                      >
                        {autoCredit.isPending ? "Processing…" : "Credit Now"}
                      </button>
                    </div>
                  </div>
                }
              >
                <button
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-border-light text-muted hover:text-foreground hover:border-foreground/20 bg-background-elevated transition-colors"
                >
                  <Zap size={13} />
                  Auto-Credit
                </button>
              </Popover>
              <button
                type="button"
                onClick={openGlobalCycle}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-border-light text-muted hover:text-foreground hover:border-foreground/20 bg-background-elevated transition-colors"
              >
                <CalendarDays size={13} />
                Remittance Cycle
              </button>
              <button
                onClick={handleExport}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-border-light text-muted hover:text-foreground hover:border-foreground/20 bg-background-elevated transition-colors"
              >
                <Download size={13} />
                Export
              </button>
            </div>
          ) : undefined
        }
        filters={
          <CollapsibleFilters
            activeCount={
              [filters.draft.status].filter(Boolean).length +
              (filters.draft.dateFrom || filters.draft.dateTo ? 1 : 0)
            }
            onApply={filters.apply}
            onClearAll={filters.clearAll}
            primary={[
              {
                key: "search",
                label: "Search",
                width: "260px",
                render: (
                  <Input
                    placeholder="Order, AWB, or email..."
                    prefix={<Search size={14} className="text-muted" />}
                    value={filters.draft.search}
                    onChange={(e) => filters.setFilter("search", e.target.value)}
                    allowClear
                    size="middle"
                  />
                ),
              },
              {
                key: "status",
                label: "Status",
                width: "140px",
                render: (
                  <Select
                    allowClear
                    placeholder="All"
                    value={filters.draft.status}
                    onChange={(v) => filters.setFilter("status", v || undefined)}
                    className="w-full"
                    size="middle"
                    options={[
                      { label: "Pending", value: "pending" },
                      { label: "Credited", value: "credited" },
                    ]}
                  />
                ),
              },
            ]}
            secondary={[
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
                          value={filters.draft.dateFrom ? dayjs(filters.draft.dateFrom) : null}
                          onChange={(d) => filters.setFilter("dateFrom", d?.format("YYYY-MM-DD"))}
                          disabledDate={(date) => Boolean(
                            filters.draft.dateTo && date.isAfter(dayjs(filters.draft.dateTo), "day")
                          )}
                          size="middle"
                        />
                        <DatePicker
                          className="w-full"
                          placeholder="To date"
                          value={filters.draft.dateTo ? dayjs(filters.draft.dateTo) : null}
                          onChange={(d) => filters.setFilter("dateTo", d?.format("YYYY-MM-DD"))}
                          disabledDate={(date) => Boolean(
                            filters.draft.dateFrom && date.isBefore(dayjs(filters.draft.dateFrom), "day")
                          )}
                          size="middle"
                        />
                      </div>
                    )}
                  </div>
                ),
              },
            ]}
            extra={
              isMobile ? (
                <div className="flex items-center gap-2">
                  <Tooltip title="Remittance Cycle">
                    <button
                      type="button"
                      onClick={openGlobalCycle}
                      className="p-2 rounded-lg border border-border-light text-muted hover:text-foreground hover:border-foreground/20 bg-background-elevated transition-colors"
                    >
                      <CalendarDays size={14} />
                    </button>
                  </Tooltip>
                  <Dropdown
                    menu={{
                      items: [
                        {
                          key: "csv",
                          icon: <Upload size={14} />,
                          label: "Upload CSV",
                          onClick: () => setCsvModalOpen(true),
                        },
                        {
                          key: "auto",
                          icon: <Zap size={14} />,
                          label: "Auto-Credit",
                          onClick: handleAutoCredit,
                        },
                        {
                          key: "export",
                          icon: <Download size={14} />,
                          label: "Export",
                          onClick: handleExport,
                        },
                      ],
                    }}
                    trigger={["click"]}
                  >
                    <button className="p-2 rounded-lg border border-border-light text-muted hover:text-foreground hover:border-foreground/20 bg-background-elevated transition-colors">
                      <MoreVertical size={14} />
                    </button>
                  </Dropdown>
                </div>
              ) : undefined
            }
          />
        }
      />

      <ResponsiveTable
        columns={userGroupColumns}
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
        pagination={{
          current: pagination?.page ?? 1,
          pageSize: pagination?.limit ?? 20,
          total: pagination?.total ?? 0,
          showTotal: (t, range) => `${range[0]}–${range[1]} of ${t}`,
          onChange: (p, ps) => {
            if (ps !== pageSize) {
              setPageSize(ps);
              setPage(1);
            } else {
              setPage(p);
            }
          },
          showSizeChanger: true,
        }}
        expandable={{
          expandedRowRender: expandedRemittanceTable,
          rowExpandable: (record) => record.remittances.length > 0,
          expandedRowClassName: () => "cod-remittance-expanded-row",
        }}
        scroll={{ x: 1180 }}
        locale={{ emptyText: "No seller remittances found" }}
      />

      <section className="rounded-xl border border-border-light bg-background-elevated">
        <button
          type="button"
          onClick={() => setCompletedSettlementsOpen((open) => !open)}
          className="flex w-full items-center justify-between gap-4 rounded-xl px-4 py-3.5 text-left transition-colors hover:bg-background"
          aria-expanded={completedSettlementsOpen}
          aria-controls="completed-cod-settlements"
        >
          <div>
            <h2 className="text-sm font-semibold text-foreground">Completed COD settlements</h2>
            <p className="mt-1 text-xs text-muted">Manual bank payouts and credit-settlement offsets are shown separately for every completed CRF.</p>
          </div>
          <ChevronDown
            size={18}
            className={`shrink-0 text-muted transition-transform ${completedSettlementsOpen ? "rotate-180" : ""}`}
            aria-hidden="true"
          />
        </button>

        {completedSettlementsOpen && (
          <div id="completed-cod-settlements" className="border-t border-border-light p-4 pt-3">
            <ResponsiveTable
              columns={remittedBatchColumns}
              dataSource={remittedBatches}
              rowKey="id"
              loading={batchesLoading}
              size="small"
              pagination={false}
              scroll={{ x: 980 }}
              locale={{ emptyText: "No completed COD settlements" }}
            />
          </div>
        )}
      </section>

      <Modal
        title="Remittance Cycle"
        open={cycleOpen}
        onCancel={() => setCycleOpen(false)}
        footer={null}
        width={440}
        destroyOnClose
      >
        <div className="space-y-4 pt-1">
          <p className="text-xs leading-5 text-muted">
            Choose who this COD payout cycle applies to and how the expected remittance date is calculated.
          </p>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-muted">Applies to</label>
            <Segmented
              block
              value={cycleScope}
              options={[
                { label: "All sellers", value: "all" },
                { label: "Specific seller", value: "specific" },
              ]}
              onChange={(value) => {
                const scope = value as "all" | "specific";
                setCycleScope(scope);
                if (scope === "all") setCycleScopeUserId(null);
              }}
            />
          </div>

          {cycleScope === "specific" && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-muted">Seller</label>
              <Select
                showSearch
                allowClear
                loading={sellersLoading}
                value={cycleScopeUserId ?? undefined}
                onChange={(value) => value ? selectCycleSeller(value) : setCycleScopeUserId(null)}
                placeholder="Search by seller name or email"
                optionFilterProp="label"
                className="w-full"
                options={sellers.map((seller) => {
                  const name = seller.businessName || seller.name || "Seller";
                  return {
                    value: seller.id,
                    label: seller.email ? `${name} - ${seller.email}` : name,
                  };
                })}
              />
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-muted">Remittance type</label>
            <Segmented
              block
              value={cycleType}
              options={[
                { label: "D+X (after collection)", value: "dplus" },
                { label: "Weekly (fixed day)", value: "weekly" },
              ]}
              onChange={(value) => setCycleType(value as "dplus" | "weekly")}
            />
          </div>

          {cycleType === "dplus" ? (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-muted">Days after collection</label>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-muted">D+</span>
                <InputNumber
                  min={0}
                  max={365}
                  value={cycleDays}
                  onChange={(value) => setCycleDays(Number(value ?? 0))}
                  className="w-24"
                />
                <span className="text-sm text-muted">days</span>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-muted">Remittance day</label>
                <Select
                  value={cycleWeekday}
                  onChange={setCycleWeekday}
                  className="w-full"
                  options={WEEKDAYS.map((day, index) => ({ label: day, value: index }))}
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-muted">COD hold buffer</label>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-muted">Hold the latest</span>
                  <InputNumber
                    min={0}
                    max={30}
                    value={cycleHoldDays}
                    onChange={(value) => setCycleHoldDays(Number(value ?? 0))}
                    className="w-20"
                  />
                  <span className="text-sm text-muted">days before payout</span>
                </div>
                <p className="mt-1.5 text-[11px] leading-4 text-muted">
                  Orders remain in the next weekly window until they have passed this buffer.
                </p>
              </div>
            </div>
          )}

          <div className="rounded-md border border-dashed border-border-light bg-background px-3 py-2.5 text-xs leading-5 text-muted">
            {cyclePreview.text}
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setCycleOpen(false)}
              className="px-3 py-2 text-xs font-medium text-muted hover:text-foreground transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleUpdateCycle}
              disabled={updateCycle.isPending || updateSellerCycle.isPending || (cycleScope === "specific" && !cycleScopeUserId)}
              className="rounded-md bg-primary px-3.5 py-2 text-xs font-semibold text-white hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
            >
              {updateCycle.isPending || updateSellerCycle.isPending ? "Saving..." : "Save Cycle"}
            </button>
          </div>
        </div>
      </Modal>

      <CreditModal
        open={!!creditTarget}
        onClose={() => setCreditTarget(null)}
        remittance={creditTarget}
      />

      <NotesModal
        open={!!notesTarget}
        onClose={() => setNotesTarget(null)}
        remittance={notesTarget}
      />

      <SettlementCsvModal open={csvModalOpen} onClose={() => setCsvModalOpen(false)} />

      <Modal
        title="Bulk settle COD remittances"
        open={bulkSettleOpen}
        onCancel={() => setBulkSettleOpen(false)}
        onOk={handleBulkSettle}
        confirmLoading={confirmSettlement.isPending || bulkCreditSettling}
        okButtonProps={{ disabled: bulkMode === "credit" && (bulkCreditLoading || !!bulkCreditError || !bulkCreditSummary.length) }}
        okText="Mark as Settled"
        destroyOnClose
      >
        <Segmented block value={bulkMode} onChange={(value) => setBulkMode(value as "manual" | "credit")} options={[{ label: "Manual payout", value: "manual" }, { label: "Credit adjustment", value: "credit" }]} className="mb-4" />
        <div className="space-y-3">
          <div className="rounded-lg border border-border-light bg-background p-3 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted">Selected orders</span>
              <span className="font-semibold text-foreground tabular-nums">{selectedPendingRemittances.length}</span>
            </div>
            <div className="mt-2 flex items-center justify-between gap-3">
              <span className="text-muted">Total remittable</span>
              <span className="font-semibold text-emerald-600 tabular-nums">{formatCurrency(selectedRemittableTotal)}</span>
            </div>
          </div>
          {bulkMode === "credit" ? (
            bulkCreditLoading ? <div className="py-4 text-center">Loading credit summary...</div> : bulkCreditError ? <Alert type="error" showIcon message="Credit summary unavailable" description={bulkCreditError} /> : !bulkCreditSummary.length ? <Alert type="warning" showIcon message="No remittance summary returned" description="Refresh the remittance list and select the pending orders again." /> : <div className="rounded-lg border border-border-light bg-background p-3 text-sm space-y-2">
              {bulkCreditSummary.map((item) => <div key={item.userId} className="border-b border-border-light pb-2 last:border-0"><div className="font-medium">{item.seller.name || item.seller.email || item.userId}</div><div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs"><span>Assigned limit</span><b>{formatCurrency(item.assignedLimit)}</b><span>Used credit</span><b>{formatCurrency(item.usedCredit)}</b><span>Available credit</span><b className="text-emerald-600">{formatCurrency(item.availableCredit)}</b><span>Total remittance</span><b>{formatCurrency(item.totalRemittance)}</b><span>Adjusted against credit</span><b className="text-emerald-600">{formatCurrency(item.creditAdjustment)}</b><span>Credit limit after settlement</span><b>{formatCurrency(item.assignedLimit)}</b><span>Used credit after settlement</span><b>{formatCurrency(item.usedCreditAfterSettlement)}</b><span>Available credit after settlement</span><b className="text-emerald-600">{formatCurrency(item.availableCreditAfterSettlement)}</b><span>Bank payout</span><b>{formatCurrency(item.bankPayout)}</b></div></div>)}
            </div>
          ) : <Alert
            type="info"
            showIcon
            message="Offline COD payout"
            description="This records that the payout was transferred outside the panel. It does not add money to the seller wallet."
          />}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-muted">UTR / bank reference</label>
            <Input
              value={bulkUtrNumber}
              onChange={(event) => setBulkUtrNumber(event.target.value)}
              placeholder="Enter payout reference"
              autoFocus
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
