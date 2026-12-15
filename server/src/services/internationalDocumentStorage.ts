import { createHash } from "node:crypto";
import { openInternational, sealInternational } from "./international.js";
import { downloadDocument, uploadDocument, deleteDocument } from "./storage.js";
import { isStorageConfigured } from "../config/storage.js";
import { AppError } from "../utils/AppError.js";

const MARKER = "r2:v1:";
export type DocumentStorage = {
  configured: typeof isStorageConfigured;
  upload: typeof uploadDocument;
  download: typeof downloadDocument;
  remove: typeof deleteDocument;
};
const storage: DocumentStorage = { configured: isStorageConfigured, upload: uploadDocument, download: downloadDocument, remove: deleteDocument };
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function internationalDocumentKey(user: string, id: string) {
  if (!idPattern.test(user) || !idPattern.test(id)) throw new AppError(400, "Invalid document owner or identifier");
  return `international/${user}/kyc/${id}.encrypted`;
}
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export function isCloudInternationalDocument(value: string) { return value.startsWith(MARKER); }

/** Preserve authenticated encryption; PostgreSQL stores only a versioned integrity reference. */
export async function storeInternationalDocument(user: string, id: string, buffer: Buffer, cloud = true, backend = storage) {
  const sealed = sealInternational(buffer.toString("base64"), `${user}:document:${id}`);
  if (!cloud) return sealed;
  if (!backend.configured()) throw new AppError(503, "Document storage is unavailable. Contact support before uploading compliance files.");
  await backend.upload(internationalDocumentKey(user, id), Buffer.from(sealed), "application/octet-stream");
  return MARKER + digest(sealed);
}

export async function readInternationalDocument(doc: { id: string; user_id: string; encrypted_data: string }, backend = storage) {
  let sealed = doc.encrypted_data;
  if (isCloudInternationalDocument(sealed)) {
    if (!/^r2:v1:[a-f0-9]{64}$/.test(sealed)) throw new AppError(502, "Invalid stored document reference");
    const stored = await backend.download(internationalDocumentKey(doc.user_id, doc.id));
    sealed = stored.buffer.toString("utf8");
    if (MARKER + digest(sealed) !== doc.encrypted_data) throw new AppError(502, "Stored document integrity check failed");
  }
  return Buffer.from(openInternational(sealed, `${doc.user_id}:document:${doc.id}`), "base64");
}

export async function discardInternationalDocument(user: string, id: string, reference: string) {
  if (isCloudInternationalDocument(reference)) await deleteDocument(internationalDocumentKey(user, id));
}

/** Carrier-generated labels are immutable snapshots; callers authorize access before this helper. */
export async function cachedInternationalPdf(user: string, order: string, kind: string, source: string, generate: () => Promise<Buffer>, backend = storage) {
  if (!idPattern.test(user) || !idPattern.test(order) || !/^[a-z0-9-]{1,30}$/.test(kind)) throw new AppError(400, "Invalid shipment document reference");
  const key = `international/${user}/shipments/${order}/${kind}-${digest(source)}.pdf`;
  if (backend.configured()) {
    try { const cached = await backend.download(key); if (cached.buffer.subarray(0, 5).toString() !== "%PDF-") throw new AppError(502,"Stored carrier label is not a PDF"); return cached.buffer; }
    catch (error: any) { if (!["NoSuchKey", "NotFound"].includes(error?.name) && error?.$metadata?.httpStatusCode !== 404) throw error; }
  }
  const pdf = await generate();
  if (pdf.subarray(0, 5).toString() !== "%PDF-") throw new AppError(502, "Carrier document is not a PDF");
  if (backend.configured()) await backend.upload(key, pdf, "application/pdf");
  return pdf;
}
