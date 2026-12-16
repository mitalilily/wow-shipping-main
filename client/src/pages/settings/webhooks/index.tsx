import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Input, Modal, Select, Switch, Table, Tag, message } from "antd";
import dayjs from "dayjs";
import {
  Activity, Check, CheckCircle2, Clock3, Code2, Copy, Edit3, ExternalLink,
  KeyRound, Plus, RefreshCw, RotateCcw, Send, ShieldCheck, Trash2, Webhook,
} from "lucide-react";
import { webhookApi, type WebhookDelivery, type WebhookEndpoint } from "./api";

const qk = { endpoints: ["webhook-endpoints"] as const, events: ["webhook-events"] as const, deliveries: ["webhook-deliveries"] as const };

function relativeTime(value?: string | null) {
  if (!value) return "No events yet";
  const seconds = Math.max(0, dayjs().diff(dayjs(value), "second"));
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

function SecretModal({ secret, onClose }: { secret: string | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return <Modal open={!!secret} title="Save your signing secret" footer={<Button type="primary" onClick={onClose}>I saved it</Button>} closable={false}>
    <div className="space-y-3">
      <p className="text-sm text-muted">This secret is shown only once. Store it in your server's secret manager; WOW Shipping cannot show it again.</p>
      <div className="flex items-center gap-2 rounded-xl border border-border bg-surface-hover p-3 font-mono text-xs break-all">
        <span className="flex-1">{secret}</span>
        <button onClick={async () => { await navigator.clipboard.writeText(secret ?? ""); setCopied(true); }} className="text-primary">
          {copied ? <Check size={16} /> : <Copy size={16} />}
        </button>
      </div>
    </div>
  </Modal>;
}

export default function WebhooksPage() {
  const queryClient = useQueryClient();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<WebhookEndpoint | null>(null);
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  const [eventsOpen, setEventsOpen] = useState(false);
  const [logEndpoint, setLogEndpoint] = useState<WebhookEndpoint | null>(null);
  const [testEndpoint, setTestEndpoint] = useState<WebhookEndpoint | null>(null);
  const [testEvent, setTestEvent] = useState("webhook.ping");

  const endpoints = useQuery({ queryKey: qk.endpoints, queryFn: webhookApi.list });
  const events = useQuery({ queryKey: qk.events, queryFn: webhookApi.events });
  const recent = useQuery({ queryKey: [...qk.deliveries, "recent"], queryFn: () => webhookApi.deliveries({ page: 1, limit: 100 }), refetchInterval: 30_000 });
  const logs = useQuery({ queryKey: [...qk.deliveries, logEndpoint?.id], queryFn: () => webhookApi.endpointDeliveries(logEndpoint!.id, { page: 1, limit: 100 }), enabled: !!logEndpoint });

  const refresh = async () => {
    await Promise.all([queryClient.invalidateQueries({ queryKey: qk.endpoints }), queryClient.invalidateQueries({ queryKey: qk.deliveries })]);
  };
  const save = useMutation({
    mutationFn: async () => editing ? webhookApi.update(editing.id, { url, description: label }) : webhookApi.create({ url, description: label }),
    onSuccess: async (endpoint) => {
      if (!editing && endpoint.secret) setSecret(endpoint.secret);
      message.success(editing ? "Endpoint updated" : "Endpoint created");
      setFormOpen(false); setEditing(null); setUrl(""); setLabel(""); await refresh();
    },
    onError: (error: Error) => message.error(error.message),
  });
  const toggle = useMutation({ mutationFn: ({ id, active }: { id: string; active: boolean }) => webhookApi.update(id, { isActive: active }), onSuccess: refresh, onError: (e: Error) => message.error(e.message) });
  const test = useMutation({
    mutationFn: () => webhookApi.test(testEndpoint!.id, testEvent),
    onSuccess: async (result) => { message[result.delivered ? "success" : "error"](result.delivered ? "Test delivered successfully" : "The endpoint did not return 2xx"); setTestEndpoint(null); await refresh(); },
    onError: (e: Error) => message.error(e.message),
  });

  const stats = useMemo(() => {
    const rows = recent.data?.deliveries ?? [];
    return { delivered: rows.filter((r) => r.status === "success").length, failed: rows.filter((r) => r.status === "failed").length };
  }, [recent.data]);

  const openEdit = (endpoint: WebhookEndpoint) => { setEditing(endpoint); setUrl(endpoint.url); setLabel(endpoint.description ?? ""); setFormOpen(true); };
  const latestByEndpoint = (id: string) => (recent.data?.deliveries ?? []).find((row) => row.webhookId === id);

  return <div className="mx-auto max-w-6xl space-y-6 pb-12">
    <SecretModal secret={secret} onClose={() => setSecret(null)} />
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div><h1 className="text-2xl font-bold text-foreground">Webhooks</h1><p className="mt-1 text-sm text-muted">Get shipment updates pushed to your system the moment they happen</p></div>
      <div className="flex flex-wrap gap-2">
        <Button href="/developers/api" target="_blank" icon={<ExternalLink size={14} />}>API docs</Button>
        <Button onClick={() => setEventsOpen(true)} icon={<Code2 size={14} />}>All events</Button>
        <Button type="primary" disabled={(endpoints.data?.length ?? 0) >= 5} onClick={() => { setEditing(null); setUrl(""); setLabel(""); setFormOpen(true); }} icon={<Plus size={15} />}>Add endpoint</Button>
      </div>
    </div>

    <div className="grid gap-3 sm:grid-cols-3">
      <div className="rounded-2xl border border-border bg-surface p-5"><p className="text-2xl font-bold text-foreground">{endpoints.data?.filter((e) => e.isActive).length ?? 0}</p><p className="text-sm text-muted">active endpoint{(endpoints.data?.filter((e) => e.isActive).length ?? 0) === 1 ? "" : "s"}</p></div>
      <div className="rounded-2xl border border-border bg-surface p-5"><p className="text-2xl font-bold text-emerald-600">{stats.delivered}</p><p className="text-sm text-muted">delivered</p></div>
      <div className="rounded-2xl border border-border bg-surface p-5"><p className="text-2xl font-bold text-rose-600">{stats.failed}</p><p className="text-sm text-muted">not delivered <span className="text-xs">(last 100)</span></p></div>
    </div>

    <div className="space-y-3">
      {(endpoints.data ?? []).map((endpoint) => {
        const latest = latestByEndpoint(endpoint.id);
        return <div key={endpoint.id} className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-2"><Tag color={endpoint.isActive ? "success" : "default"}>{endpoint.isActive ? "Active" : "Paused"}</Tag><span className="text-muted">·</span><span className="font-semibold text-foreground">{endpoint.description || "Webhook endpoint"}</span></div>
              <p className="truncate font-mono text-xs text-muted">{endpoint.url}</p>
              <div className="flex items-center gap-2 text-xs text-muted"><span className={`h-2 w-2 rounded-full ${latest?.status === "success" ? "bg-emerald-500" : latest?.status === "failed" ? "bg-rose-500" : "bg-amber-500"}`} />Last event {latest?.status === "success" ? "delivered" : latest?.status ?? "—"} {relativeTime(latest?.updatedAt)}</div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex items-center gap-2 pr-2 text-xs text-muted"><Switch size="small" checked={endpoint.isActive} loading={toggle.isPending} onChange={(active) => toggle.mutate({ id: endpoint.id, active })} /> Active</span>
              <Button onClick={() => openEdit(endpoint)} icon={<Edit3 size={14} />}>Edit</Button>
              <Button onClick={() => { setTestEndpoint(endpoint); setTestEvent("webhook.ping"); }} icon={<Send size={14} />}>Send test</Button>
              <Button onClick={() => setLogEndpoint(endpoint)} icon={<Activity size={14} />}>View log</Button>
            </div>
          </div>
        </div>;
      })}
      {!endpoints.isLoading && !endpoints.data?.length && <div className="rounded-2xl border border-dashed border-border bg-surface p-12 text-center"><Webhook className="mx-auto mb-3 text-muted" /><h3 className="font-semibold text-foreground">No webhook endpoints yet</h3><p className="mt-1 text-sm text-muted">Add your HTTPS receiver to start getting shipment events.</p></div>}
    </div>

    <div className="grid gap-4 rounded-2xl border border-border bg-surface p-5 md:grid-cols-2 lg:grid-cols-4">
      {[
        [Clock3, "Answer fast, process later", "Return any 2xx after storing the event. We wait 10 seconds."],
        [RefreshCw, "We retry 5 times", "After 1 min, 5 min, 30 min and 2 hours. Retries survive deploys."],
        [ShieldCheck, "Verify the signature", "Check X-WowShipping-Signature against the exact raw request body."],
        [RotateCcw, "Expect repeats, not order", "De-duplicate on envelope id and trust event_timestamp."],
      ].map(([Icon, title, copy]) => <div key={String(title)}><Icon size={18} className="mb-2 text-primary" /><p className="text-sm font-semibold text-foreground">{String(title)}</p><p className="mt-1 text-xs leading-5 text-muted">{String(copy)}</p></div>)}
    </div>

    <Modal open={formOpen} title={editing ? "Edit endpoint" : "Add endpoint"} onCancel={() => setFormOpen(false)} onOk={() => save.mutate()} okText={editing ? "Save changes" : "Create endpoint"} confirmLoading={save.isPending} okButtonProps={{ disabled: !url.trim() }}>
      <div className="space-y-4 py-2"><div><label className="mb-1 block text-sm font-medium">Endpoint URL *</label><Input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://yourbrand.in/hooks/wowshipping" /><p className="mt-1 text-xs text-muted">Must be publicly reachable over HTTPS. Redirects are not followed.</p></div><div><label className="mb-1 block text-sm font-medium">Label <span className="font-normal text-muted">(optional)</span></label><Input value={label} maxLength={500} onChange={(e) => setLabel(e.target.value)} placeholder="Production order feed" /></div>{editing && <div className="flex flex-wrap gap-2 border-t border-border pt-4"><Button icon={<KeyRound size={14} />} onClick={async () => { Modal.confirm({ title: "Rotate signing secret?", content: "The current secret will stop working immediately.", okText: "Rotate secret", onOk: async () => { const endpoint = await webhookApi.rotate(editing.id); setSecret(endpoint.secret); await refresh(); } }); }}>Rotate secret</Button><Button danger icon={<Trash2 size={14} />} onClick={() => Modal.confirm({ title: "Delete endpoint?", content: "Its delivery history will also be removed.", okText: "Delete", okButtonProps: { danger: true }, onOk: async () => { await webhookApi.remove(editing.id); setFormOpen(false); await refresh(); } })}>Delete</Button></div>}</div>
    </Modal>

    <Modal open={eventsOpen} title="Webhook events" footer={null} onCancel={() => setEventsOpen(false)} width={680}><div className="max-h-[60vh] space-y-2 overflow-auto pr-1">{events.data?.map((item) => <div key={item.event} className="rounded-xl border border-border p-3"><div className="flex items-center justify-between gap-2"><span className="font-medium text-foreground">{item.summary}</span><code className="rounded bg-surface-hover px-2 py-1 text-xs text-primary">{item.event}</code></div><p className="mt-1 text-xs text-muted">{item.description}</p></div>)}</div></Modal>

    <Modal open={!!testEndpoint} title="Send test webhook" onCancel={() => setTestEndpoint(null)} onOk={() => test.mutate()} okText="Send test" confirmLoading={test.isPending}><p className="mb-3 text-sm text-muted">Send a signed sample payload to <span className="font-mono text-xs">{testEndpoint?.url}</span>.</p><Select className="w-full" value={testEvent} onChange={setTestEvent} options={[{ value: "webhook.ping", label: "Ping (webhook.ping)" }, ...(events.data ?? []).map((e) => ({ value: e.event, label: `${e.summary} (${e.event})` }))]} /></Modal>

    <Modal open={!!logEndpoint} title={`Delivery log · ${logEndpoint?.description || "Endpoint"}`} footer={null} onCancel={() => setLogEndpoint(null)} width={1000}>
      <Table<WebhookDelivery> rowKey="id" loading={logs.isLoading} dataSource={logs.data?.deliveries ?? []} pagination={{ pageSize: 10 }} scroll={{ x: 760 }} columns={[
        { title: "When", dataIndex: "createdAt", render: (v) => <span className="text-xs">{dayjs(v).format("DD MMM, hh:mm A")}</span> },
        { title: "Status", dataIndex: "status", render: (v) => <Tag color={v === "success" ? "success" : v === "failed" ? "error" : "warning"}>{v === "success" ? "Delivered" : v}</Tag> },
        { title: "Event", dataIndex: "event", render: (v) => <code className="text-xs">{v}</code> },
        { title: "Result", render: (_, row) => <div className="text-xs"><div>{row.responseStatus ? `HTTP ${row.responseStatus}` : row.error || "Waiting"}</div><div className="text-muted">{row.attempts}/5 tries</div></div> },
        { title: "", render: (_, row) => row.status === "failed" ? <Button size="small" icon={<RefreshCw size={12} />} onClick={async () => { await webhookApi.replay(row.id); message.success("Redelivery queued"); await refresh(); }}>Replay</Button> : row.status === "success" ? <CheckCircle2 size={16} className="text-emerald-500" /> : null },
      ]} />
    </Modal>
  </div>;
}
