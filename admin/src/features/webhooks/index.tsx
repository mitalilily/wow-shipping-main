import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Input, Segmented, Select, Switch, Table, Tag, Tooltip, message } from "antd";
import dayjs from "dayjs";
import { Activity, CheckCircle2, Clock3, Copy, RefreshCw, Search, Server, type LucideIcon } from "lucide-react";
import { adminWebhookApi, type AdminWebhookDelivery, type AdminWebhookEndpoint } from "./api";

const eventLabels: Record<string, string> = {
  "order.created": "Created", "order.booked": "Booked", "order.pickup_initiated": "Pickup initiated",
  "order.shipped": "Picked up", "order.in_transit": "In transit", "order.out_for_delivery": "Out for delivery",
  "order.delivered": "Delivered", "order.ndr": "NDR", "order.rto_initiated": "RTO initiated",
  "order.rto_in_transit": "RTO in transit", "order.rto_delivered": "RTO delivered",
  "order.cancelled": "Cancelled", "order.lost": "Lost", "webhook.ping": "Test ping",
};

function ago(value: string | null) {
  if (!value) return "Never";
  const mins = dayjs().diff(dayjs(value), "minute");
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.floor(mins / 60)}h ago`;
  return `${Math.floor(mins / 1440)}d ago`;
}

export default function WebhookDeliveriesPage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<"deliveries" | "endpoints">("deliveries");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<string>();
  const [sellerId, setSellerId] = useState<string>();
  const health = useQuery({ queryKey: ["webhooks", "health"], queryFn: adminWebhookApi.health, refetchInterval: 30_000 });
  const filters = { page, limit, search: search || undefined, status, state: status, sellerId };
  const deliveries = useQuery({ queryKey: ["webhooks", "deliveries", filters], queryFn: () => adminWebhookApi.deliveries(filters), enabled: tab === "deliveries", refetchInterval: 20_000 });
  const endpoints = useQuery({ queryKey: ["webhooks", "endpoints", filters], queryFn: () => adminWebhookApi.endpoints(filters), enabled: tab === "endpoints" || !sellerId, refetchInterval: 30_000 });
  const toggle = useMutation({ mutationFn: ({ id, active }: { id: string; active: boolean }) => adminWebhookApi.toggle(id, active), onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["webhooks"] }); }, onError: (e: Error) => message.error(e.message) });
  const replay = useMutation({ mutationFn: adminWebhookApi.replay, onSuccess: async () => { message.success("Redelivery queued"); await queryClient.invalidateQueries({ queryKey: ["webhooks"] }); }, onError: (e: Error) => message.error(e.message) });

  const sellerOptions = useMemo(() => {
    const map = new Map<string, string>();
    endpoints.data?.endpoints.forEach((item) => map.set(item.userId, `${item.sellerName}${item.sellerEmail ? ` · ${item.sellerEmail}` : ""}`));
    return [...map].map(([value, label]) => ({ value, label }));
  }, [endpoints.data]);
  const h = health.data;
  const healthCards: Array<{ icon: LucideIcon; value: string | number; label: string; color: string; bg: string }> = [
    { icon: Activity, value: h?.totals.delivered ?? 0, label: "delivered", color: "text-emerald-600", bg: "bg-emerald-50" },
    { icon: RefreshCw, value: h?.totals.failed ?? 0, label: "gave up after 5 tries", color: "text-rose-600", bg: "bg-rose-50" },
    { icon: Clock3, value: h?.totals.pending ?? 0, label: "waiting to retry", color: "text-amber-600", bg: "bg-amber-50" },
    { icon: CheckCircle2, value: `${h?.totals.successRate ?? 100}%`, label: "of settled deliveries got through", color: "text-primary", bg: "bg-primary/10" },
    { icon: Server, value: `${h?.endpoints.active ?? 0} / ${h?.endpoints.total ?? 0}`, label: "active endpoints", color: "text-blue-600", bg: "bg-blue-50" },
  ];

  const deliveryColumns = [
    { title: "When", dataIndex: "createdAt", width: 100, render: (v: string) => <Tooltip title={dayjs(v).format("DD MMM YYYY, hh:mm:ss A")}><span className="text-xs text-muted">{ago(v)}</span></Tooltip> },
    { title: "Status", dataIndex: "status", width: 115, render: (v: string) => <Tag color={v === "success" ? "success" : v === "failed" ? "error" : "warning"}>{v === "success" ? "Delivered" : v === "delivering" ? "Sending" : v}</Tag> },
    { title: "Seller", key: "seller", width: 190, render: (_: unknown, r: AdminWebhookDelivery) => <div><p className="text-xs font-semibold text-foreground">{r.sellerName}</p><p className="text-[10px] text-muted">{r.sellerEmail}</p></div> },
    { title: "Event", key: "event", width: 150, render: (_: unknown, r: AdminWebhookDelivery) => <div><p className="text-xs font-medium">{eventLabels[r.event] ?? r.event}</p><p className="text-[10px] text-muted">{r.event}</p></div> },
    { title: "Shipment", key: "shipment", width: 150, render: (_: unknown, r: AdminWebhookDelivery) => <div><div className="flex items-center gap-1"><span className="text-xs font-medium">{r.orderId || "Test event"}</span>{r.orderId && <button onClick={() => navigator.clipboard.writeText(r.orderId!)}><Copy size={11} /></button>}</div><p className="text-[10px] text-muted">{r.awb}</p></div> },
    { title: "Endpoint", dataIndex: "url", ellipsis: true, render: (v: string) => <Tooltip title={v}><span className="font-mono text-[10px]">{v}</span></Tooltip> },
    { title: "Result", key: "result", width: 160, render: (_: unknown, r: AdminWebhookDelivery) => <div><p className="text-xs">{r.responseStatus ? `HTTP ${r.responseStatus}` : r.error || "Waiting"}</p><p className="text-[10px] text-muted">{r.attempts} / 5 tries</p></div> },
    { title: "", key: "actions", width: 90, render: (_: unknown, r: AdminWebhookDelivery) => r.status === "failed" ? <Button size="small" loading={replay.isPending} onClick={() => replay.mutate(r.id)} icon={<RefreshCw size={12} />}>Replay</Button> : null },
  ];

  const endpointColumns = [
    { title: "Seller", key: "seller", width: 220, render: (_: unknown, r: AdminWebhookEndpoint) => <div><p className="text-xs font-semibold">{r.sellerName}</p><p className="text-[10px] text-muted">{r.sellerEmail}</p></div> },
    { title: "Endpoint", key: "endpoint", render: (_: unknown, r: AdminWebhookEndpoint) => <div><p className="font-mono text-[11px] break-all">{r.url}</p><p className="text-[10px] text-muted">{r.description || "Webhook endpoint"}</p></div> },
    { title: "Last 24h", dataIndex: "sent24h", width: 110, render: (v: number) => <span className="text-xs font-medium">{v} sent</span> },
    { title: "Last result", dataIndex: "lastResultAt", width: 110, render: (v: string | null) => <span className="text-xs text-muted">{ago(v)}</span> },
    { title: "Active", key: "active", width: 90, render: (_: unknown, r: AdminWebhookEndpoint) => <Switch size="small" checked={r.isActive} loading={toggle.isPending} onChange={(active) => toggle.mutate({ id: r.id, active })} /> },
    { title: "", width: 90, render: (_: unknown, r: AdminWebhookEndpoint) => <Button size="small" onClick={() => { setTab("deliveries"); setSearch(r.url); setPage(1); }}>View log</Button> },
  ];

  return <div className="space-y-5">
    <div><h1 className="text-2xl font-bold text-foreground">Webhook Deliveries</h1><p className="mt-1 text-sm text-muted">Every event we push to sellers, with the exact response their server gave</p></div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      {healthCards.map(({ icon: Icon, value, label, color, bg }) => <div key={label} className="rounded-xl border border-border bg-surface p-4"><div className={`mb-3 flex h-8 w-8 items-center justify-center rounded-lg ${bg}`}><Icon size={16} className={color} /></div><p className="text-xl font-bold text-foreground">{value}</p><p className="text-xs text-muted">{label}</p></div>)}
    </div>
    <div className="rounded-xl border border-border bg-surface p-4"><div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"><Segmented value={tab} onChange={(v) => { setTab(v as typeof tab); setPage(1); setStatus(undefined); }} options={[{ label: "Delivery log", value: "deliveries" }, { label: "Registered endpoints", value: "endpoints" }]} /><div className="flex flex-col gap-2 sm:flex-row"><Input allowClear value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} prefix={<Search size={14} />} placeholder={tab === "deliveries" ? "Order ID, AWB, URL, error, event ID..." : "URL, seller name or email..."} className="sm:w-80" /><Select allowClear value={status} onChange={(v) => { setStatus(v); setPage(1); }} placeholder={tab === "deliveries" ? "Any status" : "Any state"} className="sm:w-36" options={tab === "deliveries" ? [{ value: "success", label: "Delivered" }, { value: "retrying", label: "Retrying" }, { value: "failed", label: "Failed" }, { value: "pending", label: "Pending" }] : [{ value: "active", label: "Active" }, { value: "paused", label: "Paused" }]} /><Select showSearch allowClear optionFilterProp="label" value={sellerId} onChange={(v) => { setSellerId(v); setPage(1); }} placeholder="Any seller" className="sm:w-56" options={sellerOptions} /></div></div>
      {tab === "deliveries" ? <Table<AdminWebhookDelivery> rowKey="id" size="middle" scroll={{ x: 1150 }} loading={deliveries.isLoading} dataSource={deliveries.data?.deliveries ?? []} columns={deliveryColumns} pagination={{ current: page, pageSize: limit, total: deliveries.data?.pagination.total ?? 0, showSizeChanger: true, onChange: (p, l) => { setPage(p); setLimit(l); } }} expandable={{ expandedRowRender: (r) => <div className="space-y-4 text-xs"><div className="grid gap-3 md:grid-cols-2"><div><p className="font-semibold">Event payload</p><pre className="mt-1 max-h-56 overflow-auto rounded bg-surface-hover p-2 whitespace-pre-wrap">{JSON.stringify(r.payload, null, 2)}</pre></div><div><p className="font-semibold">Latest response</p><pre className="mt-1 max-h-56 overflow-auto rounded bg-surface-hover p-2 whitespace-pre-wrap">{r.responseBody || r.error || "No response body"}</pre><p className="mt-3 font-semibold">Event ID</p><code>{r.eventId || "—"}</code>{r.nextRetryAt && <><p className="mt-3 font-semibold">Next retry</p><span>{dayjs(r.nextRetryAt).format("DD MMM YYYY, hh:mm:ss A")}</span></>}</div></div><div><p className="mb-2 font-semibold">Complete attempt history</p>{r.attemptHistory?.length ? <div className="overflow-x-auto"><table className="w-full border-collapse"><thead><tr className="text-left text-muted"><th className="border-b p-2">Cycle</th><th className="border-b p-2">Attempt</th><th className="border-b p-2">When</th><th className="border-b p-2">Duration</th><th className="border-b p-2">Outcome</th><th className="border-b p-2">Response</th></tr></thead><tbody>{r.attemptHistory.map((attempt, index) => <tr key={`${attempt.cycle}-${attempt.attempt}-${index}`}><td className="border-b p-2">{attempt.cycle}</td><td className="border-b p-2">{attempt.attempt}</td><td className="border-b p-2">{dayjs(attempt.completedAt).format("DD MMM, hh:mm:ss A")}</td><td className="border-b p-2">{attempt.durationMs} ms</td><td className="border-b p-2"><Tag color={attempt.outcome === "success" ? "success" : attempt.outcome === "failed" ? "error" : "warning"}>{attempt.outcome}</Tag></td><td className="max-w-md border-b p-2"><span className="whitespace-pre-wrap break-words">{attempt.responseStatus ? `HTTP ${attempt.responseStatus}: ` : ""}{attempt.responseBody || attempt.error || "No body"}</span></td></tr>)}</tbody></table></div> : <p className="text-muted">No attempt has run yet.</p>}</div></div> }} /> : <Table<AdminWebhookEndpoint> rowKey="id" scroll={{ x: 850 }} loading={endpoints.isLoading} dataSource={endpoints.data?.endpoints ?? []} columns={endpointColumns} pagination={{ current: page, pageSize: limit, total: endpoints.data?.pagination.total ?? 0, showSizeChanger: true, onChange: (p, l) => { setPage(p); setLimit(l); } }} />}
    </div>
  </div>;
}
