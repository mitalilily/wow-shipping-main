import { Purchase, Help } from "./Purchase";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Form,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Table,
  Tag,
  message,
} from "antd";
import { Globe, Pencil, Plus, Trash2 } from "lucide-react";
import PageHeader from "@/components/common/PageHeader";
import ServiceProviderBadge from "@/components/common/ServiceProviderBadge";
import { usePlans } from "@/features/plans/queries";
import { api } from "@/lib/api";
const errorText = (error: any) =>
  error?.response?.data?.error || "Unable to save pricing. Retry.";
export default function InternationalPricingPage() {
  const qc = useQueryClient(),
    plans = usePlans({ isActive: true });
  const [plan, setPlan] = useState<string>(),
    [provider, setProvider] = useState<string>();
  const [adding, setAdding] = useState(false),
    [editing, setEditing] = useState<any>();
  const [addForm] = Form.useForm(),
    [rateForm] = Form.useForm();
  useEffect(() => {
    if (!plan && plans.data?.plans.length)
      setPlan(
        plans.data.plans.find((p) => p.isDefault)?.slug ||
          plans.data.plans[0].slug,
      );
  }, [plans.data, plan]);
  const query = useQuery({
    queryKey: ["international-plan-pricing", plan],
    enabled: !!plan,
    queryFn: async () =>
      (await api.get("/international/pricing", { params: { plan } })).data,
  });
  const refresh = () =>
    qc.invalidateQueries({ queryKey: ["international-plan-pricing"] });
  const add = useMutation({
    mutationFn: async (values: any) =>
      api.post("/international/pricing/couriers", {
        plan,
        courierId: values.courierId,
      }),
    onSuccess: () => {
      message.success("Courier added. Set its margin to enable pricing.");
      setAdding(false);
      refresh();
    },
    onError: (e) => message.error(errorText(e)),
  });
  const save = useMutation({
    mutationFn: async (values: any) =>
      api.put(`/international/pricing/${editing.carrier}`, {
        plan,
        courierId: editing.id,
        percent: values.percent,
      }),
    onSuccess: () => {
      message.success("Courier margin saved");
      setEditing(undefined);
      refresh();
    },
    onError: (e) => message.error(errorText(e)),
  });
  const remove = useMutation({
    mutationFn: async (id: string) =>
      api.delete(`/international/pricing/couriers/${id}`, { params: { plan } }),
    onSuccess: () => {
      message.success("Courier removed from this plan");
      refresh();
    },
    onError: (e) => message.error(errorText(e)),
  });
  const allRows = query.data?.couriers || [],
    rows = allRows.filter((c: any) => !provider || c.carrier === provider);
  const available = (query.data?.catalog || []).filter(
    (c: any) => !allRows.some((r: any) => r.id === c.id),
  );
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  function status(r: any) {
    if (!r.enabled) return "Disabled";
    if (r.carrier === "m5c") {
      if (!r.hasCard) return "Rates needed";
      if (r.start && r.start > today) return "Scheduled";
      if (r.end && r.end < today) return "Expired";
    } else if (r.rateSource !== "live") return "Quote unavailable";
    return r.percent == null ? "Margin needed" : "Pricing ready";
  }
  const canEdit = !!query.data?.plan?.is_active;
  return (
    <div className="space-y-4">
      <PageHeader
        icon={Globe}
        title="International Pricing"
        subtitle="Select a plan, add a courier and set its margin"
        filters={
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 w-full sm:w-52">
              <span className="text-xs text-muted">Plan</span>
              <Select
                aria-label="Pricing plan"
                value={plan}
                loading={plans.isLoading}
                options={plans.data?.plans.map((p) => ({
                  label: p.name,
                  value: p.slug,
                }))}
                onChange={(v) => {
                  setPlan(v);
                  setEditing(undefined);
                  setAdding(false);
                  setProvider(undefined);
                }}
              />
            </label>
            <label className="flex flex-col gap-1 w-full sm:w-52">
              <span className="text-xs text-muted">Provider</span>
              <Select
                aria-label="Provider filter"
                allowClear
                placeholder="All providers"
                value={provider}
                onChange={setProvider}
                options={[
                  ...new Set<string>(allRows.map((c: any) => c.carrier)),
                ].map((value) => ({
                  value,
                  label:
                    value === "m5c"
                      ? "M5C"
                      : value === "skynet"
                        ? "SkyNet"
                        : "Shipmozo",
                }))}
              />
            </label>
            <Button
              type="primary"
              icon={<Plus size={14} />}
              disabled={!canEdit || query.isLoading || !available.length}
              onClick={() => {
                addForm.resetFields();
                setAdding(true);
              }}
            >
              Add Courier
            </Button>
          </div>
        }
      />
      {(query.error || plans.error) && (
        <Alert
          type="error"
          showIcon
          message={errorText(query.error || plans.error)}
        />
      )}
      <div className="themed-table rounded-xl border border-border-light overflow-hidden bg-background-elevated">
        <Table
          size="small"
          key={plan}
          expandable={{
            rowExpandable: (r: any) => r.carrier === "m5c",
            expandedRowRender: (r: any) => (
              <Purchase id={r.id} refresh={refresh} />
            ),
          }}
          loading={query.isLoading}
          dataSource={rows}
          rowKey="id"
          scroll={{ x: 700 }}
          pagination={{ defaultPageSize: 25, showSizeChanger: true }}
          columns={[
            { title: "Courier", dataIndex: "name" },
            {
              title: "Provider / account",
              render: (_: any, r: any) => (
                <ServiceProviderBadge slug={r.carrier} label={r.accountName} />
              ),
            },
            {
              title: (
                <>
                  Margin{" "}
                  <Help text="M5C margin is applied before GST. A blank margin keeps booking unavailable." />
                </>
              ),
              render: (_: any, r: any) =>
                r.percent == null ? (
                  <Tag color="orange">Not configured</Tag>
                ) : (
                  `${r.percent}%`
                ),
            },
            {
              title: "Status",
              render: (_: any, r: any) => (
                <Tag color={status(r) === "Pricing ready" ? "green" : "orange"}>
                  {status(r)}
                </Tag>
              ),
            },
            {
              title: "Action",
              render: (_: any, r: any) => (
                <div className="flex items-center gap-2">
                  <Button
                    size="small"
                    icon={<Pencil size={13} />}
                    disabled={!canEdit}
                    onClick={() => {
                      setEditing(r);
                      rateForm.setFieldsValue({
                        percent: r.percent ?? undefined,
                      });
                    }}
                  >
                    {r.percent == null ? "Set rate" : "Edit rate"}
                  </Button>
                  <Popconfirm
                    title="Remove courier from this plan?"
                    description="Unbooked quotes will require new pricing."
                    onConfirm={() => remove.mutate(r.id)}
                  >
                    <Button
                      type="text"
                      danger
                      aria-label={`Remove ${r.name} from plan`}
                      icon={<Trash2 size={14} />}
                      loading={remove.isPending}
                    />
                  </Popconfirm>
                </div>
              ),
            },
          ]}
          locale={{
            emptyText: provider
              ? "No added couriers match this provider."
              : "No couriers added to this plan. Use Add Courier to begin.",
          }}
        />
      </div>
      <Modal
        title="Add Courier"
        open={adding}
        onCancel={() => setAdding(false)}
        onOk={() => addForm.submit()}
        confirmLoading={add.isPending}
        okText="Add Courier"
        destroyOnClose
      >
        <Form form={addForm} layout="vertical" onFinish={(v) => add.mutate(v)}>
          <Form.Item
            name="courierId"
            label="Courier"
            rules={[{ required: true, message: "Select a courier" }]}
          >
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="Choose a courier for this plan"
              options={available.map((c: any) => ({
                value: c.id,
                label: `${c.name} · ${c.accountName}`,
              }))}
            />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        title={`${editing?.name || "Courier"} · ${plans.data?.plans.find((p) => p.slug === plan)?.name || plan} rate`}
        open={!!editing}
        onCancel={() => setEditing(undefined)}
        onOk={() => rateForm.submit()}
        confirmLoading={save.isPending}
        okText="Save rate"
        destroyOnClose
      >
        <Form
          form={rateForm}
          layout="vertical"
          onFinish={(v) => save.mutate(v)}
        >
          <Form.Item
            name="percent"
            label="Margin / increment (%)"
            tooltip="For M5C this applies to freight and charges before GST."
            rules={[{ required: true, message: "Enter your percentage" }]}
          >
            <InputNumber
              min={0}
              max={1000}
              precision={2}
              className="!w-full"
              placeholder="Enter percentage"
            />
          </Form.Item>
        </Form>
        <p className="text-xs text-muted">
          Added to this courier’s verified cost for this plan. Enter 0
          explicitly for at-cost pricing.
        </p>
        {editing?.carrier === "m5c" && (
          <p className="text-xs text-muted mt-2">
            Margin applies before GST. Expand the courier to update purchase
            rates.
          </p>
        )}
      </Modal>
    </div>
  );
}
