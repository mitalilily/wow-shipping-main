import type { Pagination } from "../service-providers/types";

export interface CourierListItem {
  serviceProviderId?: string;
  id: string;
  name: string;
  originalName: string;
  requiresInvoicePdf: boolean;
  serviceProvider: string;
  serviceProviderDisplayName: string;
  /** courier_brands row this courier is mapped to, null when unmapped. */
  brandId: string | null;
  brandName: string | null;
  brandLogo: string | null;
  courierType: "delivery";
  businessType: string[];
  isEnabled: boolean;
  /** Mark to render — the courier's own logo override, else its brand logo. */
  logo: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CourierStats {
  total: number;
  enabled: number;
  disabled: number;
  delivery: number;
}

export interface CreateCourierPayload {
  name: string;
  serviceProvider: string;
  courierType: "delivery";
  brandId?: string | null;
  businessType?: string[];
  isEnabled?: boolean;
  logo?: string | null;
}

export interface UpdateCourierPayload {
  name?: string;
  displayName?: string | null;
  requiresInvoicePdf?: boolean;
  brandId?: string | null;
  logo?: string | null;
}

export interface ListCouriersResponse {
  filters?: { brands:Array<{id:string;name:string}>; providers:Array<{id:string;name:string;slug:string}>; businessTypes:string[]; unmapped:boolean };
  couriers: CourierListItem[];
  pagination: Pagination;
  stats: CourierStats;
}
