import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { ShipmentReview } from "./ShipmentReview";
export default function InternationalOrdersPage() {
  const [status, setStatus] = useState("all"), [search, setSearch] = useState(""), [selected, setSelected] = useState<string | null>(null);
  const query = useQuery({ queryKey: ["/international"], queryFn: async () => (await api.get("/international")).data });
  const rows = (query.data?.orders || []).filter((o: any) => (status === "all" || o.status === status) && `${o.reference} ${o.awb || ""} ${o.user_id}`.toLowerCase().includes(search.toLowerCase()));
  return <div className="wow-international"><div className="wow-row"><h1>International Orders</h1><Link className="wow-primary" to="/international/bulk-upload">Bulk upload</Link></div>
    <nav className="wow-tabs" aria-label="Order type"><Link to="/orders?type=B2C">B2C</Link><Link to="/orders?type=B2B">B2B</Link><Link aria-current="page" to="/orders/international">International</Link></nav>
    <div className="wow-form-actions"><label className="wow-field"><span>Search reference, AWB or seller</span><input value={search} onChange={e => setSearch(e.target.value)} /></label><label className="wow-field"><span>Status</span><select value={status} onChange={e => setStatus(e.target.value)}>{["all","draft","ready","booking_pending","booked","in_transit","delivered","cancelled"].map(s => <option key={s} value={s}>{s.replace(/_/g," ")}</option>)}</select></label></div>
    {query.error && <p role="alert" className="wow-notice wow-error">Unable to load international orders. Please retry.</p>}
    {query.isLoading ? <p role="status">Loading international orders…</p> : <div className="wow-table-scroll"><table className="wow-table"><thead><tr><th>Reference</th><th>Seller</th><th>Courier service</th><th>Status</th><th>AWB</th><th>Details</th></tr></thead><tbody>{rows.map((o: any) => <tr key={o.id}><td>{o.reference}</td><td>{query.data.sellers.find((s: any) => s.id === o.user_id)?.seller_code || o.user_id}</td><td>{o.courier_name || "International courier service"}</td><td>{o.status}</td><td>{o.awb || "Unbooked"}</td><td><button className="wow-secondary" type="button" onClick={() => setSelected(o.id)}>View shipment</button></td></tr>)}</tbody></table>{!rows.length && <p className="wow-empty">No international orders match these filters.</p>}</div>}
    {selected && <ShipmentReview id={selected} basePath="/international" client={api} onClose={() => setSelected(null)} />}
  </div>;
}
