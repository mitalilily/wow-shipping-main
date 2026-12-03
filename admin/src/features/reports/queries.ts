import { useQuery, useMutation } from "@tanstack/react-query";
import { reportsApi } from "./api";
import type { ReportFilters } from "./types";

export const REPORTS_KEY = ["admin", "reports"] as const;

export function useReportFields() {
  return useQuery({
    queryKey: [...REPORTS_KEY, "fields"],
    queryFn: reportsApi.getFields,
    staleTime: Infinity,
  });
}

export function useReportCatalog() {
  return useQuery({
    queryKey: [...REPORTS_KEY, "catalog"],
    queryFn: reportsApi.getCatalog,
    staleTime: 5 * 60_000,
  });
}

export function useReportPreview(
  reportType: string,
  filters: ReportFilters,
  options?: { enabled?: boolean },
) {
  return useQuery({
    queryKey: [...REPORTS_KEY, "preview", reportType, filters],
    queryFn: () => reportsApi.getPreview(reportType, filters),
    staleTime: 30_000,
    enabled: options?.enabled ?? true,
  });
}

export function useDownloadReport() {
  return useMutation({
    mutationFn: ({
      reportType,
      fields,
      filters,
      format,
    }: {
      reportType: string;
      fields: string[];
      filters: ReportFilters;
      format?: "csv" | "xlsx" | "pdf";
    }) => reportsApi.downloadCsv(reportType, fields, filters, format),
  });
}
