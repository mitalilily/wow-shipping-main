import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./weight-evidence.css";
import "./weight-discrepancy-details.css";

type Data = Record<string, any>;
const currency = (value: unknown) => value === null || value === undefined ? "—" : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(Number(value));
const date = (value: string | null | undefined) => value ? new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "Not recorded";
const kg = (value: unknown) => value === null || value === undefined ? "Not recorded" : `${Number(Number(value).toFixed(6))} kg`;
const dims = (value: Data | null | undefined) => value ? `${value.length ?? "—"} × ${value.breadth ?? value.width ?? "—"} × ${value.height ?? "—"} cm` : "Not recorded";

export default function WeightDiscrepancyDetails({ id, loadDetail, onClose, onAccept }: {
  id: string; loadDetail: (id: string) => Promise<Data>; onClose: () => void; onAccept?: (id: string) => Promise<void>;
}) {
  const [data, setData] = useState<Data | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false), [reload, setReload] = useState(0);
  const ref = useRef<HTMLDivElement>(null), close = useRef(onClose), busyRef = useRef(false); close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null, overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden"; ref.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busyRef.current) { event.preventDefault(); close.current(); }
      if (event.key === "Tab") {
        const nodes = Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled), summary, a[href]') ?? []).filter((n) => n.getClientRects().length);
        if (event.shiftKey && (document.activeElement === nodes[0] || document.activeElement === ref.current)) { event.preventDefault(); nodes[nodes.length - 1]?.focus(); }
        if (!event.shiftKey && document.activeElement === nodes[nodes.length - 1]) { event.preventDefault(); nodes[0]?.focus(); }
      }
    };
    document.addEventListener("keydown", key);
    return () => { document.body.style.overflow = overflow; document.removeEventListener("keydown", key); previous?.focus(); };
  }, []);
  useEffect(() => {
    let active = true; setError("");
    loadDetail(id).then((result) => { if (active) setData(result); }).catch((cause) => { if (active) setError(cause?.response?.data?.error ?? "Could not load shipment details. Please retry."); });
    return () => { active = false; };
  }, [id, loadDetail, reload]);
  const accept = async () => {
    if (!onAccept || busyRef.current) return;
    setError(""); busyRef.current = true; setBusy(true);
    try { await onAccept(id); close.current(); }
    catch (cause) { setError((cause as Data)?.response?.data?.error ?? "The wallet adjustment could not be completed."); }
    finally { busyRef.current = false; setBusy(false); }
  };
  const d = data?.discrepancy, s = data?.shipment, calc = data?.calculation, wallet = data?.wallet, terms = data?.pricingTerms;
  const verified = calc?.status === "verified";
  const booked = calc?.original ?? (s?.bookingCharges ? { forward: s.bookingCharges.freightCharge ?? s.bookingCharges.forward, cod: s.bookingCharges.codCharges, other: s.bookingCharges.otherCharges, total: s.bookingCharges.totalCharge, rtoQuote: s.bookingCharges.rto } : {});
  return createPortal(<div className="we-backdrop"><div className="we-dialog wd-dialog" role="dialog" aria-modal="true" aria-labelledby="wd-title" tabIndex={-1} ref={ref}>
    <header><div><h2 id="wd-title">Shipment &amp; Weight Adjustment Details</h2><small>{d?.orderNumber ?? "Loading…"}{d?.awb ? ` · AWB ${d.awb}` : ""}</small></div><button type="button" aria-label="Close shipment details" disabled={busy} onClick={onClose}>×</button></header>
    {error && <p role="alert" className="we-error">{error} <button type="button" onClick={() => setReload((r) => r + 1)}>Retry</button></p>}
    {!data && !error && <p role="status">Loading booking, pricing and wallet details…</p>}
    {data && <>
      <h3>Shipment at booking</h3><dl className="wd-facts">
        <div><dt>Order / Shipment</dt><dd>{s?.systemOrderId ?? d.orderNumber ?? "—"} / {s?.orderId ?? "—"}</dd></div>
        <div><dt>Booked at (IST)</dt><dd>{date(s?.bookedAt)}</dd></div>
        <div><dt>Order created at (IST)</dt><dd>{date(s?.createdAt)}</dd></div>
        <div><dt>Discrepancy recorded at (IST)</dt><dd>{date(d.createdAt)}</dd></div>
        <div><dt>Payment / Status</dt><dd>{s?.paymentType ?? "—"} / {s?.status ?? "—"}</dd></div>
        <div><dt>Courier service</dt><dd>{s?.courierName ?? "Not recorded"}</dd></div>
        <div><dt>Destination</dt><dd>{s?.destination ? [s.destination.city, s.destination.state, s.destination.pincode].filter(Boolean).join(", ") : "—"}</dd></div>
        <div><dt>Product</dt><dd>{d.productName ?? "—"} · Qty {d.quantity ?? "—"}</dd></div>
        <div><dt>Plan at booking</dt><dd>{terms?.sellerPlan?.name ?? terms?.sellerPlan?.slug ?? "Historical plan unavailable"}</dd></div>
      </dl>
      <h3>Weight comparison</h3><div className="wd-table-wrap"><table><thead><tr><th>Measurement</th><th>At booking</th><th>Courier reported</th></tr></thead><tbody>
        <tr><td>Actual / dead weight</td><td>{kg(s?.actualWeightKg)}</td><td>{kg(d.courierDeadWeight)}</td></tr>
        <tr><td>Package dimensions</td><td>{dims(s?.dimensions)}</td><td>{dims(d.dimensions)}</td></tr>
        <tr><td>Volumetric weight</td><td>{s?.dimensions ? kg(Number(s.dimensions.length) * Number(s.dimensions.breadth) * Number(s.dimensions.height) / Number(terms?.b2bZoneRate?.volumetricDivisor ?? 5000)) : "Not recorded"}</td><td>{kg(d.courierVolumetricWeight)}</td></tr>
        <tr><td>Chargeable weight</td><td>{kg(calc?.originalWeightKg ?? s?.chargeableWeightKg ?? d.appliedWeight)}</td><td>{kg(d.courierChargedWeight)}</td></tr>
      </tbody></table></div><p>Weight difference: {kg(Number(d.courierChargedWeight) - Number(calc?.originalWeightKg ?? s?.chargeableWeightKg ?? d.appliedWeight))}</p>
      {calc?.originalBillableWeight != null && <p className="wd-muted">Billable weight after saved plan minimums and rounding: {kg(calc.originalBillableWeight)} at booking → {kg(calc.revisedBillableWeight)} revised.</p>}
      {!verified && <p className="we-error" role="status">{calc?.message ?? "Historical pricing needs review."} No wallet adjustment can be confirmed until booking-time terms are verified.</p>}
      <h3>Shipping charge breakdown</h3><div className="wd-table-wrap"><table><thead><tr><th>Component</th><th>Charged at booking</th><th>Revised using booking rates</th><th>Difference</th></tr></thead><tbody>
        {([ ["forward", "Forward freight"], ["cod", "COD service charge"], ["other", "Other shipping charges"], ["total", "Total shipping charge"] ] as const).map(([key, label]) => <tr key={key} className={key === "total" ? "wd-total" : ""}><td>{label}</td><td>{currency(booked[key])}</td><td>{verified ? currency(calc.revised[key]) : "Review required"}</td><td>{verified ? currency(calc.revised[key] - booked[key]) : "—"}</td></tr>)}
      </tbody></table></div>
      <p className="wd-muted">RTO rate quoted at booking: {currency(booked.rtoQuote)}. A quoted RTO rate is not a booking debit and is not added to this weight adjustment.</p>
      {!!s?.bookingTransactions?.length && <details className="we-history"><summary>Original booking wallet deductions</summary><ul>{s.bookingTransactions.map((t: Data, i: number) => <li key={i}>{date(t.createdAt)} · {currency(t.amount)} · {t.reason}</li>)}</ul></details>}
      <section className="wd-wallet" aria-label="Wallet adjustment"><h3>Wallet adjustment</h3>
        {verified && Number(calc.priorSettledAdjustment ?? 0) !== 0 && <p>Earlier net weight adjustments already settled: {currency(calc.priorSettledAdjustment)}. {wallet?.pending ? "Only the remaining difference is applied now." : "The completed wallet transaction is shown below."}</p>}
        <dl className="wd-facts"><div><dt>Current wallet balance</dt><dd>{currency(wallet?.currentBalance)}</dd></div><div><dt>{wallet?.pending ? "On approval" : "Settlement status"}</dt><dd>{!verified ? "Pricing review required" : !wallet?.pending ? d.status : wallet.direction === "debit" ? `${currency(wallet.adjustmentAmount)} to be deducted` : wallet.direction === "credit" ? `${currency(wallet.adjustmentAmount)} to be added` : "No wallet change"}</dd></div>
        <div><dt>{wallet?.pending ? "Projected balance after approval" : "Current balance (already settled / closed)"}</dt><dd>{currency(wallet?.projectedBalance)}</dd></div></dl>
        {!!wallet?.settlements?.length && <ul>{wallet.settlements.map((t: Data, i: number) => <li key={i}>{date(t.createdAt)} · {t.type === "credit" ? "Added" : "Deducted"} {currency(t.amount)}</li>)}</ul>}
        <p className="wd-muted">Opening this popup does not move money. Balance is checked again when the adjustment is confirmed.</p>
      </section>
      <details className="we-history"><summary>Saved rate card &amp; audit basis</summary><p>Source: {calc?.source ?? "Not recorded"} · Zone: {terms?.zone ?? "—"} · Card revision: {terms?.pricingCardRevision ?? "Legacy snapshot"}</p><p className="wd-muted">Rate-card version: {terms?.pricingCardVersionId ?? "Legacy snapshot / unavailable"}<br/>Seller assignment version: {terms?.sellerAssignmentVersionId ?? "Not recorded"}<br/>Plan version: {terms?.planVersionId ?? "Not recorded"}<br/>Pricing captured: {date(terms?.capturedAt)}</p>
        {!!terms?.weightSlabs?.length && <div className="wd-table-wrap"><table><thead><tr><th>Slab (grams)</th><th>Forward</th><th>COD flat</th><th>COD %</th></tr></thead><tbody>{terms.weightSlabs.map((slab: Data, i: number) => <tr key={i}><td>{slab.minWeight} – {slab.maxWeight ?? "No upper limit"}</td><td>{currency(terms.selectedZoneRate?.slabRates?.[i]?.forward)}</td><td>{currency(terms.selectedZoneRate?.slabRates?.[i]?.codCharges)}</td><td>{terms.selectedZoneRate?.slabRates?.[i]?.codPercent ?? "—"}</td></tr>)}</tbody></table></div>}
        {terms?.b2bZoneRate && <p>B2B rate: {currency(terms.b2bZoneRate.ratePerKg)} / kg · Minimum weight {kg(terms.additionalCharges?.minimumChargeableWeight)} · Minimum freight {currency(terms.additionalCharges?.minimumChargeableAmount)}</p>}
        <p>CSV / courier reference amount: {currency(data.reference?.importedExcessAmount)}. This reference does not determine the seller wallet charge.</p>
        {data.reference?.previouslyRecordedAmount != null && <p>Previously recorded amount, retained for audit: {currency(data.reference.previouslyRecordedAmount)}</p>}
      </details>
      <details className="we-history"><summary>Discrepancy activity</summary><ul>{data.history?.map((h: Data, i: number) => <li key={i}>{date(h.createdAt)} · {h.action.replaceAll("_", " ")}{h.remarks ? ` · ${h.remarks}` : ""}</li>)}</ul></details>
    </>}
    <footer><button type="button" disabled={busy} onClick={onClose}>Close</button>{onAccept && wallet?.pending && <button type="button" className="we-submit" disabled={busy || !verified} onClick={accept}>{busy ? "Confirming…" : !verified ? "Pricing review required" : wallet.direction === "debit" ? `Confirm debit ${currency(wallet.adjustmentAmount)}` : wallet.direction === "credit" ? `Confirm credit ${currency(wallet.adjustmentAmount)}` : "Confirm no-charge adjustment"}</button>}</footer>
  </div></div>, document.body);
}
