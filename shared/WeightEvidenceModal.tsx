import { createContext, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./weight-evidence.css";

export const photoSlots = [
  ["product_front", "Product Image From Front"], ["product_back", "Product Image From Back"],
  ["package_length", "Package Length Image"], ["package_width", "Package Width Image"],
  ["package_height", "Package Height Image"], ["scale", "Shipment on weighing scale"], ["package_label", "Package with label"],
] as const;
type Details = { productCategory: string; productUrl: string; dimensions: { length: number; width: number; height: number }; actualWeight: number };
type Submission = { id: string; actorRole: string; submittedAt: string; details: Details & { chargeableWeight: number }; files: Array<{ category: string; key: string }> };
type Attachment = { key: string; category: string; actorRole: string; uploadedAt: string };
export type EvidenceRecord = { id: string; orderNumber?: string | null; productId?: string | null; awb?: string | null; productName?: string | null; evidenceKeys?: string[]; metadata?: unknown };
export type EvidencePayload = { submissionId: string; details: Details; files: Array<{ category: string; file: File }> };

export function evidenceFormData(payload: EvidencePayload) {
  const form = new FormData();
  form.append("submissionId", payload.submissionId);
  form.append("details", JSON.stringify(payload.details));
  for (const item of payload.files) form.append(item.category, item.file);
  return form;
}

type ImagePreview = { url: string; label: string; trigger: HTMLElement | null };
const EvidencePreviewContext = createContext<(preview: ImagePreview) => void>(() => undefined);

function Photo({ file, evidenceKey, loadImage, label }: { file?: File; evidenceKey?: string; loadImage: (key: string) => Promise<Blob>; label: string }) {
  const onPreview = useContext(EvidencePreviewContext);
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    setFailed("");
    setUrl("");
    void (async () => {
      try {
        const blob = file ?? (evidenceKey ? await loadImage(evidenceKey) : undefined);
        if (!active) return;
        if (!blob?.size || !blob.type.startsWith("image/")) throw new Error("Invalid image response");
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      } catch (cause) {
        const error = cause as { status?: number; response?: { status?: number } };
        const status = error?.status ?? error?.response?.status;
        if (active) setFailed(status === 401 ? "Your session has expired. Sign in again to view this evidence." : status === 403 ? "You do not have permission to view this evidence." : status === 404 ? "This evidence image is no longer available." : "Image could not be loaded. Please retry.");
      }
    })();
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [file, evidenceKey, loadImage, attempt]);
  if (failed) return <div className="we-image-error" role="alert"><span>{failed}</span><button type="button" onClick={() => setAttempt((value) => value + 1)} aria-label={`Retry ${label}`}>Retry image</button></div>;
  if (!url) return <span role="status">Loading image…</span>;
  return <button className="we-photo-preview" type="button" aria-label={`View ${label}`} onClick={(event) => onPreview({ url, label, trigger: event.currentTarget })}><img src={url} alt={label} onError={() => setFailed("This image could not be displayed. Please retry.")} /></button>;
}

export default function WeightEvidenceModal({ record, onClose, onSave, loadImage }: {
  record: EvidenceRecord; onClose: () => void; onSave: (payload: EvidencePayload) => Promise<void>; loadImage: (key: string) => Promise<Blob>;
}) {
  const meta = (record.metadata ?? {}) as { evidenceSubmissions?: Submission[]; evidenceAttachments?: Attachment[]; awb?: string };
  const history = Array.isArray(meta.evidenceSubmissions) ? meta.evidenceSubmissions : [];
  const attachments = Array.isArray(meta.evidenceAttachments) ? meta.evidenceAttachments : [];
  const last = history[history.length - 1]?.details;
  const [category, setCategory] = useState(last?.productCategory ?? "");
  const [productUrl, setProductUrl] = useState(last?.productUrl ?? "");
  const [measurements, setMeasurements] = useState({ length: last?.dimensions.length?.toString() ?? "", width: last?.dimensions.width?.toString() ?? "", height: last?.dimensions.height?.toString() ?? "", actualWeight: last?.actualWeight?.toString() ?? "" });
  const [files, setFiles] = useState<Record<string, File>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<ImagePreview | null>(null);
  const previewRef = useRef<ImagePreview | null>(null);
  previewRef.current = preview;
  const previewClose = useRef<HTMLButtonElement>(null);
  const closePreview = () => {
    const trigger = previewRef.current?.trigger;
    setPreview(null);
    requestAnimationFrame(() => { if (trigger?.isConnected) trigger.focus(); });
  };
  const closePreviewRef = useRef(closePreview);
  closePreviewRef.current = closePreview;
  useEffect(() => { if (preview) previewClose.current?.focus(); }, [preview]);
  const [submissionId] = useState(() => crypto.randomUUID());
  const dialog = useRef<HTMLDivElement>(null);
  const busyRef = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.current?.focus();
    const keydown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busyRef.current) { e.preventDefault(); if (previewRef.current) closePreviewRef.current(); else closeRef.current(); }
      if (e.key === "Tab") {
        const nodes = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), a[href], summary') ?? []).filter((n) => n.getClientRects().length);
        const first = nodes[0], end = nodes[nodes.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { e.preventDefault(); end?.focus(); }
        if (!e.shiftKey && document.activeElement === end) { e.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener("keydown", keydown);
    return () => { document.body.style.overflow = overflow; document.removeEventListener("keydown", keydown); previous?.focus(); };
  }, []);
  const chargeable = Math.max(Number(measurements.actualWeight) || 0, (Number(measurements.length) * Number(measurements.width) * Number(measurements.height) / 5000) || 0);
  const changeFile = (name: string, file?: File) => {
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) { setError("Choose a JPEG, PNG or WebP image, up to 8 MB per image."); return; }
    setError("");
    setFiles((current) => ({ ...current, [name]: file }));
  };
  const uploadBox = ([name, label]: typeof photoSlots[number]) => <div className="we-photo-slot" key={name}>
    {files[name] ? <><Photo file={files[name]} loadImage={loadImage} label={label} /><span>{label}</span><button type="button" disabled={busy} onClick={() => setFiles((current) => { const next = { ...current }; delete next[name]; return next; })}>Remove</button></> : <label><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M14 3H6v18h12V7zM14 3v5h5M8 17l3-4 2 2 2-3 2 5"/><circle cx="10" cy="10" r="1"/></svg><span>Upload image</span><span>{label}</span><input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} aria-label={label} onChange={(e) => { changeFile(name, e.target.files?.[0]); e.target.value = ""; }} /></label>}
  </div>;
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busyRef.current) return;
    if (!Object.keys(files).length) { setError("Please add at least one evidence image."); return; }
    busyRef.current = true; setBusy(true); setError("");
    try {
      await onSave({ submissionId, details: { productCategory: category, productUrl, dimensions: { length: Number(measurements.length), width: Number(measurements.width), height: Number(measurements.height) }, actualWeight: Number(measurements.actualWeight) }, files: Object.entries(files).map(([category, file]) => ({ category, file })) });
      closeRef.current();
    } catch (cause) {
      const response = cause as { response?: { data?: { error?: string; message?: string } } };
      setError(response.response?.data?.error ?? response.response?.data?.message ?? "Evidence could not be saved. Your selected images are retained; please retry.");
    } finally { busyRef.current = false; setBusy(false); }
  };
  const categorizedKeys = new Set([...history.flatMap((s) => s.files.map((f) => f.key)), ...attachments.map((a) => a.key)]);
  const legacyKeys = (record.evidenceKeys ?? []).filter((key) => !categorizedKeys.has(key));
  return createPortal(<EvidencePreviewContext.Provider value={setPreview}><div className="we-backdrop"><div className="we-dialog" role="dialog" aria-modal="true" aria-labelledby="we-title" tabIndex={-1} ref={dialog}>
    <header><div><h2 id="we-title">{preview ? `Evidence preview: ${preview.label}` : <>Add Product &amp; Package Details For Order ID: {record.orderNumber || record.productId || record.awb || "—"}</>}</h2>{(record.awb || meta.awb) && <small>AWB: {record.awb || meta.awb}</small>}</div><button type="button" ref={previewClose} aria-label={preview ? "Close image preview" : "Close evidence"} disabled={busy} onClick={preview ? closePreview : onClose}>×</button></header>
    {preview && <section className="we-expanded-image" aria-label="Enlarged evidence image"><img src={preview.url} alt={preview.label} /><button type="button" onClick={closePreview}>Back to evidence</button></section>}
    <form onSubmit={save} hidden={Boolean(preview)}>
      <fieldset disabled={busy}>
        <h3>Add Product Details</h3>
        <section className="we-section"><div className="we-product-fields">
          <label>Product Name<input value={record.productName || ""} readOnly placeholder="Product name unavailable" /></label>
          <label>Product Category <span>(Optional)</span><input value={category} maxLength={200} onChange={(e) => setCategory(e.target.value)} placeholder="Enter Product Category" /></label>
          <label>Product URL <span>(Optional)</span><input type="url" value={productUrl} maxLength={2048} onChange={(e) => setProductUrl(e.target.value)} placeholder="Enter Product URL" /></label>
        </div><p>Product Images</p><div className="we-product-photos">{photoSlots.slice(0, 2).map(uploadBox)}</div></section>
        <h3>Package Details</h3>
        <section className="we-section"><div className="we-measurements">
          {([ ["length", "Length (cm)"], ["width", "Width (cm)"], ["height", "Height (cm)"], ["actualWeight", "Actual Weight (kg)"] ] as const).map(([name, label]) => <label key={name}>{label}<input type="number" required min="0.001" max={name === "actualWeight" ? 10000 : 1000} step="0.001" value={measurements[name]} onChange={(e) => setMeasurements((m) => ({ ...m, [name]: e.target.value }))} /></label>)}
          <label>Chargeable Weight (kg)<input value={chargeable.toFixed(3)} readOnly /></label>
        </div><small>Chargeable weight is the higher of actual and volumetric weight.</small><p>Upload Sample Package Images</p><div className="we-package-photos">{photoSlots.slice(2).map(uploadBox)}</div></section>
      </fieldset>
      <p className="we-note">Volumetric weight = length × width × height ÷ 5000. Saving evidence does not change your shipment charges or request a weight freeze.</p>
      <details className="we-history" open={(record.evidenceKeys?.length ?? 0) > 0}><summary>Previously submitted evidence ({record.evidenceKeys?.length ?? 0} images)</summary>
        <div className="we-evidence-groups">{(["admin", "seller"] as const).map((role) => <section className="we-evidence-group" key={role} aria-label={role === "admin" ? "Evidence by admin" : "Evidence by seller"}>
          <h3>{role === "admin" ? "By Admin" : "By Seller"}</h3>
          {!history.some((s) => s.actorRole === role) && !attachments.some((a) => a.actorRole === role) && <p>No evidence uploaded by {role} yet.</p>}
          {history.filter((s) => s.actorRole === role).map((s) => <section key={s.id}><strong>{new Date(s.submittedAt).toLocaleString("en-IN")}</strong><p>{s.details.dimensions.length} × {s.details.dimensions.width} × {s.details.dimensions.height} cm · Actual: {s.details.actualWeight} kg · Chargeable: {s.details.chargeableWeight} kg</p>{s.details.productCategory && <p>Category: {s.details.productCategory}</p>}{s.details.productUrl && /^https?:\/\//i.test(s.details.productUrl) && <a href={s.details.productUrl} target="_blank" rel="noreferrer">Product URL</a>}<div className="we-saved-photos">{s.files.map((f) => <div key={f.key}><Photo evidenceKey={f.key} loadImage={loadImage} label={photoSlots.find(([c]) => c === f.category)?.[1] ?? f.category} /><small>{photoSlots.find(([c]) => c === f.category)?.[1] ?? f.category}</small></div>)}</div></section>)}
          {attachments.filter((a) => a.actorRole === role).map((a) => <section key={a.key}><strong>{new Date(a.uploadedAt).toLocaleString("en-IN")}</strong><div className="we-saved-photos"><Photo evidenceKey={a.key} loadImage={loadImage} label={photoSlots.find(([c]) => c === a.category)?.[1] ?? a.category} /></div></section>)}
        </section>)}</div>
        {!!legacyKeys.length && <section><strong>Earlier uploads — uploader not recorded</strong><p>These images predate uploader identification and cannot be reliably assigned to admin or seller.</p><div className="we-saved-photos">{legacyKeys.map((key, i) => <Photo key={key} evidenceKey={key} loadImage={loadImage} label={`Earlier evidence ${i + 1}`} />)}</div></section>}
      </details>
      {error && <p role="alert" className="we-error">{error}</p>}
      <footer><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" disabled={busy} className="we-submit">{busy ? "Saving evidence…" : "Save Evidence"}</button></footer>
    </form>
  </div></div></EvidencePreviewContext.Provider>, document.body);
}
