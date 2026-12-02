import { api } from "@/lib/api";
import { evidenceFormData, type EvidencePayload } from "../../../../shared/WeightEvidenceModal";

export const weightManagementApi = {
  detail: (id: string) => api.get<Record<string, any>>(`/weight-management/discrepancies/${id}`).then((r) => r.data),
  saveEvidencePackage: (kind: "discrepancies" | "freezes", id: string, payload: EvidencePayload) => api.post(`/weight-management/${kind}/${id}/evidence-package`, evidenceFormData(payload), { headers: { "Content-Type": "multipart/form-data" }, timeout: 180000 }),
  loadEvidenceImage: (key: string) => api.get<Blob>("/weight-management/evidence", { params: { key }, responseType: "blob" }).then((r) => r.data),
  listDiscrepancies: (params: Record<string, unknown>) => api.get("/weight-management/discrepancies", { params }).then((r) => r.data),
  exportDiscrepancies: (params: Record<string, unknown>) => api.get<Blob>("/weight-management/discrepancies/export", { params, responseType: "blob" }).then((r) => r.data),
  createDiscrepancy: (body: Record<string, unknown>) => api.post("/weight-management/discrepancies", body).then((r) => r.data),
  importDiscrepancies: (file: File) => { const form = new FormData(); form.append("file", file); return api.post("/weight-management/discrepancies/import", form, { headers: { "Content-Type": "multipart/form-data" } }).then((r) => r.data); },
  action: (id: string, body: Record<string, unknown>) => api.post(`/weight-management/discrepancies/${id}/action`, body).then((r) => r.data),
  evidence: (id: string, file: File) => { const form = new FormData(); form.append("image", file); return api.post(`/weight-management/discrepancies/${id}/evidence`, form, { headers: { "Content-Type": "multipart/form-data" } }); },
  listFreezes: (params: Record<string, unknown>) => api.get("/weight-management/freezes", { params }).then((r) => r.data),
  createFreeze: (body: Record<string, unknown>) => api.post("/weight-management/freezes", body).then((r) => r.data),
  freezeAction: (id: string, action: string, details?: Record<string, unknown>) => api.post(`/weight-management/freezes/${id}/action`, { action, details }).then((r) => r.data),
  freezeEvidence: (id: string, file: File, category?: string) => { const form = new FormData(); form.append("image", file); if (category) form.append("category", category); return api.post(`/weight-management/freezes/${id}/evidence`, form, { headers: { "Content-Type": "multipart/form-data" } }); },
};
