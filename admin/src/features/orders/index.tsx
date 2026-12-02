import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Tag, Input, Select, Tooltip, Button, message } from "antd";
import {
  Package,
  Search,
  MapPin,
  Truck,
  CheckCircle2,
  PackageX,
  RotateCcw,
  IndianRupee,
  Download,
} from "lucide-react";
import ServiceProviderBadge from "@/components/common/ServiceProviderBadge";
import PageHeader from "@/components/common/PageHeader";
import CollapsibleFilters from "@/components/common/CollapsibleFilters";
import DatePresetFilter, { hasActiveDateFilter, resolveDatePresetRange } from "@/components/common/DatePresetFilter";
import { CopyButton } from "@/components/common/CopyButton";
import { OrderSourceCell } from "@/components/common/OrderSource";
import ResponsiveTable, { type ResponsiveColumnsType } from "@/components/common/ResponsiveTable";
import { formatCurrency, formatDate } from "@/lib/utils";
import { useDebounce } from "@/hooks/useDebounce";
import { useDeferredFilters } from "@/hooks/useDeferredFilters";
import { DEFAULT_PAGE_SIZE } from "@/lib/config";
import { useAdminOrders } from "./queries";
import { useUsers } from "@/features/users/queries";
import type { OrderListItem, OrderStatus } from "./types";
import { STATUS_CONFIG, STATUS_OPTIONS } from "./config";
import { reportsApi } from "@/features/reports/api";

const ORDER_EXPORT_FIELDS = [
  "sellerCode",
  "sellerCompany",
  "orderId",
  "systemOrderId",
  "orderDate",
  "status",
  "orderType",
  "paymentType",
  "serviceProvider",
  "awb",
  "weight",
  "chargeableWeight",
  "orderAmount",
  "codAmount",
  "totalCharge",
  "createdAt",
  "shippedAt",
  "deliveredAt",
] as const;

export default function OrdersPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [sortField, setSortField] = useState<string | undefined>();
  const [sortOrder, setSortOrder] = useState<"asc" | "desc" | undefined>();
  const [exportingCsv, setExportingCsv] = useState(false);

  const filters = useDeferredFilters(
    {
      search: (searchParams.get("search") || "") as string,
      status: (searchParams.get("status") || undefined) as string | undefined,
      orderType: undefined as string | undefined,
      paymentType: undefined as string | undefined,
      userId: undefined as string | undefined,
      datePreset: "" as string,
      dateFrom: "" as string,
      dateTo: "" as string,
    },
    () => setPage(1),
  );
  const debouncedSearch = useDebounce(filters.applied.search);
  const appliedDateRange = resolveDatePresetRange(filters.applied.datePreset, filters.applied.dateFrom, filters.applied.dateTo);

  const { data: usersData } = useUsers({ limit: 500 });
  const userOptions = (usersData?.users ?? []).map((u) => ({
    label: u.businessName || u.name || u.email || u.phone || u.id,
    value: u.id,
  }));

  const { data, isLoading } = useAdminOrders({
    search: debouncedSearch || undefined,
    status: filters.applied.status,
    orderType: filters.applied.orderType,
    paymentType: filters.applied.paymentType,
    userId: filters.applied.userId,
    dateFrom: appliedDateRange?.from,
    dateTo: appliedDateRange?.to,
    page,
    limit: pageSize,
    sortField,
    sortOrder,
    expand: ["user"],
  });

  const orders = data?.orders ?? [];
  const pagination = data?.pagination;
  const stats = data?.stats;

  async function handleExportCsv() {
    if (filters.applied.datePreset === "custom" && !appliedDateRange) {
      message.error("Please select a date range in the page filter");
      return;
    }
    if (
      appliedDateRange?.from &&
      appliedDateRange?.to &&
      new Date(appliedDateRange.to) < new Date(appliedDateRange.from)
    ) {
      message.error("The report end date must be on or after the start date");
      return;
    }
    setExportingCsv(true);
    try {
      await reportsApi.downloadCsv("orders", [...ORDER_EXPORT_FIELDS], {
        ...(appliedDateRange?.from && appliedDateRange?.to ? { from: appliedDateRange.from, to: appliedDateRange.to } : {}),
        ...(debouncedSearch ? { search: debouncedSearch } : {}),
        ...(filters.applied.status ? { status: [filters.applied.status] } : {}),
        ...(filters.applied.orderType ? { orderType: filters.applied.orderType } : {}),
        ...(filters.applied.paymentType ? { paymentType: [filters.applied.paymentType] } : {}),
        ...(filters.applied.userId ? { userId: filters.applied.userId } : {}),
      });
      setExportingCsv(false);
      message.success("Order CSV downloaded");
    } catch (err) {
      message.error((err as Error).message || "Failed to export orders");
    } finally {
      setExportingCsv(false);
    }
  }

  const columns: ResponsiveColumnsType<OrderListItem> = [
    {
      title: "Order",
      key: "order",
      width: 230,
      render: (_, record) => {
        const user = record.user;
        const displayName = user?.businessName || user?.name || user?.email || user?.phone || "—";
        return (
          <div className="min-w-0">
            {/* Seller's reference on top, our shipment number under it — the
                latter is the id the courier knows and the only one that is
                unique across the platform. All three ids are copyable: an admin
                looking at this row is on their way to a courier portal or a
                support thread with one of them. */}
            <div className="flex items-center gap-0.5 min-w-0">
              <span className="text-sm font-semibold text-foreground truncate">
                {record.orderId}
              </span>
              <CopyButton text={record.orderId} title="Copy order ID" />
            </div>
            {record.systemOrderId && (
              <div className="flex items-center gap-0.5 min-w-0">
                <span className="text-[10px] font-mono text-muted/70 truncate">
                  {record.systemOrderId}
                </span>
                <CopyButton text={record.systemOrderId} title="Copy shipment ID" />
              </div>
            )}
            <div className="flex items-center gap-0.5 min-w-0 mt-0.5">
              <span className="text-xs text-muted truncate">
                {user?.sellerCode ? `${user.sellerCode} · ` : ""}{displayName}
              </span>
              {user?.sellerCode && <CopyButton text={user.sellerCode} title="Copy company ID" />}
            </div>
          </div>
        );
      },
    },
    {
      title: "Channel",
      dataIndex: "source",
      key: "source",
      width: 110,
      render: (_: unknown, record: OrderListItem) => <OrderSourceCell source={record.source} />,
    },
    {
      title: "Status",
      dataIndex: "status",
      key: "status",
      width: 140,
      render: (status: OrderStatus, row: OrderListItem) => {
        const config = STATUS_CONFIG[status];
        return (
          <Tag color={row.courierException ? "gold" : config.color} bordered={false}>
            {row.courierException?.label ?? config.label}
          </Tag>
        );
      },
    },
    {
      title: "Type",
      key: "type",
      width: 100,
      render: (_, record) => (
        <div className="flex flex-wrap gap-1">
          <Tag bordered={false} color={record.orderType === "B2B" ? "geekblue" : "purple"}>
            {record.orderType}
          </Tag>
          <Tag bordered={false} color={record.paymentType === "cod" ? "orange" : "green"} className="!text-[10px]">
            {record.paymentType.toUpperCase()}
          </Tag>
        </div>
      ),
    },
    {
      title: "Destination",
      key: "destination",
      width: 160,
      render: (_, record) => (
        <span className="text-sm text-foreground flex items-center gap-1.5">
          <MapPin size={13} className="text-muted shrink-0" />
          <span className="truncate">
            {record.deliveryAddress.city}, {record.deliveryAddress.state}
          </span>
        </span>
      ),
    },
    {
      title: "Provider",
      key: "serviceProvider",
      width: 140,
      render: (_, record) => (
        <ServiceProviderBadge slug={record.serviceProvider} label={record.serviceProvider} />
      ),
    },
    {
      title: "AWB",
      dataIndex: "awb",
      key: "awb",
      width: 160,
      render: (awb: string) =>
        awb ? (
          <div className="flex items-center gap-1">
            <span className="text-xs font-mono text-foreground">{awb}</span>
            <CopyButton text={awb} title="Copy AWB" />
          </div>
        ) : (
          <span className="text-xs text-muted">—</span>
        ),
    },
    {
      title: "Charge",
      key: "charge",
      width: 100,
      align: "right",
      sorter: true,
      sortDirections: ["descend", "ascend"] as const,
      render: (_, record) => (
        <span className="text-sm font-semibold text-foreground tabular-nums">
          {formatCurrency(record.rate.totalCharge)}
        </span>
      ),
    },
    {
      title: "Created",
      key: "createdAt",
      width: 150,
      sorter: true,
      sortDirections: ["descend", "ascend"] as const,
      render: (_, record) => (
        <Tooltip title={record.createdAt}>
          <span className="text-sm text-muted">{formatDate(record.createdAt)}</span>
        </Tooltip>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Package}
        title="Orders"
        subtitle="View and manage all orders across users"
        stats={
          stats
            ? [
                { icon: Package, iconColor: "text-indigo-500", value: stats.total, label: "total" },
                { icon: Truck, iconColor: "text-blue-500", value: stats.shipped + stats.in_transit + stats.out_for_delivery, label: "in transit" },
                { icon: CheckCircle2, iconColor: "text-emerald-500", value: stats.delivered, label: "delivered" },
                { icon: PackageX, iconColor: "text-red-400", value: stats.cancelled, label: "cancelled" },
                { icon: RotateCcw, iconColor: "text-orange-500", value: stats.rto_initiated + stats.rto_delivered, label: "RTO" },
                { icon: IndianRupee, iconColor: "text-emerald-600", value: Math.round(stats.totalRevenue), label: "revenue" },
              ]
            : undefined
        }
        filters={
          <CollapsibleFilters
            activeCount={
              [filters.draft.status, filters.draft.orderType, filters.draft.paymentType, filters.draft.userId].filter(Boolean).length +
              (filters.draft.search ? 1 : 0) +
              (hasActiveDateFilter(filters.draft.datePreset, filters.draft.dateFrom, filters.draft.dateTo) ? 1 : 0)
            }
            onApply={filters.apply}
            onClearAll={filters.clearAll}
            primary={[
              {
                key: "search",
                label: "Search",
                width: "240px",
                render: (
                  <Input
                    prefix={<Search size={14} className="text-muted" />}
                    placeholder="Order ID, AWB, name, city..."
                    value={filters.draft.search}
                    onChange={(e) => filters.setFilter("search", e.target.value)}
                    allowClear
                    className="w-full"
                    size="middle"
                  />
                ),
              },
              {
                key: "status",
                label: "Status",
                width: "160px",
                render: (
                  <Select
                    allowClear
                    placeholder="All statuses"
                    value={filters.draft.status}
                    onChange={(val) => filters.setFilter("status", val || undefined)}
                    className="w-full"
                    size="middle"
                    options={STATUS_OPTIONS}
                  />
                ),
              },
            ]}
            secondary={[
              {
                key: "userId",
                label: "User",
                width: "200px",
                render: (
                  <Select
                    allowClear
                    showSearch
                    optionFilterProp="label"
                    placeholder="All users"
                    value={filters.draft.userId}
                    onChange={(val) => filters.setFilter("userId", val || undefined)}
                    className="w-full"
                    size="middle"
                    options={userOptions}
                  />
                ),
              },
              {
                key: "orderType",
                label: "Order Type",
                width: "130px",
                render: (
                  <Select
                    allowClear
                    placeholder="All types"
                    value={filters.draft.orderType}
                    onChange={(val) => filters.setFilter("orderType", val || undefined)}
                    className="w-full"
                    size="middle"
                    options={[
                      { label: "B2B", value: "B2B" },
                      { label: "B2C", value: "B2C" },
                    ]}
                  />
                ),
              },
              {
                key: "payment",
                label: "Payment",
                width: "130px",
                render: (
                  <Select
                    allowClear
                    placeholder="All"
                    value={filters.draft.paymentType}
                    onChange={(val) => filters.setFilter("paymentType", val || undefined)}
                    className="w-full"
                    size="middle"
                    options={[
                      { label: "Prepaid", value: "prepaid" },
                      { label: "COD", value: "cod" },
                    ]}
                  />
                ),
              },
              {
                key: "date",
                label: "Date",
                width: "210px",
                render: (
                  <DatePresetFilter
                    preset={filters.draft.datePreset}
                    from={filters.draft.dateFrom}
                    to={filters.draft.dateTo}
                    onPresetChange={(v) => filters.setFilter("datePreset", v)}
                    onFromChange={(v) => filters.setFilter("dateFrom", v)}
                    onToChange={(v) => filters.setFilter("dateTo", v)}
                  />
                ),
              },
            ]}
            extra={
              <div className="flex items-center gap-2 sm:gap-3">
                {pagination && (
                  <span className="text-xs text-muted whitespace-nowrap">
                    {pagination.total} order{pagination.total !== 1 ? "s" : ""}
                  </span>
                )}
                <Button
                  disabled={!orders.length}
                  loading={exportingCsv}
                  onClick={handleExportCsv}
                  variant="outlined"
                  size="small"
                  className="sm:!hidden"
                  icon={<Download size={13} />}
                />
                <Button
                  disabled={!orders.length}
                  loading={exportingCsv}
                  onClick={handleExportCsv}
                  variant="outlined"
                  className="!hidden sm:!inline-flex"
                >
                  <Download size={13} />
                  Export CSV
                </Button>
              </div>
            }
          />
        }
      />

      <ResponsiveTable
        columns={columns}
        dataSource={orders}
        rowKey="id"
        loading={isLoading}
        size="middle"
        onChange={(_p, _f, sorter) => {
          if (!Array.isArray(sorter) && sorter.order) {
            const fieldMap: Record<string, string> = { charge: "rate.totalCharge", createdAt: "createdAt" };
            setSortField(fieldMap[sorter.columnKey as string] ?? "createdAt");
            setSortOrder(sorter.order === "ascend" ? "asc" : "desc");
          } else {
            setSortField(undefined);
            setSortOrder(undefined);
          }
        }}
        pagination={
          pagination
            ? {
                current: pagination.page,
                pageSize: pagination.limit,
                total: pagination.total,
                onChange: (p, size) => {
                  if (size !== pageSize) {
                    setPageSize(size);
                    setPage(1);
                  } else {
                    setPage(p);
                  }
                },
                showSizeChanger: true,
                pageSizeOptions: [10, 20, 50, 100],
                showTotal: (total, range) => `${range[0]}–${range[1]} of ${total}`,
              }
            : false
        }
        locale={{ emptyText: "No orders found" }}
        // The real sum of the declared column widths (230+140+100+160+140+160+
        // 100+150). A smaller number squeezes every column below the width it
        // asked for instead of scrolling, which is how the Order column started
        // clipping once it grew a second identifier line.
        scroll={{ x: 1180 }}
        mobileHref={(record) => `/orders/${record.id}`}
        onRow={(record) => ({
          onClick: () => navigate(`/orders/${record.id}`),
          className: "cursor-pointer",
        })}
      />
    </div>
  );
}
