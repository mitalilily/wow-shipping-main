import { api } from "@/lib/api";
import { downloadBlob } from "@/lib/utils";
import type { ReportCatalogResponse, ReportField, ReportFilters } from "./types";

export const reportsApi = {
  /** Fetch available report fields */
  async getFields(): Promise<ReportField[]> {
    const { data } = await api.get<ReportCatalogResponse>("/reports/fields");
    return data.fields;
  },

  async getCatalog(): Promise<ReportCatalogResponse> {
    const { data } = await api.get<ReportCatalogResponse>("/reports/fields");
    return data;
  },

  /** Get count of orders matching filters */
  async getPreview(reportType: string, filters: ReportFilters): Promise<number> {
    const params: Record<string, string> = {};
    params.reportType = reportType;
    if (filters.from) params.from = filters.from;
    if (filters.to) params.to = filters.to;
    if (filters.dateField) params.dateField = filters.dateField;
    if (filters.status?.length) params.status = filters.status.join(",");
    if (filters.search) params.search = filters.search;
    if (filters.paymentType?.length) params.paymentType = filters.paymentType.join(",");
    if (filters.orderType) params.orderType = filters.orderType;
    if (filters.courier?.length) params.courier = filters.courier.join(",");
    if (filters.userId) params.userId = filters.userId;
    const { data } = await api.get<{ count: number }>("/reports/preview", { params });
    return data.count;
  },

  /** Download CSV report */
  async downloadCsv(reportType: string, fields: string[], filters: ReportFilters): Promise<void> {
    // Server expects `from` / `to` at body root; remaining filters under `filters`
    const { from, to, ...rest } = filters;
    const { data } = await api.post(
      "/reports/generate",
      { reportType, fields, from, to, filters: rest },
      { responseType: "blob" },
    );
    const blob = new Blob([data], { type: "text/csv;charset=utf-8;" });
    const safeName = reportType.replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "");
    downloadBlob(blob, `admin_${safeName}_report_${new Date().toISOString().split("T")[0]}.csv`);
  },
};
