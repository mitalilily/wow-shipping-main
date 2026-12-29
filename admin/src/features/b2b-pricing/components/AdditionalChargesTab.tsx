import { useEffect, useRef, useState } from "react";
import { Select, InputNumber, Button, Form, Checkbox, Alert, message } from "antd";
import { Save } from "lucide-react";
import { useB2bAdditionalCharges, useUpsertB2bAdditionalCharges } from "../queries";
import { useCouriers } from "@/features/couriers/queries";

const plans = ["basic","gold","platinum","diamond"].map(value => ({value,label:value[0].toUpperCase()+value.slice(1)}));

export default function AdditionalChargesTab() {
  const [courierId,setCourier] = useState<string>();
  const [plan,setPlan] = useState("basic");
  const [form] = Form.useForm();
  const {data: courierData} = useCouriers({businessType:"b2b",limit:10000});
  const couriers = (courierData?.couriers ?? []).filter((c: any) => c.businessType?.includes("b2b") && c.serviceProvider === "shipmozo");
  const {data} = useB2bAdditionalCharges({courier:courierId,plan});
  const save = useUpsertB2bAdditionalCharges();
  const hydrated = useRef("");
  useEffect(() => {
    const key = courierId + "|" + plan;
    if (!data || !courierId || hydrated.current === key) return;
    hydrated.current = key;
    const row = data.data?.find((r: any) => r.courierId === courierId && r.plan === plan);
    form.resetFields();
    form.setFieldsValue({forwardMarginPercent:Number(row?.forwardMarginPercent ?? 0),
      rtoMarginPercent:Number(row?.rtoMarginPercent ?? 0),rtoSameAsForward:row?.rtoSameAsForward ?? true});
  },[data,courierId,plan,form]);
  async function submit() {
    const values = await form.validateFields();
    const courier = couriers.find((c: any) => c.id === courierId);
    if (!courier) return;
    await save.mutateAsync({...values, courier:courierId, plan, serviceProvider:courier.serviceProvider});
    message.success("Margins saved");
  }
  return <div className="space-y-4">
    <Alert type="info" showIcon message="Live quote margins" description="Forward and RTO margins apply to the exact provider quote. Services without a returned quote cannot be priced." />
    <div className="flex flex-wrap gap-3">
      <Select showSearch optionFilterProp="label" placeholder="Select courier" value={courierId} onChange={setCourier} className="w-72"
        options={couriers.map((c: any) => ({label:c.name,value:c.id}))} />
      <Select value={plan} onChange={setPlan} options={plans} className="w-36" />
    </div>
    {courierId && <Form form={form} layout="vertical">
      <Form.Item name="forwardMarginPercent" label="Forward margin (%)" rules={[{required:true}]}><InputNumber min={0} max={1000} className="w-48" /></Form.Item>
      <Form.Item name="rtoSameAsForward" valuePropName="checked"><Checkbox>RTO margin same as forward</Checkbox></Form.Item>
      <Form.Item noStyle shouldUpdate={(a,b) => a.rtoSameAsForward !== b.rtoSameAsForward}>
        {({getFieldValue}) => !getFieldValue("rtoSameAsForward") && <Form.Item name="rtoMarginPercent" label="RTO margin (%)" rules={[{required:true}]}><InputNumber min={0} max={1000} className="w-48" /></Form.Item>}
      </Form.Item>
      <Button type="primary" icon={<Save size={16}/>} loading={save.isPending} onClick={submit}>Save margins</Button>
    </Form>}
  </div>;
}
