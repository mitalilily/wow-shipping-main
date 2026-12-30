import CourierBrandLogo from "@/components/common/CourierBrandLogo";
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  Alert,
  Button,
  Checkbox,
  DatePicker,
  Drawer,
  Dropdown,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  message,
} from "antd";
import {
  Filter,
  Download,
  RefreshCw,
  Columns3,
  Search,
  MoreHorizontal,
  MapPin,
  Copy,
} from "lucide-react";
import dayjs from "dayjs";
import { useAdminOrders } from "./queries";
import { ordersApi } from "./api";
import { useUsers } from "@/features/users/queries";
import { useCan } from "@/contexts/AuthContext";
import { useDebounce } from "@/hooks/useDebounce";
import { reportsApi } from "@/features/reports/api";
import { api } from "@/lib/api";
import { downloadBlob, formatCurrency } from "@/lib/utils";
import type { OrderListItem } from "./types";
import { STATUS_CONFIG } from "./config";
import { OrderListHeader, OrderListDrawer, OrderTotals } from "./OrderWorkspace";
import { lazy, Suspense } from "react";
const DomesticBulkUpload = lazy(() => import("@/features/operations/OrderWorkflowPage"));
import DomesticTracking from "@/features/order-tracking";

const bookingStages = [
  ["new", "New"],
  ["pickup", "Pending Pickup"],
  ["transit", "In Transit"],
];
const journeyStages = [
  ["out", "Out For Delivery"],
  ["cpc", "CPC"],
  ["delivered", "Delivered"],
  ["ndr", "NDR"],
];
const moreStages = [
  ["all", "All Orders"],
  ["rto", "RTO"],
  ["cancelled", "Cancelled"],
  ["damaged", "Damaged"],
  ["lost", "Lost"],
];
const stageStatuses: Record<string, string[]> = {
  new: ["draft", "ready_to_ship"],
  pickup: ["created", "processing", "booked", "pickup_initiated"],
  transit: ["shipped", "in_transit"],
  out: ["out_for_delivery"],
  delivered: ["delivered"],
  ndr: ["ndr"],
  rto: ["rto_initiated", "rto_in_transit", "rto_delivered"],
  cancelled: ["cancelled"],
  lost: ["lost"],
};
export default function OrdersPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const stage = params.get("stage") || "all";
  const [search, setSearch] = useState(params.get("search") ?? "");
  useEffect(() => {
    setSearch(params.get("search") ?? "");
    setPage(1);
  }, [params.get("search")]);
  const orderType = ["B2C", "B2B"].includes(params.get("type") || "") ? params.get("type")! : undefined;
  const [page, setPage] = useState(1),
    [limit, setLimit] = useState(25);
  const [selected, setSelected] = useState<string[]>([]),
    [filterOpen, setFilterOpen] = useState(false),
    [hidden, setHidden] = useState<string[]>([]),
    [busy, setBusy] = useState(false);
  const [seller, setSeller] = useState<string>(),
    [payment, setPayment] = useState<string>(),
    [dates, setDates] = useState<[string, string]>();
  const [filters, setFilters] = useState<{
    userId?: string;
    paymentType?: string;
    dateFrom?: string;
    dateTo?: string;
  }>({});
  const debounced = useDebounce(search);
  const canBook = useCan("order.update_status"),
    canCancel = useCan("order.cancel");
  const users = useUsers({ limit: 500 }, { enabled: filterOpen });
  const query = useAdminOrders({
    ...filters,
    search: debounced || undefined,
    stage,
    status: params.get("status") ?? undefined,
    orderType,
    page,
    limit,
    expand: ["user", "pickupAddress", "courier"],
  });
  const rows = query.data?.orders ?? [],
    counts = query.data?.stageCounts ?? {};
  function showTracking(awb: string) {
    const next = new URLSearchParams(params);
    next.set("panel", "track");
    next.set("awb", awb);
    setParams(next);
  }
  function switchStage(value: string) {
    const next = new URLSearchParams(params);
    next.set("stage", value);
    next.delete("status");
    setParams(next);
    setSelected([]);
    setPage(1);
  }
  async function document(kind: string, ids = selected) {
    if (!ids.length) {
      message.info("Select booked shipments first");
      return;
    }
    setBusy(true);
    try {
      const response = await api.post(
        "/orders/documents",
        { kind, orderIds: ids },
        { responseType: "blob" },
      );
      downloadBlob(response.data, `WOW-${kind}.pdf`);
      const skipped = Number(
        response.headers["x-wowshipping-skipped-count"] ?? 0,
      );
      if (skipped)
        message.warning(`${skipped} selected labels could not be generated`);
    } catch (e: any) {
      message.error(
        e.response?.data?.error || "Unable to generate shipment documents",
      );
    } finally {
      setBusy(false);
    }
  }
  async function sync() {
    const ids = selected.length ? selected : rows.map((r) => r.id);
    if (!ids.length) {
      message.info("No shipments to sync");
      return;
    }
    setBusy(true);
    try {
      const totals = { updated: 0, errors: 0, skipped: 0 };
      for (let i = 0; i < ids.length; i += 25) {
        const { data } = await api.post("/orders/sync-job", {
          orderIds: ids.slice(i, i + 25),
        });
        totals.updated += Number(data.updated ?? 0);
        totals.errors += Number(data.errors ?? 0);
        totals.skipped += Number(data.skipped ?? 0);
      }
      message.info(
        `${totals.updated} updated; ${totals.errors} errors; ${totals.skipped} skipped`,
      );
      await query.refetch();
    } catch (e: any) {
      message.error(e.response?.data?.error || "Shipment sync failed");
    } finally {
      setBusy(false);
    }
  }
  async function exportOrders() {
    setBusy(true);
    try {
      await reportsApi.downloadCsv(
        "orders",
        [
          "orderId",
          "sellerCompany",
          "awb",
          "customerName",
          "customerPhone",
          "serviceProvider",
          "status",
          "orderAmount",
          "totalCharge",
          "orderDate",
        ],
        {
          userId: filters.userId,
          paymentType: filters.paymentType ? [filters.paymentType] : undefined,
          from: filters.dateFrom,
          to: filters.dateTo,
          search: debounced,
          orderType,
          ...(stageStatuses[stage] ? { status: stageStatuses[stage] } : {}),
        },
        "xlsx",
      );
    } catch (e: any) {
      message.error(e.message);
    } finally {
      setBusy(false);
    }
  }
  function address(row: OrderListItem) {
    Modal.info({
      title: row.deliveryAddress.contactName,
      content: (
        <div className="space-y-2 text-sm">
          <p>{row.deliveryAddress.phone}</p>
          <p>
            {[
              row.deliveryAddress.addressLine1,
              row.deliveryAddress.addressLine2,
              row.deliveryAddress.city,
              row.deliveryAddress.state,
              row.deliveryAddress.pincode,
            ]
              .filter(Boolean)
              .join(", ")}
          </p>
        </div>
      ),
    });
  }
  const columns = [
    {
      title: "Order",
      key: "order",
      width: 195,
      render: (_: unknown, r: OrderListItem) => (
        <div>
          <Link to={`/orders/${r.id}`}>
            <strong>Order #{r.orderId}</strong>
          </Link>
          <p className="portal-row-secondary">
            {dayjs(r.createdAt).format("DD MMM YYYY")} · {String(r.orderType || "B2C").toUpperCase()}
          </p>
        </div>
      ),
    },
    {
      title: "Seller",
      key: "seller",
      width: 190,
      render: (_: unknown, r: OrderListItem) => (
        <div>
          <strong>{r.user?.businessName || r.user?.name || "Seller"}</strong>
          <p className="portal-row-secondary">
            {[r.user?.sellerCode, r.pickupAddress?.nickname].filter(Boolean).join(" · ") || "Pickup pending"}
          </p>
        </div>
      ),
    },
    {
      title: "Recipient",
      key: "customer",
      width: 175,
      render: (_: unknown, r: OrderListItem) => (
        <div className="flex gap-3">
          <span className="portal-avatar shrink-0 !rounded-lg !bg-orange-100 !text-orange-600">
            {(r.deliveryAddress.contactName || "CU").slice(0, 2).toUpperCase()}
          </span>
          <div>
            <strong>{r.deliveryAddress.contactName}</strong>
            <p className="portal-row-secondary">
              {[r.deliveryAddress.city, r.deliveryAddress.pincode].filter(Boolean).join(" · ") || r.deliveryAddress.phone}
            </p>
            <button
              className="portal-inline-link mt-1"
              onClick={() => address(r)}
            >
              View address <MapPin size={12} className="inline" />
            </button>
          </div>
        </div>
      ),
    },
    {
      title: "Package",
      key: "package",
      width: 185,
      render: (_: unknown, r: OrderListItem) => (
        <div>
          <strong>{(Number(r.weight) / 1000).toFixed(2)} kg</strong>
          <p className="portal-row-secondary">
            {r.length ?? "—"} × {r.breadth ?? "—"} × {r.height ?? "—"} cm
          </p>
          <button
            className="portal-inline-link block mt-1"
            onClick={() =>
              Modal.info({
                title: "Products",
                content: (
                  <div>
                    {r.products?.map((p, i) => (
                      <p key={i}>
                        {p.name} × {p.quantity} · {formatCurrency(p.unitPrice)}
                      </p>
                    ))}
                  </div>
                ),
              })
            }
          >
            View Products
          </button>
        </div>
      ),
    },
    {
      title: "Status",
      key: "status",
      width: 145,
      render: (_: unknown, r: OrderListItem) => (
        <div>
          <Tag color={STATUS_CONFIG[r.status]?.color ?? "blue"}>
            {["draft", "ready_to_ship"].includes(r.status)
              ? "New"
              : (STATUS_CONFIG[r.status]?.label ?? r.status)}
          </Tag>
          {r.awb && Number(r.rate?.totalCharge) > 0 && <p className="portal-row-secondary">{formatCurrency(r.rate.totalCharge)} shipping</p>}
        </div>
      ),
    },
    {
      title: "Courier / AWB",
      key: "courier",
      width: 175,
      render: (_: unknown, r: OrderListItem) => (
        <div>
          <span className="inline-flex items-center gap-2">{(r.courierName || r.courier?.name) && <CourierBrandLogo size="sm" name={r.courierName || r.courier?.name || undefined} logoUrl={r.courierLogo} />}<strong>{r.courierName || r.courier?.name || (r.awb ? "Courier service" : "Awaiting booking")}</strong></span>
          {r.awb && <Space size={4}><Button type="link" size="small" className="!px-0" onClick={() => navigate(`/order-tracking?awb=${encodeURIComponent(r.awb!)}`)}>{r.awb}</Button><Button type="text" size="small" aria-label={`Copy AWB ${r.awb}`} title="Copy AWB" icon={<Copy size={13} />} onClick={async () => { try { await navigator.clipboard.writeText(r.awb!); message.success("AWB copied"); } catch { message.error("Could not copy AWB"); } }} /></Space>}
        </div>
      ),
    },
    {
      title: "Amount",
      key: "amount",
      width: 135,
      align: "right" as const,
      render: (_: unknown, r: OrderListItem) => (
        <div className="order-amount-cell">
          <strong>{formatCurrency(r.orderAmount)}</strong>
          <Tag color={r.paymentType === "cod" ? "orange" : "green"}>
            {r.paymentType === "cod" ? "COD" : "Prepaid"}
          </Tag>
        </div>
      ),
    },
    {
      title: "Actions",
      key: "action",
      width: 170,
      fixed: "right" as const,
      render: (_: unknown, r: OrderListItem) => (
        <Space>
          {!r.awb && ["draft", "ready_to_ship"].includes(r.status) ? (
            <Button
              type="primary"
              disabled={!canBook}
              onClick={() => navigate(`/orders/create?type=${String(r.orderType).toUpperCase() === "B2B" ? "B2B" : "B2C"}&draft=${r.id}`)}
            >
              Edit / Book
            </Button>
          ) : r.awb ? (
            <Button
              onClick={() => void document("labels", [r.id])}
            >
              Label
            </Button>
          ) : <Button onClick={() => navigate(`/orders/${r.id}`)}>View</Button>}
          <Dropdown
            trigger={["click"]}
            menu={{
              items: [
                { key: "view", label: "View Details" },
                ...(!r.awb && ["draft", "ready_to_ship"].includes(r.status) ? [{ key: "delete-draft", label: "Delete Draft", danger: true }] : []),
                { key: "track", label: "Track Shipment", disabled: !r.awb },
                { key: "labels", label: "Print Label", disabled: !r.awb },
                { key: "invoices", label: "Print Invoice", disabled: !r.awb },
                {
                  key: "manifest",
                  label: "Download Manifest",
                  disabled: !r.awb,
                },
                { key: "pickup", label: "Request Pickup", disabled: !r.awb },
                {
                  key: "cancel",
                  label: "Cancel Order",
                  danger: true,
                  disabled:
                    !canCancel ||
                    ["delivered", "cancelled", "rto_delivered"].includes(
                      r.status,
                    ),
                },
              ],
              onClick: ({ key }) => {
                if (key === "view") navigate(`/orders/${r.id}`);
                else if (key === "delete-draft") Modal.confirm({
                  title: "Delete this draft?",
                  content: "Only this unbooked draft will be removed. Booked shipment history cannot be deleted.",
                  okText: "Delete draft",
                  okButtonProps: { danger: true },
                  onOk: async () => { await ordersApi.deleteDraft(r.id); message.success("Draft deleted"); await query.refetch(); },
                });
                else if (key === "track") showTracking(r.awb);
                else if (key === "pickup")
                  navigate("/pickup-requests?create=1");
                else if (key === "cancel")
                  Modal.confirm({
                    title: "Cancel this shipment?",
                    content:
                      "Cancellation follows the configured courier and wallet reversal rules.",
                    onOk: async () => {
                      await ordersApi.cancelOrder(r.id);
                      await query.refetch();
                    },
                  });
                else void document(key, [r.id]);
              },
            }}
          >
            <Button
              aria-label={`More actions for ${r.orderId}`}
              icon={<MoreHorizontal size={16} />}
            />
          </Dropdown>
        </Space>
      ),
    },
  ];
  return (
    <div className="order-workspace">
      <OrderListHeader canCreate={canBook} />
      <section className="portal-panel">
      <OrderTotals metrics={[
        { label: "Total", value: Object.values(counts).reduce((total, count) => total + count, 0) },
        { label: "Pending pickup", value: counts.pickup ?? 0, tone: "warning" },
        { label: "In transit", value: counts.transit ?? 0, tone: "active" },
        { label: "Delivered", value: counts.delivered ?? 0, tone: "delivered" },
        { label: "RTO", value: counts.rto ?? 0, tone: "warning" },
        { label: "Cancelled", value: counts.cancelled ?? 0 },
      ]} />
      <div className="order-table-toolbar">
        <Input
          aria-label="Search domestic orders"
          prefix={<Search size={15} />}
          placeholder="Order ID, AWB, or customer"
          allowClear
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
            setSelected([]);
          }}
        />
        <Select aria-label="Shipment status" className="order-status-filter"
          value={params.get("status") ? undefined : stage}
          placeholder={params.get("status")?.replace(/_/g, " ") || "All statuses"}
          options={[["all","All statuses"], ...bookingStages, ...journeyStages, ...moreStages.filter(([key]) => key !== "all")].map(([value, label]) => ({
            value, label: value === "all" ? label : `${label} (${counts[value] ?? 0})`,
          }))}
          onChange={switchStage}
        />
        <Select
          aria-label="Domestic shipment type"
          className="order-type-filter"
          value={orderType ?? "all"}
          options={[{ value: "all", label: "B2C & B2B" }, { value: "B2C", label: "B2C" }, { value: "B2B", label: "B2B" }]}
          onChange={value => {
            const next = new URLSearchParams(params);
            if (value === "all") next.delete("type");
            else next.set("type", value);
            setParams(next);
            setPage(1);
            setSelected([]);
          }}
        />
        <Button icon={<Filter size={14} />} onClick={() => setFilterOpen(true)}>
          More filters
        </Button>
        <Button
          icon={<Download size={14} />}
          loading={busy}
          onClick={() => void exportOrders()}
        >
          Export
        </Button>
        <Button
          icon={<RefreshCw size={14} />}
          loading={busy}
          disabled={!canBook}
          onClick={() => void sync()}
        >
          Sync status
        </Button>
        <Dropdown
          trigger={["click"]}
          dropdownRender={() => (
            <div className="rounded-xl bg-background-elevated border border-border-light p-4 shadow-lg">
              <div className="grid gap-2">
                {columns.map((c) => (
                  <Checkbox
                    key={c.key}
                    checked={!hidden.includes(c.key)}
                    onChange={(e) =>
                      setHidden((old) =>
                        e.target.checked
                          ? old.filter((k) => k !== c.key)
                          : [...old, c.key],
                      )
                    }
                  >
                    {c.title}
                  </Checkbox>
                ))}
              </div>
            </div>
          )}
        >
          <Button
            aria-label="Column visibility"
            icon={<Columns3 size={16} />}
          />
        </Dropdown>
        <Button
          aria-label="Refresh orders"
          icon={<RefreshCw size={16} />}
          onClick={() => void query.refetch()}
        />
      </div>
      {!!selected.length && (
        <div className="order-table-toolbar order-selection-bar">
          <b>{selected.length} selected</b>
          <Button onClick={() => void document("labels")}>Print Labels</Button>
          <Button onClick={() => void document("invoices")}>
            Print Invoices
          </Button>
          <Button onClick={() => void document("manifest")}>
            Download Manifest
          </Button>
        </div>
      )}
      {query.isError && (
        <Alert
          type="error"
          message="Unable to load orders"
          className="mx-5 mb-4"
        />
      )}
      <p className="order-table-scroll-hint">Scroll the table sideways to see courier, amount and actions.</p>
      <Table
        className="portal-data-table"
        rowKey="id"
        loading={query.isLoading}
        dataSource={rows}
        columns={columns.filter((c) => !hidden.includes(c.key))}
        rowSelection={{
          selectedRowKeys: selected,
          onChange: (keys) => setSelected(keys as string[]),
          getCheckboxProps: order => {
            const label = `Select order ${order.orderId}`;
            return { title: label, "aria-label": label };
          },
        }}
        locale={{ emptyText: "No domestic orders match these filters" }}
        scroll={{ x: 1420 }}
        pagination={{
          current: page,
          pageSize: limit,
          total: query.data?.pagination.total ?? 0,
          showSizeChanger: true,
          pageSizeOptions: [10, 25, 50, 100],
          onChange: (p, size) => {
            setPage(size !== limit ? 1 : p);
            setLimit(size);
            setSelected([]);
          },
          showTotal: (n, range) =>
            `Showing ${range[0]}-${range[1]} of ${n} Rows`,
        }}
      />
      <Drawer
        title="Filter Orders"
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        width={430}
        extra={
          <Button
            type="primary"
            onClick={() => {
              setFilters({
                userId: seller,
                paymentType: payment,
                dateFrom: dates?.[0],
                dateTo: dates?.[1],
              });
              setPage(1);
              setFilterOpen(false);
            }}
          >
            Search
          </Button>
        }
      >
        <div className="space-y-5">
          <label className="block text-xs">
            User
            <Select
              className="w-full mt-2"
              placeholder="All Users"
              allowClear
              showSearch
              optionFilterProp="label"
              value={seller}
              onChange={setSeller}
              options={(users.data?.users ?? []).map((u) => ({
                value: u.id,
                label: u.businessName || u.name || u.email || u.id,
              }))}
            />
          </label>
          <label className="block text-xs">
            Payment Mode
            <Select
              className="w-full mt-2"
              placeholder="All"
              allowClear
              value={payment}
              onChange={setPayment}
              options={[
                { value: "prepaid", label: "Prepaid" },
                { value: "cod", label: "COD" },
              ]}
            />
          </label>
          <label className="block text-xs">
            Order Date
            <DatePicker.RangePicker
              className="w-full mt-2"
              onChange={(_, v) =>
                setDates(v[0] && v[1] ? (v as [string, string]) : undefined)
              }
            />
          </label>
          <Button
            onClick={() => {
              setSeller(undefined);
              setPayment(undefined);
              setDates(undefined);
              setFilters({});
              setPage(1);
              setFilterOpen(false);
            }}
          >
            Reset Filters
          </Button>
        </div>
      </Drawer>
      </section>
      <OrderListDrawer kind="track" title="Track domestic shipment"><DomesticTracking /></OrderListDrawer>
      {canBook && <OrderListDrawer kind="upload" title="Bulk upload domestic orders"><Suspense fallback={<p role="status">Loading upload form...</p>}><DomesticBulkUpload /></Suspense></OrderListDrawer>}
    </div>
  );
}
