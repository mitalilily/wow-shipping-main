export interface ReportField {
  key: string;
  label: string;
}

export interface ReportFieldCategory {
  id: string;
  label: string;
  description: string;
  fields: ReportField[];
}

export interface ReportPreset {
  id: string;
  label: string;
  description: string;
  keys: string[];
}

export interface ReportDefinition {
  id: string;
  label: string;
  description: string;
  sourceLabel: string;
  dateField?: string;
  merchantField?: string;
  fieldCategories: ReportFieldCategory[];
  presets: ReportPreset[];
}

export interface ReportCatalogResponse {
  fields: ReportField[];
  reports: ReportDefinition[];
}

/** Maximum date range allowed by the server (must match server constant) */
export const MAX_REPORT_RANGE_DAYS = 186;

export interface ReportFilters {
  /** Optional — ISO date (YYYY-MM-DD). Omit both dates for All Dates. */
  from?: string;
  /** Optional — ISO date (YYYY-MM-DD). */
  to?: string;
  dateField?: "createdAt" | "awbAssignedAt";
  status?: string[];
  search?: string;
  paymentType?: string[];
  orderType?: string;
  courier?: string[];
  city?: string;
  state?: string;
  pincode?: string;
  weightMin?: number;
  weightMax?: number;
  amountMin?: number;
  amountMax?: number;
  /** Admin-only: scope to a specific merchant */
  userId?: string;
}
