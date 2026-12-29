import { useEffect, useRef, useState } from "react";
import { Select, InputNumber, Input, Button, Form, Checkbox, Alert, Tag, message } from "antd";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { Save } from "lucide-react";
import { useB2bAdditionalCharges, useUpsertB2bAdditionalCharges } from "../queries";
import { useCouriers } from "@/features/couriers/queries";

const plans = ["basic","gold","platinum","diamond"].map(value => ({value,label:value[0].toUpperCase()+value.slice(1)}));

export default function AdditionalChargesTab() {
  const [courierId,setCourier] = useState<string>();
  const [plan,setPlan] = useState("basic");
  const [form] = Form.useForm();
  const [origin,setOrigin] = useState("110011");
  const [destination,setDestination] = useState("400001");
  const [loadingServices,setLoadingServices] = useState(false);
  const qc = useQueryClient();
  const catalogue = useQuery({queryKey:["b2b-service-catalogue"],queryFn:async() => (await api.get("/b2b/service-catalogue")).data.data as string[]});
  const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g,"");
  async function loadServices() {
    if (!/^\d{6}$/.test(origin) || !/^\d{6}$/.test(destination)) { message.error("Enter two six-digit PIN codes"); return; }
    setLoadingServices(true);
    try {
      await api.post("/service-providers/shipmozo/load-couriers", {packageType:"B2B",origin,destination,weight:10000});
      await qc.invalidateQueries({queryKey:["couriers"]});
      message.success("Returned services refreshed");
    } catch (error: any) { message.error(error.response?.data?.error || "Unable to load courier services"); }
    finally { setLoadingServices(false); }
  }
  const {data: courierData, isLoading: couriersLoading, isError: couriersError} = useCouriers({businessType:"b2b",configured:false,limit:1000});
  const couriers = (courierData?.couriers ?? []).filter((c: any) => c.businessType?.includes("b2b") && c.serviceProvider === "shipmozo");
  const missing = (catalogue.data ?? []).filter(name => !couriers.some((c: any) => normalize(c.originalName || c.name) === normalize(name)));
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
    <p className="text-sm font-medium text-slate-800">{couriersLoading ? "Loading B2B couriers..." : `${couriers.length} B2B courier services available to configure`}</p>
    {couriersError && <Alert type="error" showIcon message="B2B couriers could not be loaded" />}
    <div className="space-y-2 rounded-lg border border-border-light p-3">
      <strong>Shipmozo B2B services</strong>
      <p className="text-sm">Load services returned for a route to configure their margins. A service must have a real provider ID.</p>
      <div className="flex flex-wrap gap-2">
        <Input aria-label="Origin PIN" value={origin} maxLength={6} onChange={e=>setOrigin(e.target.value.replace(/\D/g,""))} className="w-28" />
        <Input aria-label="Destination PIN" value={destination} maxLength={6} onChange={e=>setDestination(e.target.value.replace(/\D/g,""))} className="w-28" />
        <Button loading={loadingServices} onClick={loadServices}>Load services</Button>
      </div>
      {missing.length > 0 && <details><summary>{missing.length} listed services not yet loaded</summary>
        <div className="flex flex-wrap gap-1 mt-2">{missing.map(name => <Tag key={name}>{name}</Tag>)}</div>
      </details>}
    </div>
    <div className="flex flex-wrap gap-3">
      <Select showSearch optionFilterProp="label" placeholder="Select B2B courier" loading={couriersLoading} value={courierId} onChange={setCourier} className="w-72"
        options={couriers.map((c: any) => ({label:`${c.name}  -  ${c.serviceProviderDisplayName || "Shipmozo"}`,value:c.id}))} />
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
