import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowLeft, Box, CalendarDays, Check, CircleCheck, Clock3, Copy, Download, FileText, MapPin, Package, UserRound, Wallet } from "lucide-react";
import { api } from "@/lib/api";
import { CourierMark } from "@/components/common/CourierMark";

const money = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const stages = ["Booked", "Picked up", "In transit", "Out for delivery", "Delivered"];
const stageIndex: Record<string, number> = { booked: 0, picked_up: 1, in_transit: 2, customs: 2, out_for_delivery: 3, delivered: 4 };

export function InternationalShipmentDetail({ order, backTo, manageTo }: { order: any; backTo: string; manageTo: string }) {
  const [notice, setNotice] = useState("");
  const data = order.data || {};
  const documents = useQuery({
    queryKey: ["international-shipment-documents", order.id],
    queryFn: async () => (await api.get("/international/documents")).data.documents || [],
  });
  const tracking = useQuery({
    queryKey: ["international-shipment-tracking", order.id, order.awb],
    queryFn: async () => (await api.get("/international/tracking", { params: { awb: order.awb } })).data,
    enabled: !!order.awb,
    retry: false,
  });
  const selected = new Set<string>(data.documentIds || []);
  const attached = (documents.data || []).filter((document: any) => selected.has(document.id));
  const products = Array.isArray(data.products) ? data.products : [];
  const packages = Array.isArray(data.packages) ? data.packages : [];
  const goodsValue = products.reduce((sum: number, product: any) => sum + Number(product.price || 0) * Number(product.quantity || 0), 0);
  const goodsMoney = new Intl.NumberFormat("en-IN", { style: "currency", currency: data.preferences?.currency || "INR" });
  const step = stageIndex[order.status] ?? -1;
  const status = String(order.status || "Booked").replace(/_/g, " ");

  async function download(path: string, filename: string) {
    try {
      const response = await api.get(path, { responseType: "blob" });
      const url = URL.createObjectURL(response.data);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setNotice("This document is unavailable. Please retry or contact support."); }
  }

  return <main className="shipment-detail">
    <div className="shipment-detail-navigation"><Link className="shipment-detail-back" to={backTo}><ArrowLeft size={17} /> Back to Orders</Link><Link to={manageTo}>Booking actions</Link></div>
    {notice && <p className="shipment-detail-notice" role="alert">{notice}</p>}
    <section className="shipment-detail-hero">
      <div className="shipment-detail-hero-main">
        <div>
          <div className="shipment-detail-badges"><span>{status}</span><span>International</span></div>
          <h1>{data.orderId || order.reference} <button type="button" aria-label="Copy order ID" title="Copy order ID" onClick={() => void navigator.clipboard.writeText(data.orderId || order.reference)}><Copy size={15} /></button></h1>
          <p className="shipment-detail-reference">Shipment ID {order.reference}</p>
          <p className="shipment-detail-meta"><CalendarDays size={15} /> Created {new Date(order.createdAt).toLocaleDateString("en-IN")}</p>
        </div>
        <div className="shipment-detail-price"><small>SHIPPING PRICE</small><strong>{order.shippingPrice == null ? "—" : money.format(Number(order.shippingPrice))}</strong><span>Prepaid</span></div>
      </div>
      <div className="shipment-detail-hero-strip">
        <div><small>AWB NUMBER</small><strong>{order.awb || "Awaiting AWB"}</strong>{order.awb && <button type="button" aria-label="Copy AWB" title="Copy AWB" onClick={() => void navigator.clipboard.writeText(order.awb)}><Copy size={15} /></button>}</div>
        <div><small>COURIER PARTNER</small><span className="shipment-detail-courier"><CourierMark size="md" name={order.courierName || data.purchaseName} logo={order.courierLogo} /><strong>{order.courierName || data.purchaseName || "Courier service"}</strong></span></div>
        <div className="shipment-detail-downloads">
          {order.awb && <button type="button" onClick={() => void download(`/international/orders/${order.id}/documents/label`, "shipping-label.pdf")}><FileText size={16} /> Shipping label <Download size={14} /></button>}
          {attached.filter((doc: any) => ["invoice", "packingList"].includes(doc.kind)).map((doc: any) => <button type="button" key={doc.id} onClick={() => void download(`/international/documents/${doc.id}`, doc.name)}><FileText size={16} /> {doc.kind === "invoice" ? "Invoice" : "Packing list"} <Download size={14} /></button>)}
        </div>
      </div>
    </section>

    <section className="shipment-detail-card"><h2><CircleCheck size={19} /> Shipment Journey</h2><div className="shipment-detail-journey">{stages.map((label, index) => <div key={label} className={index <= step ? "is-complete" : ""}><span>{index <= step ? <Check size={17} /> : index + 1}</span><small>{label}</small></div>)}</div></section>
    <section className="shipment-detail-card"><h2><Clock3 size={19} /> Tracking History</h2>{tracking.isLoading ? <p>Loading scans…</p> : tracking.data?.events?.length ? <ol className="shipment-detail-timeline">{tracking.data.events.map((event: any, index: number) => <li key={index}><strong>{event.title || event.status || "Courier update"}</strong><p>{event.description || event.remarks || ""}</p><small>{[event.location, event.occurred_at || event.occurredAt].filter(Boolean).join(" · ")}</small></li>)}</ol> : <p>{tracking.isError ? "Tracking is temporarily unavailable." : "No courier scans yet."}</p>}</section>
    <div className="shipment-detail-metrics"><div><Package size={19} /><strong>{packages.length}</strong><small>PACKAGES</small></div><div><Box size={19} /><strong>{products.length}</strong><small>PRODUCTS</small></div><div><Wallet size={19} /><strong>{goodsMoney.format(goodsValue)}</strong><small>GOODS VALUE</small></div></div>
    <div className="shipment-detail-grid">
      <section className="shipment-detail-card"><h2><MapPin size={19} /> Delivery Address</h2><div className="shipment-detail-card-body"><strong>{data.name || "Recipient"}</strong><p>{[data.address1, data.address2, data.city, data.state, data.postalCode, data.country].filter(Boolean).join(", ")}</p><p>{[data.phone, data.email].filter(Boolean).join(" · ")}</p></div></section>
      <section className="shipment-detail-card"><h2><Wallet size={19} /> Charges</h2><div className="shipment-detail-card-body"><div className="shipment-detail-line"><span>Shipping price</span><strong>{order.shippingPrice == null ? "—" : money.format(Number(order.shippingPrice))}</strong></div><div className="shipment-detail-line"><span>Goods declared value</span><strong>{goodsMoney.format(goodsValue)}</strong></div></div></section>
    </div>
    <section className="shipment-detail-card"><h2><Package size={19} /> Contents & packages</h2><div className="shipment-detail-card-body"><div className="shipment-detail-products"><span>DESCRIPTION</span><span>QUANTITY</span><span>VALUE</span>{products.map((product: any, index: number) => <div className="shipment-detail-product" key={index}><strong>{product.name || product.description || "Item"}</strong><span>{product.quantity || 1}</span><strong>{goodsMoney.format(Number(product.price || 0) * Number(product.quantity || 1))}</strong></div>)}</div><p>{packages.map((pack: any, index: number) => `Box ${index + 1}: ${pack.weight || "—"} kg · ${pack.length || "—"} × ${pack.breadth || "—"} × ${pack.height || "—"} cm`).join(" | ")}</p></div></section>
    <div className="shipment-detail-grid">
      <section className="shipment-detail-card"><h2><UserRound size={19} /> Shipment information</h2><div className="shipment-detail-card-body"><div className="shipment-detail-line"><span>Shipment type</span><strong>{data.shipmentType || "—"}</strong></div><div className="shipment-detail-line"><span>Purpose</span><strong>{data.preferences?.purpose || "—"}</strong></div><div className="shipment-detail-line"><span>Invoice number</span><strong>{data.invoiceNumber || "—"}</strong></div><div className="shipment-detail-line"><span>Customs route</span><strong>{data.customsRoute || "—"}</strong></div></div></section>
      <section className="shipment-detail-card"><h2><FileText size={19} /> Attached documents</h2><div className="shipment-detail-card-body">{documents.isLoading ? <p>Loading documents…</p> : attached.length ? attached.map((doc: any) => <button className="shipment-detail-file" type="button" key={doc.id} onClick={() => void download(`/international/documents/${doc.id}`, doc.name)}><FileText size={17} /><span>{doc.name}</span><Download size={15} /></button>) : <p>No shipment documents attached.</p>}</div></section>
    </div>
  </main>;
}
