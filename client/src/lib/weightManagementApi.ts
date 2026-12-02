import { api } from "./api";
import { evidenceFormData, type EvidencePayload } from "../../../shared/WeightEvidenceModal";

export type WeightDiscrepancy = {
  id: string; userId: string; awb: string; orderNumber?: string | null; courierPartner?: string | null;
  productName?: string | null; sku?: string | null; quantity: number; appliedWeight?: number | null;
  courierDeadWeight?: number | null; courierVolumetricWeight?: number | null; courierChargedWeight?: number | null;
  dimensions?: { length?: number; breadth?: number; height?: number } | null;
  excessWeight?: number | null; excessCharge: string; status: string; autoSubmitAt?: string | null;
  evidenceKeys: string[]; metadata?: Record<string, unknown> | null; createdAt: string; updatedAt: string;
};
export type WeightFreeze = { id: string; productId?: string | null; productName?: string | null; sku?: string | null; channel?: string | null; orderCount: number; currentWeight?: number | null; status: string; autoSubmitAt?: string | null; evidenceKeys: string[]; metadata?: Record<string, unknown> | null; updatedAt: string; };

export const weightManagementApi = {
  saveEvidencePackage: (kind: "discrepancies" | "freezes", id: string, payload: EvidencePayload) => api.post(`/weight-management/${kind}/${id}/evidence-package`, evidenceFormData(payload), { headers: { "Content-Type": "multipart/form-data" }, timeout: 180000 }),
  loadEvidenceImage: (key: string) => api.get<Blob>("/weight-management/evidence", { params: { key }, responseType: "blob" }).then((r) => r.data),
  listDiscrepancies: (params: Record<string, unknown>) => api.get<{ discrepancies: WeightDiscrepancy[]; pagination: { total: number; page: number; pages: number } }>("/weight-management/discrepancies", { params }).then((r) => r.data),
  exportDiscrepancies: (params: Record<string, unknown>) => api.get<Blob>("/weight-management/discrepancies/export", { params, responseType: "blob" }).then((r) => r.data),
  detail: (id: string) => api.get<Record<string, any>>(`/weight-management/discrepancies/${id}`).then((r) => r.data),
  discrepancyAction: (id: string, body: { action: string; remarks?: string; reason?: string }) => api.post(`/weight-management/discrepancies/${id}/action`, body),
  addDiscrepancyEvidence: (id: string, file: File) => { const form = new FormData(); form.append("image", file); return api.post(`/weight-management/discrepancies/${id}/evidence`, form, { headers: { "Content-Type": "multipart/form-data" } }); },
  listFreezes: (params: Record<string, unknown>) => api.get<{ freezes: WeightFreeze[]; channels: string[]; pagination: { total: number; page: number; pages: number } }>("/weight-management/freezes", { params }).then((r) => r.data),
  freezeAction: (id: string, action: string, details?: Record<string, unknown>) => api.post(`/weight-management/freezes/${id}/action`, { action, details }),
  addFreezeEvidence: (id: string, file: File, category?: string) => { const form = new FormData(); form.append("image", file); if (category) form.append("category", category); return api.post(`/weight-management/freezes/${id}/evidence`, form, { headers: { "Content-Type": "multipart/form-data" } }); },
};
