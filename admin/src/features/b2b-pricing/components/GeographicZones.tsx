import { useState } from "react";
import { Input, Table, Alert } from "antd";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

type Group = {cities?:string[]; states?:string[]};
export default function GeographicZones() {
  const [pin,setPin] = useState("");
  const groups = useQuery({queryKey:["b2b-geographic-zones"],queryFn:async() => (await api.get("/b2b/geographic-zones")).data.data as Record<string,Group>});
  const lookup = useQuery({queryKey:["b2b-zone-pin",pin],enabled:pin.length===6,
    queryFn:async() => (await api.get("/b2b/geographic-zones/pincode/"+pin)).data.data as {city:string;state:string;zone:string|null}|null});
  return <div className="space-y-4">
    <h2 className="text-base font-semibold text-slate-900">B2B freight zones and PIN lookup</h2>
    <Alert type="info" showIcon message="B2B zones follow the configured city and state mapping. Exact PIN exceptions take priority. PINs are resolved from the active location directory." />
    <Input value={pin} maxLength={6} placeholder="Check a six digit PIN" onChange={e=>setPin(e.target.value.replace(/\D/g,""))} className="max-w-xs" />
    {pin.length===6 && <p>{lookup.isLoading ? "Looking up…" : lookup.isError ? "Lookup failed" : lookup.data ? [lookup.data.city,lookup.data.state,lookup.data.zone ?? "Unmapped"].join(" · ") : "PIN not found in the location directory"}</p>}
    <Table size="small" rowKey="code" pagination={false} loading={groups.isLoading} dataSource={Object.entries(groups.data ?? {}).map(([code,g])=>({code, cities:g.cities?.join(", ") ?? "", states:g.states?.join(", ") ?? ""}))}
      columns={[{title:"Zone",dataIndex:"code",width:85},{title:"City exceptions",dataIndex:"cities"},{title:"States",dataIndex:"states"}]} />
  </div>;
}
