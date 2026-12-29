import { Tabs } from "antd";
import GeographicZones from "./components/GeographicZones";
import AdditionalChargesTab from "./components/AdditionalChargesTab";
import RateCalculatorTab from "./components/RateCalculatorTab";

export default function B2bPricingPage() {
  return (
    <div className="space-y-4">
      <div className="bg-background-elevated border border-border-light rounded-xl px-3 py-3 sm:px-5 sm:py-4">
        <h1 className="text-base sm:text-lg font-semibold text-foreground mb-3 sm:mb-4">B2B Pricing Management</h1>
        <Tabs
          defaultActiveKey="zones"
          size="small"
          tabBarGutter={12}
          items={[
            { key: "zones", label: "Zones & PIN lookup", children: <GeographicZones /> },
            { key: "charges", label: "Live quote margins", children: <AdditionalChargesTab /> },
            { key: "calculator", label: "Quote Calculator", children: <RateCalculatorTab /> },
          ]}
        />
      </div>
    </div>
  );
}
