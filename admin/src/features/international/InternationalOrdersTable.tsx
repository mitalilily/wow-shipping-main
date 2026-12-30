import CourierBrandLogo from "@/components/common/CourierBrandLogo";
import { lazy, Suspense, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Alert, Button, Dropdown, Input, Select, Table, Tag } from "antd";
import { ChevronDown, MoreHorizontal, RefreshCw, Search, Copy } from "lucide-react";
import { OrderListDrawer, OrderListHeader, OrderTotals } from "@/features/orders/OrderWorkspace";
const InternationalBulkUpload = lazy(() => import("./InternationalBulkUpload"));
import InternationalTracking from "./InternationalTrackingPage";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { BulkBooking } from "./BulkBooking";
const groups: any = {
  all: [],
  draft: ["draft", "ready"],
  booking_pending: ["booking_pending"],
  booked: ["booked"],
  in_transit: ["picked_up", "in_transit", "customs", "out_for_delivery"],
  delivered: ["delivered"],
  cancelled: ["cancelled"],
};
const names: any = {
  all: "All orders",
  draft: "Drafts / ready",
  booking_pending: "Confirmation pending",
  booked: "Booked",
  in_transit: "In transit",
  delivered: "Delivered",
  cancelled: "Cancelled",
};
export function InternationalOrdersTable() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const requestedStatus = params.get("status") || "all";
  const status = Object.prototype.hasOwnProperty.call(groups, requestedStatus) ? requestedStatus : "all";
  const [sellerId, setSellerId] = useState<string>();
  const [limit, setLimit] = useState(25);
  const [search, setSearch] = useState(params.get("search") || ""),
    [page, setPage] = useState(1),
    [selection, setSelection] = useState<string[]>([]),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [booking, setBooking] = useState(false);
  const q = useQuery({
    queryKey: ["international-order-table"],
    queryFn: async () => {
      const r = (
        await api.get("/international")
      ).data;
      return { rows: r.orders, sellers: r.sellers || [] };
    },
  });
  const rows = q.data?.rows || [];
  const owner = (o: any) =>
    q.data?.sellers.find((s: any) => s.id === o.user_id);
  const request = (
    o: any,
    path: string,
    method = "get",
    body?: any,
    config?: any,
  ) => {
    const url = `/international/sellers/${o.user_id}/workspace${path}`;
    return (api as any)[method](
      url,
      ...(method === "get" || method === "delete" ? [config] : [body, config]),
    );
  };
  const filtered = rows.filter(
    (o: any) =>
      (!sellerId || o.user_id === sellerId) &&
      (status === "all" || groups[status].includes(o.status)) &&
      `${o.reference} ${o.awb || ""} ${o.data?.orderId || ""} ${o.data?.name || ""} ${o.data?.country || ""} ${owner(o)?.seller_code || ""} ${owner(o)?.email || ""}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  const sellerRows = rows.filter((order: any) => !sellerId || order.user_id === sellerId);
  const countStatus = (key: string) => key === "all" ? sellerRows.length : sellerRows.filter((order: any) => groups[key].includes(order.status)).length;
  const selected = rows.filter((o: any) => selection.includes(o.id));
  const allDrafts = selected.length > 0 && selected.every((o: any) => ["draft", "ready"].includes(o.status));
  const error = (e: any) =>
    e?.response?.data?.error || e.message || "Action failed";
  const open = (o: any) => `/orders/create?type=international&shipment=${encodeURIComponent(o.id)}`;
  async function cloneOrder(order: any) {
    setBusy(true);
    setNotice("");
    try {
      const { data } = await request(order, `/international/orders/${order.id}/clone`, "post", {});
      await q.refetch();
      navigate(open(data));
    } catch (e) {
      setNotice(error(e));
    } finally {
      setBusy(false);
    }
  }
  async function deleteOrder(order: any) {
    if (!window.confirm(`Delete draft ${order.data?.orderId || order.reference}? This cannot be undone.`)) return;
    setBusy(true);
    setNotice("");
    try {
      await request(order, `/international/orders/${order.id}`, "delete");
      setSelection(values => values.filter(id => id !== order.id));
      await q.refetch();
      setNotice("Draft deleted.");
    } catch (e) {
      setNotice(error(e));
    } finally {
      setBusy(false);
    }
  }
  function resetSelection() {
    setPage(1);
    setSelection([]);
  }
  function showTracking(awb: string) {
    const next = new URLSearchParams(params);
    next.set("panel", "track");
    next.set("awb", awb);
    setParams(next);
  }
  async function download(kind: string) {
    setBusy(true);
    setNotice("");
    const files: Record<string, Uint8Array> = {},
      failures: string[] = [];
    try {
      const { zipSync, strToU8 } = await import("fflate");
      for (const o of selected) {
        try {
          const r = await request(
            o,
            `/international/orders/${o.id}/documents/${kind}`,
            "get",
            undefined,
            { responseType: "arraybuffer" },
          );
          files[`${o.awb || o.id}-${kind}.pdf`] = new Uint8Array(r.data);
        } catch (e) {
          failures.push(`${o.reference}: ${error(e)}`);
        }
      }
      if (failures.length)
        files["download-errors.txt"] = strToU8(failures.join("\n"));
      if (!Object.keys(files).length) throw Error("No documents available");
      const bytes = zipSync(files, { level: 0 });
      const url = URL.createObjectURL(
        new Blob([bytes as BlobPart], { type: "application/zip" }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = `WOW-international-${kind}s.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(
        `${Object.keys(files).filter((x) => x.endsWith(".pdf")).length} documents downloaded.${failures.length ? " Some documents were unavailable; see download-errors.txt in the ZIP." : ""}`,
      );
    } catch (e) {
      setNotice(error(e));
    } finally {
      setBusy(false);
    }
  }
  async function bulk(action: string) {
    if (
      !window.confirm(
        `${action === "delete" ? "Permanently delete eligible unbooked drafts" : "Cancel eligible orders with the courier"} for ${selected.length} selected order(s)? Booked records are never deleted.`,
      )
    )
      return;
    setBusy(true);
    const results: string[] = [];
    for (const o of selected) {
      try {
        if (action === "delete")
          await request(o, `/international/orders/${o.id}`, "delete");
        else if (o.status === "booking_pending")
          throw Error("Reconcile this pending booking before cancellation.");
        else if (o.status === "cancelled")
          throw Error("This order is already cancelled.");
        else if (o.awb) {
          if (o.carrier !== "shipmozo")
            throw Error(
              "Courier cancellation API is unavailable; contact support.",
            );
          await request(
            o,
            `/international/shipmozo/orders/${o.id}/cancel`,
            "post",
            {},
          );
        } else
          await request(o, `/international/orders/${o.id}/cancel`, "post", {});
        results.push(
          `${o.data?.orderId || o.reference}: ${action === "delete" ? "deleted" : "cancelled"}`,
        );
      } catch (e) {
        results.push(`${o.data?.orderId || o.reference}: ${error(e)}`);
      }
    }
    setNotice(results.join("\n"));
    setSelection([]);
    setBusy(false);
    q.refetch();
  }
  const statusColor: Record<string, string> = {
    draft: "default", ready: "blue", booking_pending: "orange", booked: "blue",
    picked_up: "cyan", in_transit: "cyan", customs: "purple",
    out_for_delivery: "geekblue", delivered: "green", cancelled: "red",
  };
  const columns = [
    { title: "Order", key: "order", width: 190, render: (_: unknown, order: any) => (
      <>
        <Link to={open(order)}><strong>{order.data?.orderId || order.reference}</strong></Link>
        <p className="portal-row-secondary">{new Date(order.createdAt).toLocaleDateString("en-IN")}</p>
      </>
    ) },
    { title: "Seller", key: "seller", width: 156, render: (_: unknown, order: any) => (
      <>
        <strong>{owner(order)?.name || owner(order)?.email || "Seller"}</strong>
        {owner(order)?.seller_code && <p className="portal-row-secondary">{owner(order)?.seller_code}</p>}
      </>
    ) },
    { title: "Recipient", key: "recipient", width: 190, render: (_: unknown, order: any) => (
      <>
        <strong>{order.data?.name || "—"}</strong>
        <p className="portal-row-secondary">{[order.data?.city, order.data?.country, order.data?.postalCode].filter(Boolean).join(" · ")}</p>
      </>
    ) },
    { title: "Package", key: "package", width: 105, render: (_: unknown, order: any) => (
      <>
        <strong>{order.data?.weight ? `${order.data.weight} kg` : "—"}</strong>
        <p className="portal-row-secondary">{order.data?.packages?.length || 1} box(es)</p>
      </>
    ) },
    { title: "Status", key: "status", width: 138, render: (_: unknown, order: any) => (
      <>
        <Tag color={statusColor[order.status] || "default"}>{order.status === "booking_pending" ? "Booking pending" : order.status.replaceAll("_", " ")}</Tag>
      </>
    ) },
    { title: "Courier / AWB", key: "courier", width: 180, render: (_: unknown, order: any) => (
      <>
        <span className="inline-flex items-center gap-2">{(order.courierName || order.courier_name) && <CourierBrandLogo size="sm" name={order.courierName || order.courier_name} logoUrl={order.courierLogo} />}<strong>{order.courierName || order.courier_name || (order.awb ? "International courier" : "Awaiting booking")}</strong></span>
        {order.awb && <div className="flex items-center gap-1">
          <Button type="link" size="small" className="!px-0" onClick={() => showTracking(order.awb)}>{order.awb}</Button>
          <Button type="text" size="small" aria-label={`Copy AWB ${order.awb}`} icon={<Copy size={13}/>}
            onClick={() => void navigator.clipboard.writeText(String(order.awb))} />
        </div>}
      </>
    ) },
    { title: "Shipping price", key: "price", width: 145, align: "right" as const, render: (_: unknown, order: any) => (
      <div className="order-amount-cell"><strong>{order.shippingPrice == null ? "—" : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(order.shippingPrice)}</strong><span className="portal-row-secondary">Prepaid</span></div>
    ) },
    { title: "Actions", key: "actions", width: 170, fixed: "right" as const, render: (_: unknown, order: any) => (
      <div className="flex gap-2">
        <Link className={["draft", "ready"].includes(order.status) ? "order-row-action is-primary" : "order-row-action"} to={open(order)}>
          {["draft", "ready"].includes(order.status) ? "Ship now" : "View"}
        </Link>
        <Dropdown trigger={["click"]} menu={{ items: [
          { key: "clone", label: "Clone as draft", disabled: busy, onClick: () => void cloneOrder(order) },
          { key: "delete", label: "Delete draft", danger: true, disabled: busy || !!order.awb || !["draft", "ready", "cancelled"].includes(order.status), onClick: () => void deleteOrder(order) },
          { key: "track", label: "Track shipment", disabled: !order.awb, onClick: () => showTracking(order.awb) },
          { key: "kyc", label: <Link to={`/users-management/${order.user_id}?tab=kyc&kycType=international`}>Seller KYC & documents</Link> },
        ] }}>
          <Button aria-label={`More actions for ${order.data?.orderId || order.reference}`} icon={<MoreHorizontal size={16} />} />
        </Dropdown>
      </div>
    ) },
  ];
  const availableActions = [
    { key: "labels", label: "Download labels", disabled: selection.length > 50, onClick: () => void download("label") },
    { key: "invoices", label: "Download invoices", disabled: selection.length > 50, onClick: () => void download("invoice") },
    { key: "cancel", label: "Cancel orders", danger: true, onClick: () => void bulk("cancel") },
    { key: "delete", label: "Delete drafts", danger: true, disabled: !allDrafts, onClick: () => void bulk("delete") },
  ];
  return (
    <div className="order-workspace">
      <OrderListHeader international />
      <section className="portal-panel">
        <OrderTotals metrics={[
          { label: "Total", value: countStatus("all") },
          { label: "Drafts", value: countStatus("draft") },
          { label: "Booking pending", value: countStatus("booking_pending"), tone: "warning" },
          { label: "In transit", value: countStatus("in_transit"), tone: "active" },
          { label: "Delivered", value: countStatus("delivered"), tone: "delivered" },
          { label: "Cancelled", value: countStatus("cancelled") },
        ]} />
        <div className="flex flex-wrap gap-2 py-3" role="group" aria-label="Shipment status">
          {Object.keys(groups).map(value => <Button key={value} size="small" type={status === value ? "primary" : "default"}
            aria-pressed={status === value} onClick={() => {
              const next = new URLSearchParams(params);
              if (value === "all") next.delete("status"); else next.set("status", value);
              setParams(next); setPage(1); resetSelection();
            }}>{names[value]} {countStatus(value)}</Button>)}
        </div>
        <div className="order-table-toolbar">
          <Input
            aria-label="Search international orders"
            prefix={<Search size={15} />}
            placeholder="Order ID, AWB, recipient, or seller"
            allowClear
            value={search}
            onChange={e => { setSearch(e.target.value); resetSelection(); }}
          />
          <Select
            className="order-seller-filter"
            aria-label="Filter by seller"
            placeholder="All sellers"
            showSearch
            allowClear
            optionFilterProp="label"
            value={sellerId}
            onChange={value => { setSellerId(value); resetSelection(); }}
            options={(q.data?.sellers || []).map((seller: any) => ({
              value: seller.id,
              label: [seller.name || seller.email, seller.seller_code].filter(Boolean).join(" · "),
            }))}
          />
          <Button aria-label="Refresh international orders" icon={<RefreshCw size={15} />} loading={q.isFetching} onClick={() => q.refetch()} />
        </div>
        {selected.length > 0 && (
          <div className="order-table-toolbar order-selection-bar">
            <strong>{selected.length} selected</strong>
            <Button type="primary" disabled={busy || !allDrafts || selected.length > 20} onClick={() => setBooking(true)}>Book selected</Button>
            <Dropdown menu={{ items: availableActions }} trigger={["click"]} disabled={busy}>
              <Button>Bulk actions <ChevronDown size={13} /></Button>
            </Dropdown>
            <Button type="text" onClick={() => setSelection([])}>Clear</Button>
            {(!allDrafts || selected.length > 20) && <small>Select up to 20 drafts to book together.</small>}
          </div>
        )}
        {notice && <p role="status" className="order-list-notice">{notice}</p>}
        {q.error && <Alert type="error" message="Unable to load international orders" action={<Button onClick={() => q.refetch()}>Retry</Button>} />}
        <p className="order-table-scroll-hint">Scroll the table sideways to see courier, shipping price and actions.</p>
        <Table
          className="portal-data-table"
          rowKey="id"
          loading={q.isLoading}
          dataSource={filtered}
          columns={columns}
          scroll={{ x: 1380 }}
          rowSelection={{
            selectedRowKeys: selection,
            onChange: keys => setSelection(keys as string[]),
            getCheckboxProps: order => {
              const label = `Select order ${order.data?.orderId || order.reference}`;
              return { title: label, "aria-label": label };
            },
          }}
          pagination={{
            current: Math.min(page, Math.max(1, Math.ceil(filtered.length / limit))),
            pageSize: limit, total: filtered.length, showSizeChanger: true,
            pageSizeOptions: [10, 25, 50, 100],
            onChange: (next, size) => { setPage(size === limit ? next : 1); setLimit(size); setSelection([]); },
            showTotal: (count, range) => count ? `${range[0]}–${range[1]} of ${count} orders` : "0 orders",
          }}
          locale={{ emptyText: "No international orders match these filters" }}
        />
      </section>
      <OrderListDrawer kind="track" title="Track international shipment"><InternationalTracking /></OrderListDrawer>
      <OrderListDrawer kind="upload" title="Bulk upload international orders"><Suspense fallback={<p role="status">Loading upload form...</p>}><InternationalBulkUpload /></Suspense></OrderListDrawer>
      {booking && (
        <BulkBooking orders={selected} request={request}
          onClose={() => { setBooking(false); setSelection([]); q.refetch(); }} />
      )}
    </div>
  );
}
