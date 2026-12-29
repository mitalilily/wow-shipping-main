import { useState } from "react";
import { Segmented } from "antd";
import { useSearchParams } from "react-router-dom";
import { Calculator } from "lucide-react";
import PageHeader from "@/components/common/PageHeader";
import { usePlans } from "@/features/plans/queries";
import { LiveInternationalCalculator } from "@/features/international/LiveInternationalCalculator";
import { rateCalculatorApi } from "./api";
import { b2bRateCalculatorApi } from "@/features/b2b-pricing/api";
import { DomesticCalculator, type DomesticQuoteRequest } from "../../../../shared/DomesticCalculator";

const expand = (request: DomesticQuoteRequest) => request.boxes.flatMap((box) =>
  Array.from({ length: box.quantity }, () => ({
    weight: box.weight, length: box.length, breadth: box.breadth, height: box.height,
  })),
);

export default function RateCalculatorPage() {
  const [params] = useSearchParams();
  const [scope, setScope] = useState<"Domestic" | "International">(params.get("type") === "International" ? "International" : "Domestic");
  const plans = usePlans({ isActive: true });
  return <div className="space-y-5">
    <PageHeader icon={Calculator} title="Rate Calculator" subtitle="Compare priced courier services for a route" />
    <Segmented value={scope} onChange={(value) => setScope(value as typeof scope)} options={["Domestic", "International"]} />
    {scope === "International" ? <LiveInternationalCalculator admin embedded /> : <DomesticCalculator
      plans={(plans.data?.plans ?? []).map((plan) => ({ label: plan.name, value: plan.slug }))}
      fetchParcel={async (request) => {
        const boxes = expand(request);
        const first = boxes[0];
        const rows = await rateCalculatorApi.getAvailableCouriers({
          origin: request.origin, destination: request.destination,
          weight: Math.ceil(boxes.reduce((sum, box) => sum + box.weight * 1000, 0)),
          length: first.length, breadth: first.breadth, height: first.height,
          packages: boxes.length > 1 ? boxes : undefined,
          paymentType: request.paymentType, orderAmount: request.orderAmount,
          orderType: request.orderType, plan: request.plan,
        });
        return rows.map((row) => ({ key: `parcel:${row.courierId}`, name: row.name, logo: row.logo, serviceProvider: row.serviceProviderDisplayName, mode: row.mode, kind: "parcel" as const,
          total: row.rate.totalCharge, zone: row.zone.name,
          chargeableWeightKg: row.chargeableWeight / 1000 }));
      }}
      fetchFreight={async (request) => {
        const response = await b2bRateCalculatorApi.calculate({
          origin: request.origin, destination: request.destination, packages: expand(request),
          paymentType: request.paymentType, orderAmount: request.orderAmount, plan: request.plan,
        });
        return response.data.map((row) => ({ key: `freight:${row.courierId}`, name: row.name, logo: row.logo, serviceProvider: row.serviceProviderDisplayName, mode: "Freight", kind: "freight" as const,
          total: row.rate.total, zone: `${row.zone.originName} → ${row.zone.destinationName}`,
          chargeableWeightKg: row.billableWeight }));
      }}
    />}
  </div>;
}
