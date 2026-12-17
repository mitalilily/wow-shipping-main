import { Button, Drawer } from "antd";
import { ArrowUpFromLine, Globe, Package, Plus, Truck } from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import type { ReactNode } from "react";
import "./order-workspace.css";

export function OrderListHeader({ international = false, canCreate = true }: {
  international?: boolean;
  canCreate?: boolean;
}) {
  const { isSuperadmin } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  function show(panel: string) {
    const next = new URLSearchParams(params);
    next.set("panel", panel);
    next.delete("awb");
    setParams(next);
  }
  return (
    <header className="order-list-header">
      <div className="order-list-heading">
        <span className="order-list-icon">{international ? <Globe size={21} /> : <Package size={21} />}</span>
        <h1>{international ? "International Orders" : "Domestic Orders"}</h1>
      </div>
      <nav className="order-list-nav" aria-label="Order lists">
        <Link to="/orders" aria-current={!international ? "page" : undefined}>Domestic</Link>
        {isSuperadmin && <Link to="/orders/international" aria-current={international ? "page" : undefined}>International</Link>}
      </nav>
      <div className="order-list-actions">
        <Button icon={<Truck size={16} />} onClick={() => show("track")}>Track shipment</Button>
        {canCreate && <>
          <Button icon={<ArrowUpFromLine size={16} />} onClick={() => show("upload")}>Bulk upload</Button>
          <Button type="primary" icon={<Plus size={16} />} onClick={() => navigate(international ? "/orders/create?type=international" : "/orders/create")}>
            Create shipment
          </Button>
        </>}
      </div>
    </header>
  );
}

export function OrderListDrawer({ kind, title, children }: {
  kind: "track" | "upload";
  title: string;
  children: ReactNode;
}) {
  const [params, setParams] = useSearchParams();
  const open = params.get("panel") === kind;
  return (
    <Drawer
      title={title}
      open={open}
      destroyOnHidden
      width={kind === "upload" ? "min(100%, 850px)" : "min(100%, 650px)"}
      rootClassName="order-list-drawer"
      onClose={() => setParams(previous => {
        const next = new URLSearchParams(previous);
        next.delete("panel");
        next.delete("awb");
        return next;
      }, { replace: true })}
    >
      {open && children}
    </Drawer>
  );
}

export function OrderTotals({ metrics }: { metrics: { label: string; value: number; tone?: string }[] }) {
  return (
    <dl className="order-list-totals" aria-label="Order counts">
      {metrics.map(metric => (
        <div key={metric.label} data-tone={metric.tone || "neutral"}>
          <dt>{metric.label}</dt>
          <dd>{new Intl.NumberFormat("en-IN").format(metric.value)}</dd>
        </div>
      ))}
    </dl>
  );
}
