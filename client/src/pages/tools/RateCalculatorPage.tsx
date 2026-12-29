import { Link } from "react-router-dom";
import { PageHeader } from "@/components/common/PageHeader";
import { ratesApi } from "@/lib/ratesApi";
import { DomesticCalculator, type DomesticQuoteRequest } from "../../../../shared/DomesticCalculator";

const expand = (request: DomesticQuoteRequest) => request.boxes.flatMap((box) =>
  Array.from({ length: box.quantity }, () => ({
    weight: box.weight, length: box.length, breadth: box.breadth, height: box.height,
  })),
);

export function RateCalculatorPage() {
  return <div className="space-y-5">
    <PageHeader title="Rate Calculator" subtitle="Compare priced domestic courier services" />
    <nav className="wow-tabs" aria-label="Calculator type"><Link to="/tools/rate-calculator" aria-current="page">Domestic</Link><Link to="/tools/international-rate-calculator">International</Link></nav>
    <DomesticCalculator
      fetchParcel={async (request) => {
        const boxes = expand(request);
        const first = boxes[0];
        const rows = await ratesApi.getAvailableCouriers({
          origin: request.origin, destination: request.destination,
          weight: Math.ceil(boxes.reduce((sum, box) => sum + box.weight * 1000, 0)),
          length: first.length, breadth: first.breadth, height: first.height,
          packages: boxes.length > 1 ? boxes : undefined,
          paymentType: request.paymentType, orderAmount: request.orderAmount,
          codAmount: request.paymentType === "cod" ? request.orderAmount : undefined, orderType: request.orderType,
        });
        return rows.map((row) => ({ key: `parcel:${row.courierId}`, name: row.name, logo: row.logo, serviceProvider: row.serviceProviderDisplayName, mode: row.mode, kind: "parcel" as const,
          total: row.rate.totalCharge, zone: row.zone.name,
          chargeableWeightKg: row.chargeableWeight / 1000 }));
      }}
      fetchFreight={async (request) => {
        const rows = await ratesApi.getB2bAvailableCouriers({
          origin: request.origin, destination: request.destination, packages: expand(request),
          paymentType: request.paymentType, orderAmount: request.orderAmount,
        });
        return rows.map((row) => ({ key: `freight:${row.courierId}`, name: row.name, logo: row.logo, serviceProvider: row.serviceProviderDisplayName, mode: "Freight", kind: "freight" as const,
          total: row.rate.total, zone: `${row.zone.originName} → ${row.zone.destinationName}`,
          chargeableWeightKg: row.billableWeight }));
      }}
    />
  </div>;
}
