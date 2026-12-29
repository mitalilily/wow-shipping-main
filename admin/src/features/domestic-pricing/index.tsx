import { useState } from "react";
import { Drawer, Tabs } from "antd";
import B2cZonesTab from "@/features/b2c-pricing/components/ZonesTab";
import PricingTab from "@/features/b2c-pricing/components/PricingTab";
import AdditionalChargesTab from "@/features/b2b-pricing/components/AdditionalChargesTab";
import GeographicZones from "@/features/b2b-pricing/components/GeographicZones";

export default function DomesticPricingPage() {
  const [zonesOpen, setZonesOpen] = useState(false);
  return <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
    <div>
      <h1 className="text-lg font-semibold text-slate-900">Domestic Pricing</h1>
      <p className="mt-1 text-sm text-slate-600">Manage parcel pricing and live quote margins for business freight.</p>
    </div>
    <Tabs defaultActiveKey="parcel" items={[
      { key: "parcel", label: "Parcel pricing", children: <div className="space-y-5">
        <PricingTab />
        <details className="rounded-xl border border-slate-300 bg-slate-50 p-4"><summary className="cursor-pointer font-semibold text-slate-900">Parcel zone settings</summary><div className="mt-4"><B2cZonesTab /></div></details>
      </div> },
      { key: "freight", label: "B2B / heavy load pricing", children: <div className="space-y-5">
        <AdditionalChargesTab onViewZones={() => setZonesOpen(true)} />
      </div> },
    ]} />
    <Drawer title="B2B freight zones and PIN lookup" open={zonesOpen} onClose={() => setZonesOpen(false)} width="min(100%, 960px)" destroyOnHidden>
      <GeographicZones />
    </Drawer>
  </div>;
}
