import { useMemo, useState } from "react";
import { Button, Checkbox, Form, InputNumber, Modal, Popconfirm, Select, Tag, message } from "antd";
import { IndianRupee, List, MapPinned, Pencil, Plus, Trash2 } from "lucide-react";
import PageHeader from "@/components/common/PageHeader";
import CollapsibleFilters from "@/components/common/CollapsibleFilters";
import ResponsiveTable, { type ResponsiveColumnsType } from "@/components/common/ResponsiveTable";
import ServiceProviderBadge from "@/components/common/ServiceProviderBadge";
import { useCouriers } from "@/features/couriers/queries";
import type { CourierListItem } from "@/features/couriers/types";
import type { B2bAdditionalCharge } from "../types";
import {
  useB2bAdditionalCharges,
  useDeleteB2bAdditionalCharge,
  useUpsertB2bAdditionalCharges,
} from "../queries";

const plans = ["basic", "gold", "platinum", "diamond"].map(value => ({
  value,
  label: value[0].toUpperCase() + value.slice(1),
}));

type FormValues = {
  courier: string;
  plan: string;
  forwardMarginPercent: number;
  rtoSameAsForward: boolean;
  rtoMarginPercent?: number;
};

function courierMode(name: string): "Air" | "Surface" | "Freight" {
  if (/\bair\b/i.test(name)) return "Air";
  if (/\bsurface\b/i.test(name)) return "Surface";
  return "Freight";
}

export default function AdditionalChargesTab({ onViewZones }: { onViewZones?: () => void }) {
  const [courierFilter, setCourierFilter] = useState<string>();
  const [providerFilter, setProviderFilter] = useState<string>();
  const [modeFilter, setModeFilter] = useState<string>();
  const [planFilter, setPlanFilter] = useState<string>();
  const [editing, setEditing] = useState<B2bAdditionalCharge | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [form] = Form.useForm<FormValues>();

  const { data: courierData, isLoading: couriersLoading, isError: couriersError } = useCouriers({
    businessType: "b2b", configured: false, limit: 1000,
  });
  const couriers = useMemo(() => (courierData?.couriers ?? []).filter(
    courier => courier.businessType?.includes("b2b") && courier.serviceProvider === "shipmozo",
  ), [courierData]);
  const courierById = useMemo(() => new Map(couriers.map(courier => [courier.id, courier])), [couriers]);
  const { data, isLoading: pricingLoading, isError: pricingError } = useB2bAdditionalCharges();
  const save = useUpsertB2bAdditionalCharges();
  const remove = useDeleteB2bAdditionalCharge();
  const pricing = data?.data ?? [];

  const filtered = useMemo(() => pricing.filter(row => {
    const courier = courierById.get(row.courierId);
    const mode = courierMode(courier?.originalName ?? row.courier?.name ?? "");
    return (!courierFilter || row.courierId === courierFilter)
      && (!providerFilter || row.serviceProvider === providerFilter)
      && (!modeFilter || mode === modeFilter)
      && (!planFilter || row.plan === planFilter);
  }), [pricing, courierById, courierFilter, providerFilter, modeFilter, planFilter]);

  function openCreate() {
    setEditing(null);
    form.resetFields();
    form.setFieldsValue({ plan: "basic", forwardMarginPercent: 0, rtoSameAsForward: true });
    setModalOpen(true);
  }

  function openEdit(row: B2bAdditionalCharge) {
    setEditing(row);
    form.resetFields();
    form.setFieldsValue({
      courier: row.courierId,
      plan: row.plan,
      forwardMarginPercent: Number(row.forwardMarginPercent),
      rtoSameAsForward: row.rtoSameAsForward,
      rtoMarginPercent: Number(row.rtoMarginPercent),
    });
    setModalOpen(true);
  }

  async function submit() {
    try {
      const values = await form.validateFields();
      const courier = courierById.get(values.courier);
      if (!courier) { message.error("Choose an available B2B courier"); return; }
      if (!editing && pricing.some(row => row.courierId === values.courier && row.plan === values.plan)) {
        message.warning("This courier and plan already have pricing. Use Edit in the table.");
        return;
      }
      await save.mutateAsync({
        courier: values.courier,
        plan: values.plan,
        serviceProvider: courier.serviceProvider,
        forwardMarginPercent: values.forwardMarginPercent,
        rtoSameAsForward: values.rtoSameAsForward,
        rtoMarginPercent: values.rtoSameAsForward ? values.forwardMarginPercent : values.rtoMarginPercent,
      });
      message.success(editing ? "B2B margin updated" : "B2B margin added");
      setModalOpen(false);
      setEditing(null);
    } catch (error) {
      if (save.isError || error instanceof Error) message.error("Could not save B2B margin");
    }
  }

  const columns: ResponsiveColumnsType<B2bAdditionalCharge> = [
    {
      title: "Courier", key: "courier", width: 220, mobileTitle: true,
      render: (_, row) => <span className="text-sm font-medium text-foreground">{courierById.get(row.courierId)?.name ?? row.courier?.name ?? "Unknown courier"}</span>,
    },
    {
      title: "Service Provider", key: "provider", width: 165,
      render: (_, row) => <ServiceProviderBadge slug={row.serviceProvider} />,
    },
    {
      title: "Plan", key: "plan", width: 100,
      render: (_, row) => <Tag bordered={false}>{plans.find(plan => plan.value === row.plan)?.label ?? row.plan}</Tag>,
    },
    {
      title: "Mode", key: "mode", width: 105,
      render: (_, row) => {
        const mode = courierMode(courierById.get(row.courierId)?.originalName ?? row.courier?.name ?? "");
        return <Tag color={mode === "Air" ? "blue" : "green"} bordered={false}>{mode}</Tag>;
      },
    },
    {
      title: "Rates", key: "rates", width: 165,
      render: (_, row) => <Tag color="blue">Live quote + {Number(row.forwardMarginPercent)}%</Tag>,
    },
    {
      title: "Other Charges", key: "charges", width: 160,
      render: () => <span className="text-sm">Included in quote</span>,
    },
    {
      title: "Zones", key: "zones", width: 105,
      render: () => <span className="text-sm">PIN based</span>,
    },
    {
      title: "Action", key: "actions", width: 95, fixed: "right", align: "right", mobileActions: true,
      render: (_, row) => <div className="flex justify-end gap-1">
        <Button type="text" size="small" aria-label={`Edit ${row.courier?.name ?? "courier"} margin`} icon={<Pencil size={15} />} onClick={() => openEdit(row)} />
        <Popconfirm title="Delete this B2B margin?" description="This service will no longer have a configured margin for this plan." okText="Delete" okButtonProps={{ danger: true }} onConfirm={() => remove.mutate(row.id, { onSuccess: () => message.success("B2B margin deleted"), onError: () => message.error("Could not delete B2B margin") })}>
          <Button type="text" size="small" danger aria-label={`Delete ${row.courier?.name ?? "courier"} margin`} icon={<Trash2 size={15} />} />
        </Popconfirm>
      </div>,
    },
  ];

  const clearFilters = () => {
    setCourierFilter(undefined);
    setProviderFilter(undefined);
    setModeFilter(undefined);
    setPlanFilter(undefined);
  };

  return <div className="space-y-4">
    <PageHeader card={false} icon={List} title="Courier Pricing" subtitle="Set margins on exact live B2B courier quotes by plan"
      stats={[{ icon: IndianRupee, iconColor: "text-emerald-500", value: pricing.length, label: "configured" }]}
      filters={<CollapsibleFilters
        primary={[
          { key: "courier", label: "Courier", render: <Select allowClear showSearch optionFilterProp="label" placeholder="All couriers" value={courierFilter} onChange={setCourierFilter} loading={couriersLoading} className="w-full" options={couriers.map(courier => ({ label: courier.name, value: courier.id }))} /> },
          { key: "provider", label: "Service Provider", render: <Select allowClear placeholder="All providers" value={providerFilter} onChange={setProviderFilter} className="w-full" options={[{ label: "Shipmozo", value: "shipmozo" }]} /> },
          { key: "mode", label: "Mode", width: "140px", render: <Select allowClear placeholder="All modes" value={modeFilter} onChange={setModeFilter} className="w-full" options={["Air", "Surface", "Freight"].map(value => ({ label: value, value }))} /> },
          { key: "plan", label: "Plan", width: "140px", render: <Select allowClear placeholder="All plans" value={planFilter} onChange={setPlanFilter} className="w-full" options={plans} /> },
        ]}
        onClearAll={clearFilters}
        activeCount={[courierFilter, providerFilter, modeFilter, planFilter].filter(Boolean).length}
        extra={<>
          <span className="text-xs text-muted">{filtered.length} result{filtered.length === 1 ? "" : "s"}</span>
          {onViewZones && <Button icon={<MapPinned size={14} />} onClick={onViewZones}>View zones</Button>}
          <Button type="primary" icon={<Plus size={14} />} onClick={openCreate}>Add Pricing</Button>
        </>}
      />}
    />
    {pricingError && <p role="alert" className="text-sm text-red-600">Could not load B2B pricing. Refresh this page.</p>}
    {couriersError && <p role="alert" className="text-sm text-red-600">Could not load B2B couriers. Refresh this page.</p>}
    <ResponsiveTable columns={columns} dataSource={filtered} rowKey="id" size="middle" loading={pricingLoading}
      locale={{ emptyText: "No B2B margins configured. Select Add Pricing to set one." }}
      pagination={{ pageSize: 25, showSizeChanger: false }}
      expandable={{
        expandedRowKeys: expandedId ? [expandedId] : [],
        onExpand: (expanded, row) => setExpandedId(expanded ? row.id : null),
        expandedRowRender: row => <div className="flex flex-wrap gap-6 text-sm">
          <span>Forward margin: <strong>{Number(row.forwardMarginPercent)}%</strong></span>
          <span>RTO margin: <strong>{row.rtoSameAsForward ? "Same as forward" : `${Number(row.rtoMarginPercent)}%`}</strong></span>
          <span>Zones: resolved from origin and destination PIN codes</span>
        </div>,
      }}
    />

    <Modal title={editing ? "Edit B2B pricing" : "Add B2B pricing"} open={modalOpen} onCancel={() => setModalOpen(false)} onOk={submit}
      okText={editing ? "Save changes" : "Add Pricing"} confirmLoading={save.isPending} destroyOnHidden>
      <Form form={form} layout="vertical" className="pt-3">
        <Form.Item name="courier" label="Courier" rules={[{ required: true, message: "Select a B2B courier" }]}>
          <Select showSearch optionFilterProp="label" placeholder="Select B2B courier" disabled={!!editing} loading={couriersLoading} options={couriers.map((courier: CourierListItem) => ({ label: courier.name, value: courier.id }))} />
        </Form.Item>
        <Form.Item name="plan" label="Plan" rules={[{ required: true }]}><Select disabled={!!editing} options={plans} /></Form.Item>
        <Form.Item name="forwardMarginPercent" label="Forward margin (%)" rules={[{ required: true, message: "Enter a margin" }]}><InputNumber min={0} max={1000} precision={2} className="w-full" /></Form.Item>
        <Form.Item name="rtoSameAsForward" valuePropName="checked"><Checkbox>RTO margin same as forward</Checkbox></Form.Item>
        <Form.Item noStyle shouldUpdate={(previous, current) => previous.rtoSameAsForward !== current.rtoSameAsForward}>
          {({ getFieldValue }) => getFieldValue("rtoSameAsForward") ? null :
            <Form.Item name="rtoMarginPercent" label="RTO margin (%)" rules={[{ required: true, message: "Enter an RTO margin" }]}><InputNumber min={0} max={1000} precision={2} className="w-full" /></Form.Item>}
        </Form.Item>
      </Form>
    </Modal>
  </div>;
}
