import { Segmented } from "antd";
import { Truck } from "lucide-react";
import { Navigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import InternationalTracking from "@/features/international/InternationalTrackingPage";
import DomesticTracking from "./index";
import "@/features/orders/order-workspace.css";

export function TrackingWorkspace() {
  const { isSuperadmin } = useAuth();
  const [params, setParams] = useSearchParams();
  const international = isSuperadmin && params.get("type") === "international";
  return (
    <div className="order-workspace">
      <header className="order-list-header">
        <div className="order-list-heading">
          <span className="order-list-icon"><Truck size={21} /></span>
          <h1>Shipment Tracking</h1>
        </div>
        {isSuperadmin && <Segmented
          aria-label="Shipment type"
          value={international ? "international" : "domestic"}
          options={[
            { label: "Domestic", value: "domestic" },
            { label: "International", value: "international" },
          ]}
          onChange={(type) => setParams(type === "international" ? { type } : {})}
        />}
      </header>
      {international ? <InternationalTracking /> : <DomesticTracking />}
    </div>
  );
}

export function InternationalTrackingRedirect() {
  const [params] = useSearchParams();
  const next = new URLSearchParams(params);
  next.set("type", "international");
  return <Navigate to={`/order-tracking?${next}`} replace />;
}
