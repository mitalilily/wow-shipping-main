import { Tabs } from "antd";
import B2cZonesTab from "@/features/b2c-pricing/components/ZonesTab";
import PricingTab from "@/features/b2c-pricing/components/PricingTab";
import B2bZonesTab from "@/features/b2b-pricing/components/ZonesTab";
import PincodesTab from "@/features/b2b-pricing/components/PincodesTab";
import ZoneRatesTab from "@/features/b2b-pricing/components/ZoneRatesTab";
import AdditionalChargesTab from "@/features/b2b-pricing/components/AdditionalChargesTab";

export default function DomesticPricingPage() {
  return <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
    <div>
      <h1 className="text-lg font-semibold text-slate-900">Domestic Pricing</h1>
      <p className="mt-1 text-sm text-slate-600">Manage parcel and business freight rates in one place. Courier service eligibility still controls which rates can be used.</p>
    </div>
    <Tabs defaultActiveKey="parcel-rates" items={[
      { key: "parcel-rates", label: "Parcel rates", children: <PricingTab /> },
      { key: "parcel-zones", label: "Parcel zones", children: <B2cZonesTab /> },
      { key: "freight-rates", label: "Freight rates", children: <ZoneRatesTab /> },
      { key: "freight-zones", label: "Freight zones", children: <B2bZonesTab /> },
      { key: "freight-pins", label: "Freight PIN codes", children: <PincodesTab /> },
      { key: "freight-charges", label: "Freight charges", children: <AdditionalChargesTab /> },
    ]} />
  </div>;
}
