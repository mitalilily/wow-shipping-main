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
import { usePlans } from "@/features/plans/queries";
import { api } from "@/lib/api";

const names: Record<string, string> = {
  shipmozo: "Shipmozo",
  skynet: "SkyNet",
  m5c: "M5C",
};
const errorText = (error: any) =>
  error?.response?.data?.error || "Unable to save pricing. Retry.";
export default function InternationalPricingPage() {
  const qc = useQueryClient();
  const plans = usePlans({ isActive: true });
  const [plan, setPlan] = useState<string>(),
    [provider, setProvider] = useState<string>();
  const [markup, setMarkup] = useState<string>(),
    [courier, setCourier] = useState<any>();
  const [markupForm] = Form.useForm(),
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
  const countries = useQuery({
    queryKey: ["global-postcode-countries"],
    queryFn: async () => (await api.get("/global-postcodes/countries")).data,
  });
  const refresh = () =>
    qc.invalidateQueries({ queryKey: ["international-plan-pricing"] });
  const saveMarkup = useMutation({
    mutationFn: async (values: any) =>
      api.put(`/international/pricing/${markup}`, {
        plan,
        percent: values.percent,
      }),
    onSuccess: () => {
      message.success("Plan markup saved");
      setMarkup(undefined);
      refresh();
    },
    onError: (e) => message.error(errorText(e)),
  });
  const saveRate = useMutation({
    mutationFn: async (values: any) =>
      api.post("/international/pricing/manual", {
        ...values,
        plan,
        courierId: courier.id,
      }),
    onSuccess: () => {
      message.success("Plan rate saved");
      rateForm.resetFields();
      refresh();
    },
    onError: (e) => message.error(errorText(e)),
  });
  const remove = useMutation({
    mutationFn: async (id: string) =>
      api.delete(`/international/pricing/manual/${id}`),
    onSuccess: () => {
      message.success("Manual rate removed");
      refresh();
    },
    onError: (e) => message.error(errorText(e)),
  });
  const providers = query.data?.providers || [];
  const rows = (query.data?.couriers || []).filter(
    (c: any) => !provider || c.carrier === provider,
  );
  const manual = (query.data?.manualRates || []).filter(
    (r: any) => r.courier_id === courier?.id,
  );
  const canEdit = query.data?.plan?.is_active;
  return (
    <div className="space-y-4">
      <PageHeader
        icon={Globe}
        title="International Pricing"
        subtitle="Plan-based courier markup and manual country rates"
        filters={
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 min-w-0 w-full sm:w-52">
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
                  setMarkup(undefined);
                  setCourier(undefined);
                }}
              />
            </label>
            <label className="flex flex-col gap-1 min-w-0 w-full sm:w-52">
              <span className="text-xs text-muted">Provider</span>
              <Select
                aria-label="Provider filter"
                allowClear
                placeholder="All providers"
                value={provider}
                onChange={setProvider}
                options={[
                  ...new Set<string>(
                    (query.data?.couriers || []).map((c: any) => c.carrier),
                  ),
                ].map((value) => ({ value, label: names[value] || value }))}
              />
            </label>
            <span className="text-xs text-muted pb-2">
              Unconfigured services cannot be booked.
            </span>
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
          loading={query.isLoading}
          dataSource={rows}
          rowKey="id"
          scroll={{ x: 850 }}
          pagination={{ pageSize: 25, showSizeChanger: true }}
          columns={[
            {
              title: "Courier service",
              dataIndex: "name",
              render: (v: string, r: any) => (
                <span>
                  {v} {!r.enabled && <Tag>Disabled</Tag>}
                </span>
              ),
            },
            { title: "Provider / account", dataIndex: "accountName" },
            {
              title: "Rate source",
              dataIndex: "rateSource",
              render: (v: string) => (
                <Tag color={v === "live" ? "blue" : "purple"}>
                  {v === "live" ? "Live quote" : "Manual rate sheet"}
                </Tag>
              ),
            },
            {
              title: "Plan markup",
              key: "markup",
              render: (_: any, r: any) => {
                const p = providers.find((p: any) => p.carrier === r.carrier);
                return (
                  <Button
                    type="text"
                    size="small"
                    icon={<Pencil size={13} />}
                    disabled={!canEdit || !names[r.carrier]}
                    onClick={() => {
                      setMarkup(r.carrier);
                      markupForm.setFieldsValue({
                        percent: p?.percent ?? undefined,
                      });
                    }}
                  >
                    {p?.percent == null ? "Configure" : `${p.percent}%`}
                  </Button>
                );
              },
            },
            {
              title: "Status",
              key: "status",
              render: (_: any, r: any) => {
                const configured = providers.some(
                  (p: any) => p.carrier === r.carrier && p.percent != null,
                );
                const count = query.data.manualRates.filter(
                  (m: any) => m.courier_id === r.id,
                ).length;
                return (
                  <Tag
                    color={
                      configured && (r.rateSource === "live" || count)
                        ? "green"
                        : "orange"
                    }
                  >
                    {!r.enabled
                      ? "Disabled"
                      : !configured
                        ? "Markup required"
                        : r.rateSource === "manual"
                          ? count
                            ? `${count} country rates`
                            : "Rate required"
                          : "Live pricing ready"}
                  </Tag>
                );
              },
            },
            {
              title: "Rates",
              key: "rates",
              render: (_: any, r: any) =>
                r.rateSource === "manual" ? (
                  <Button
                    size="small"
                    disabled={!canEdit}
                    onClick={() => {
                      setCourier(r);
                      rateForm.resetFields();
                    }}
                  >
                    Manage rates
                  </Button>
                ) : (
                  <span className="text-xs text-muted">From courier API</span>
                ),
            },
          ]}
          locale={{
            emptyText: "No configured international courier services found.",
          }}
        />
      </div>
      <Modal
        title={`${names[markup || ""] || "Provider"} · ${plans.data?.plans.find((p) => p.slug === plan)?.name || plan} markup`}
        open={!!markup}
        onCancel={() => setMarkup(undefined)}
        onOk={() => markupForm.submit()}
        confirmLoading={saveMarkup.isPending}
        destroyOnClose
      >
        <p className="text-sm text-muted mb-4">
          Applies to all this provider’s services on this plan. Enter 0
          explicitly for at-cost pricing.
        </p>
        <Form
          form={markupForm}
          layout="vertical"
          onFinish={(v) => saveMarkup.mutate(v)}
        >
          <Form.Item
            name="percent"
            label="Markup (%)"
            rules={[{ required: true, message: "Enter your markup" }]}
          >
            <InputNumber
              min={0}
              max={1000}
              precision={2}
              className="!w-full"
              placeholder="Not configured"
            />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        title={`${courier?.name || "Courier"} · Manual plan rates`}
        width={950}
        open={!!courier}
        onCancel={() => setCourier(undefined)}
        footer={null}
        destroyOnClose
      >
        <p className="text-xs text-muted mb-4">
          Enter the courier’s purchase rate in INR; the plan markup determines
          the seller price. These are manual rate-sheet estimates. Carrier
          acceptance and final adjustments still require confirmation.
        </p>
        <Form
          form={rateForm}
          layout="vertical"
          onFinish={(v) => saveRate.mutate(v)}
          className="!mb-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-3">
            <Form.Item
              name="country"
              label="Country"
              rules={[{ required: true }]}
            >
              <Select
                showSearch
                optionFilterProp="label"
                options={countries.data?.countries.map((c: any) => ({
                  label: c.name,
                  value: c.code,
                }))}
              />
            </Form.Item>
            <Form.Item
              name="shipmentType"
              label="Shipment type"
              rules={[{ required: true }]}
            >
              <Select
                options={[
                  { value: "documents", label: "Documents" },
                  { value: "goods", label: "Non-document goods" },
                ]}
              />
            </Form.Item>
            {[
              ["baseWeight", "Base weight (kg)"],
              ["baseCost", "Base purchase cost (INR)"],
              ["stepWeight", "Additional weight (kg)"],
              ["stepCost", "Additional cost (INR)"],
              ["maxWeight", "Maximum weight (kg)"],
              ["divisor", "Volumetric divisor (cm³/kg)"],
            ].map(([name, label]) => (
              <Form.Item
                key={name}
                name={name}
                label={label}
                rules={[{ required: true }]}
              >
                <InputNumber
                  min={name === "stepCost" ? 0 : 0.000001}
                  max={10000000}
                  className="!w-full"
                />
              </Form.Item>
            ))}
          </div>
          <Button
            type="primary"
            htmlType="submit"
            icon={<Plus size={14} />}
            loading={saveRate.isPending}
          >
            Save rate
          </Button>
        </Form>
        <Table
          size="small"
          rowKey="id"
          dataSource={manual}
          scroll={{ x: 720 }}
          pagination={{ pageSize: 5 }}
          columns={[
            { title: "Country", dataIndex: "country" },
            { title: "Type", dataIndex: "shipment_type" },
            {
              title: "Base",
              render: (_: any, r: any) =>
                `₹${r.base_cost} / ${r.base_weight} kg`,
            },
            {
              title: "Additional",
              render: (_: any, r: any) =>
                `₹${r.step_cost} / ${r.step_weight} kg`,
            },
            { title: "Max kg", dataIndex: "max_weight" },
            {
              title: "Action",
              render: (_: any, r: any) => (
                <div className="flex gap-1">
                  <Button
                    type="text"
                    aria-label="Edit manual rate"
                    icon={<Pencil size={14} />}
                    onClick={() =>
                      rateForm.setFieldsValue({
                        country: r.country,
                        shipmentType: r.shipment_type,
                        baseWeight: Number(r.base_weight),
                        baseCost: Number(r.base_cost),
                        stepWeight: Number(r.step_weight),
                        stepCost: Number(r.step_cost),
                        maxWeight: Number(r.max_weight),
                        divisor: Number(r.divisor),
                      })
                    }
                  />
                  <Popconfirm
                    title="Remove this plan rate?"
                    description="Unbooked quotes using it will require new pricing."
                    onConfirm={() => remove.mutate(r.id)}
                  >
                    <Button
                      type="text"
                      danger
                      aria-label="Remove manual rate"
                      icon={<Trash2 size={14} />}
                      loading={remove.isPending}
                    />
                  </Popconfirm>
                </div>
              ),
            },
          ]}
        />
      </Modal>
    </div>
  );
}
