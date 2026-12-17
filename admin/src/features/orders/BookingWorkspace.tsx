import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { Globe, Package, Truck } from "lucide-react";
import { Button } from "antd";
import SingleBookingPage from "@/features/operations/SingleBookingPage";
import InternationalBookingPage from "@/features/international/InternationalBookingPage";
import { useAuth, useCan } from "@/contexts/AuthContext";
import "./order-workspace.css";

export function BookingWorkspace() {
  const [params, updateParams] = useSearchParams();
  const { isSuperadmin } = useAuth();
  const canBook = useCan("order.update_status");
  const international = params.get("type")?.toLowerCase() === "international";
  const type = international ? "international" : params.get("type")?.toUpperCase() === "B2B" ? "B2B" : "B2C";
  const shipment = international ? params.get("shipment") : params.get("draft");
  const modes = [
    ...(canBook ? [{ id: "B2C", label: "Domestic B2C", Icon: Package }, { id: "B2B", label: "Domestic B2B", Icon: Truck }] : []),
    ...(isSuperadmin ? [{ id: "international", label: "International", Icon: Globe }] : []),
  ];
  if ((international && !isSuperadmin) || (!international && !canBook))
    return <Navigate to="/orders" replace />;
  return (
    <div className="order-workspace order-booking-shell">
      <header className="order-list-header">
        <div className="order-list-heading"><span className="order-list-icon"><Package size={21} /></span>
          <h1>{shipment ? (international ? "International shipment" : "Domestic shipment") : "Create shipment"}</h1>
        </div>
        {!shipment && (
          <div className="order-list-actions" role="group" aria-label="Shipment type">
            {modes.map(({ id, label, Icon }) => (
              <Button key={id} aria-pressed={id === type} type={id === type ? "primary" : "default"}
                icon={<Icon size={16} />} onClick={() => updateParams({ type: id })}>{label}</Button>
            ))}
          </div>
        )}
        {shipment && <Link className="order-back-link" to={international ? "/orders/international" : "/orders"}>Back to orders</Link>}
      </header>
      {international
        ? <InternationalBookingPage />
        : <SingleBookingPage key={type} />}
    </div>
  );
}

export function LegacyBookingRedirect() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const next = new URLSearchParams(params);
  next.set("type", "international");
  if (id) next.set("shipment", id);
  return <Navigate to={`/orders/create?${next}`} replace />;
}

export function LegacyOrderTool({ international = false, panel }: { international?: boolean; panel: "track" | "upload" }) {
  const [params] = useSearchParams();
  const next = new URLSearchParams(params);
  next.set("panel", panel);
  return <Navigate to={`${international ? "/orders/international" : "/orders"}?${next}`} replace />;
}
