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
    <Tabs defaultActiveKey="parcel" items={[
      { key: "parcel", label: "Parcel pricing", children: <div className="space-y-5">
        <PricingTab />
        <details className="rounded-xl border border-slate-300 bg-slate-50 p-4"><summary className="cursor-pointer font-semibold text-slate-900">Parcel zone settings</summary><div className="mt-4"><B2cZonesTab /></div></details>
      </div> },
      { key: "freight", label: "B2B / heavy load pricing", children: <div className="space-y-5">
        <ZoneRatesTab />
        <details className="rounded-xl border border-slate-300 bg-slate-50 p-4"><summary className="cursor-pointer font-semibold text-slate-900">Freight zones and PIN codes</summary><div className="mt-4 space-y-5"><B2bZonesTab /><PincodesTab /></div></details>
        <details className="rounded-xl border border-slate-300 bg-slate-50 p-4"><summary className="cursor-pointer font-semibold text-slate-900">Additional freight charges</summary><div className="mt-4"><AdditionalChargesTab /></div></details>
      </div> },
    ]} />
  </div>;
}
