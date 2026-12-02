export interface CourierBrandListItem {
  id: string;
  slug: string;
  name: string;
  logoUrl: string | null;
  isActive: boolean;
  /** How many couriers currently point at this brand. */
  courierCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface ListCourierBrandsResponse {
  brands: CourierBrandListItem[];
}

export interface CreateCourierBrandPayload {
  name: string;
  slug?: string;
  logoUrl?: string | null;
  isActive?: boolean;
}

export interface UpdateCourierBrandPayload {
  name?: string;
  logoUrl?: string | null;
  isActive?: boolean;
}
