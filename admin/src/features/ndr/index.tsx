import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Input, Modal, Button } from "antd";
import { AlertTriangle, Search, RotateCcw, ArrowRightLeft, Truck, Loader2, MapPin } from "lucide-react";
import PageHeader from "@/components/common/PageHeader";
import ResponsiveTable, { type ResponsiveColumnsType } from "@/components/common/ResponsiveTable";
import { useNdrOrders, useNdrAction, useOrderTracking } from "@/features/orders/queries";
import { formatCurrency, formatDate } from "@/lib/utils";
import { useDebounce } from "@/hooks/useDebounce";
import type { OrderListItem } from "@/features/orders/types";
import DatePresetFilter, { hasActiveDateFilter, resolveDatePresetRange } from "@/components/common/DatePresetFilter";

const NDR_ACTION_OPTIONS = [
  { value: "reattempt", label: "Reattempt Delivery", icon: <RotateCcw size={14} /> },
  { value: "rto", label: "Return to Origin", icon: <ArrowRightLeft size={14} /> },
  { value: "reschedule", label: "Reschedule", icon: <RotateCcw size={14} /> },
];

function getActionLabel(action?: string) {
  if (action === "reattempt") return "Reattempt Delivery";
  if (action === "rto") return "Return to Origin";
  if (action === "reschedule") return "Reschedule";
  return "NDR Action";
}

function formatScanTime(value?: string) {
  if (!value) return "";
  return new Date(value).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatOrderAmount(value: unknown) {
  const amount = Number(value);
  return Number.isFinite(amount) ? formatCurrency(amount) : formatCurrency(0);
}

export default function NdrPage() {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [datePreset, setDatePreset] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sortField, setSortField] = useState<string | undefined>();
  const [sortOrder, setSortOrder] = useState<"asc" | "desc" | undefined>();
  const debouncedSearch = useDebounce(search);
  const appliedDateRange = resolveDatePresetRange(datePreset, dateFrom, dateTo);
  const { data, isLoading } = useNdrOrders({
    page,
    limit: 20,
    search: debouncedSearch,
    dateFrom: appliedDateRange?.from,
    dateTo: appliedDateRange?.to,
    sortField,
    sortOrder,
  });

  const [actionTarget, setActionTarget] = useState<{ order: OrderListItem; action?: string } | null>(null);
  const [trackingTarget, setTrackingTarget] = useState<OrderListItem | null>(null);
  const [actionRemarks, setActionRemarks] = useState("");
  const [rescheduledDate, setRescheduledDate] = useState("");
  const ndrAction = useNdrAction();
  const trackingQuery = useOrderTracking(trackingTarget?.id);

  const handleAction = () => {
    if (!actionTarget?.action || !actionTarget.order) return;
    if (actionTarget.action === "reschedule" && !rescheduledDate) return;
    ndrAction.mutate(
      {
        id: actionTarget.order.id,
        action: actionTarget.action as "reattempt" | "rto" | "reschedule",
        remarks: actionRemarks,
        ...(actionTarget.action === "reschedule" ? { rescheduledDate } : {}),
      },
      {
        onSuccess: () => {
          setActionTarget(null);
          setActionRemarks("");
          setRescheduledDate("");
        },
      },
    );
  };

  const columns: ResponsiveColumnsType<OrderListItem> = [
    {
      title: "Order ID",
      dataIndex: "orderId",
      key: "orderId",
      width: 140,
      mobileTitle: true,
      render: (val: string) => <span className="font-mono text-xs font-semibold">{val}</span>,
    },
    { title: "AWB", dataIndex: "awb", key: "awb", width: 160, render: (val: string) => <span className="font-mono text-xs">{val}</span> },
    {
      title: "Customer",
      key: "customer",
      width: 160,
      render: (_: unknown, r: OrderListItem) => r.deliveryAddress?.contactName || "—",
    },
    {
      title: "Destination",
      key: "dest",
      width: 140,
      render: (_: unknown, r: OrderListItem) => `${r.deliveryAddress?.city}, ${r.deliveryAddress?.pincode}`,
    },
    { title: "Courier", dataIndex: "serviceProvider", key: "sp", width: 120 },
    {
      title: "Amount",
      dataIndex: "orderAmount",
      key: "amount",
      width: 100,
      sorter: true,
      sortDirections: ["descend", "ascend"] as const,
      render: (val: number) => formatOrderAmount(val),
    },
    {
      title: "NDR Date",
      key: "ndrDate",
      width: 120,
      sorter: true,
      sortDirections: ["descend", "ascend"] as const,
      render: (_: unknown, r: any) => r.ndrAttemptedAt ? formatDate(r.ndrAttemptedAt) : "—",
    },
    {
      title: "Actions",
      key: "actions",
      align: "right" as const,
      width: 280,
      mobileActions: true,
      render: (_: unknown, record: OrderListItem) => (
        <div className="flex flex-wrap justify-end gap-1.5">
          <Button
            size="small"
            icon={<Truck size={14} />}
            onClick={(e: React.MouseEvent) => {
              e.stopPropagation();
              setTrackingTarget(record);
            }}
          >
            Track
          </Button>
          {NDR_ACTION_OPTIONS.map((opt) => (
            <Button
              key={opt.value}
              size="small"
              type={opt.value === "rto" ? "default" : "primary"}
              danger={opt.value === "rto"}
              icon={opt.icon}
              onClick={(e: React.MouseEvent) => {
                e.stopPropagation();
                setRescheduledDate("");
                setActionTarget({ order: record, action: opt.value });
              }}
            >
              {opt.value === "reattempt" ? "Retry" : opt.value === "rto" ? "RTO" : "Reschedule"}
            </Button>
          ))}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        icon={AlertTriangle}
        title="NDR Management"
        subtitle="Non-delivery reports — take action on failed deliveries"
        stats={[
          { label: "Total NDR", value: data?.total ?? 0, icon: AlertTriangle, iconColor: "text-rose-500" },
        ]}
      />

      <div className="flex items-center gap-3 px-1">
        <Input
          placeholder="Search by order ID, AWB, customer..."
          prefix={<Search size={16} className="text-muted-foreground" />}
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          className="max-w-sm"
          allowClear
        />
        <div className="w-[210px]">
          <DatePresetFilter
            preset={datePreset}
            from={dateFrom}
            to={dateTo}
            onPresetChange={(v) => {
              setDatePreset(v);
              setPage(1);
            }}
            onFromChange={(v) => {
              setDateFrom(v);
              setPage(1);
            }}
            onToChange={(v) => {
              setDateTo(v);
              setPage(1);
            }}
          />
        </div>
        {(search || hasActiveDateFilter(datePreset, dateFrom, dateTo)) && (
          <Button
            size="middle"
            onClick={() => {
              setSearch("");
              setDatePreset("");
              setDateFrom("");
              setDateTo("");
              setPage(1);
            }}
          >
            Clear
          </Button>
        )}
      </div>

      <ResponsiveTable
        columns={columns}
        dataSource={data?.orders ?? []}
        rowKey="id"
        loading={isLoading}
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
          current: page,
          pageSize: 20,
          total: data?.total ?? 0,
          onChange: setPage,
          showSizeChanger: false,
        }}
        onRow={(record) => ({
          onClick: () => navigate(`/orders/${record.id}`),
          className: "cursor-pointer",
        })}
      />

      {/* NDR Action Modal */}
      <Modal
        title={`NDR Action: ${getActionLabel(actionTarget?.action)}`}
        open={!!actionTarget}
        onCancel={() => { setActionTarget(null); setActionRemarks(""); setRescheduledDate(""); }}
        onOk={handleAction}
        confirmLoading={ndrAction.isPending}
        okText={`Confirm ${getActionLabel(actionTarget?.action)}`}
        okButtonProps={{
          danger: actionTarget?.action === "rto",
          disabled: actionTarget?.action === "reschedule" && !rescheduledDate,
        }}
      >
        <div className="space-y-3 py-2">
          <div className="text-sm text-muted-foreground">
            Order: <span className="font-mono font-semibold">{actionTarget?.order?.orderId}</span> — AWB: <span className="font-mono">{actionTarget?.order?.awb}</span>
          </div>
          <Input.TextArea
            placeholder="Remarks (optional)"
            value={actionRemarks}
            onChange={(e) => setActionRemarks(e.target.value)}
            rows={3}
          />
          {actionTarget?.action === "reschedule" && (
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                Reschedule date
              </label>
              <Input
                type="date"
                value={rescheduledDate}
                min={new Date().toISOString().slice(0, 10)}
                onChange={(e) => setRescheduledDate(e.target.value)}
              />
            </div>
          )}
          {actionTarget?.action === "rto" && (
            <div className="rounded-md border border-orange-200 bg-orange-50 p-3 text-sm text-orange-700">
              RTO charges will be debited from the merchant's wallet.
            </div>
          )}
        </div>
      </Modal>

      <Modal
        title="Tracking Scans"
        open={!!trackingTarget}
        onCancel={() => setTrackingTarget(null)}
        footer={null}
        width={680}
      >
        <div className="space-y-4 pt-1">
          <div className="rounded-lg border border-border bg-background-muted/40 px-3 py-2 text-sm">
            <span className="font-mono font-semibold">{trackingTarget?.orderId}</span>
            <span className="mx-2 text-muted-foreground">·</span>
            <span className="font-mono">{trackingTarget?.awb || "-"}</span>
          </div>

          {trackingQuery.isLoading ? (
            <div className="flex items-center justify-center py-10">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : (trackingQuery.data ?? []).length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">No tracking scans yet.</p>
          ) : (
            <div className="max-h-[62vh] space-y-0 overflow-y-auto pl-5">
              {(trackingQuery.data ?? []).map((event, index) => {
                const date = event.eventTimestamp || event.createdAt;
                return (
                  <div key={event.id} className="relative border-l border-border-light pb-4 pl-4 last:pb-0">
                    <span className={`absolute -left-[7px] top-1.5 h-3 w-3 rounded-full border-2 ${index === 0 ? "border-primary bg-primary" : "border-border bg-background"}`} />
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">
                        {event.statusText || event.statusCode}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {formatDate(date)} {formatScanTime(date)}
                      </span>
                    </div>
                    {event.remarks ? <p className="mt-1 text-xs text-muted-foreground">{event.remarks}</p> : null}
                    {event.location ? (
                      <p className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground">
                        <MapPin className="h-3 w-3" />
                        {event.location}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
