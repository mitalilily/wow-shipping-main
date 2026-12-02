import type { Pagination } from "../service-providers/types";

export interface CodRemittanceItem {
  id: string;
  userId: string;
  orderId: string;
  orderType: "B2B" | "B2C";
  orderNumber: string;
  awbNumber: string;
  courierPartner: string;
  codAmount: number;
  remittableAmount: number;
  status: "pending" | "credited" | "remitted";
  collectedAt: string;
  creditedAt?: string;
  utrNumber?: string;
  notes?: string;
  user?: {
    email: string | null;
    name: string | null;
    businessName: string | null;
    codRemittanceCycleType?: "dplus" | "weekly" | null;
    codRemittanceCycleDays?: number | null;
    codRemittanceCycleWeekday?: number | null;
    codRemittanceCycleHoldDays?: number | null;
  };
}

export interface CodRemittanceBatch {
  id: string;
  batchNumber: string;
  expectedDate?: string | null;
  remittanceDate?: string | null;
  utrNumber?: string | null;
  codAvailable: number | string;
  deductions: number | string;
  remittedAmount: number | string;
  creditAdjusted: number | string;
  bankPayout: number | string;
  manualPayout: number | string;
  remittanceMethod: string;
  status: string;
  totalAwbs: number;
  sellerName?: string | null;
  sellerEmail?: string | null;
}

export interface CodRemittanceUserGroup {
  userId: string;
  user: NonNullable<CodRemittanceItem["user"]>;
  remittanceCount: number;
  pendingCount: number;
  creditedCount: number;
  totalCodAmount: number;
  totalRemittableAmount: number;
  earliestCollectedAt?: string | null;
  latestCollectedAt?: string | null;
  latestCreditedAt?: string | null;
  remittances: CodRemittanceItem[];
}

export interface CodRemittanceStats {
  totalPending: number;
  todayCredited: number;
  totalCredited: number;
  usersWithPending: number;
}

export interface ListRemittancesResponse {
  remittances?: CodRemittanceItem[];
  groups?: CodRemittanceUserGroup[];
  pagination: Pagination;
}

export interface RemittanceCyclePayload {
  cycleType: "dplus" | "weekly";
  cycleDays: number;
  weeklyDay: number;
  holdDays: number;
}

export interface ListRemittancesParams {
  groupBy?: "user";
  status?: string;
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  limit?: number;
  sortField?: string;
  sortOrder?: string;
}

export interface CreditRemittancePayload {
  utrNumber?: string;
  creditDate?: string;
  amount?: number;
  notes?: string;
}

export interface CreditSettlementPreview {
  userId: string;
  seller: { name?: string | null; email?: string | null; sellerCode?: string | null };
  remittanceIds: string[];
  totalRemittance: number;
  assignedLimit: number;
  usedCredit: number;
  availableCredit: number;
  usedCreditAfterSettlement: number;
  availableCreditAfterSettlement: number;
  creditAdjustment: number;
  bankPayout: number;
  hasInvalidRows: boolean;
}

export interface SettlementPreviewItem {
  awbNumber: string;
  courierAmount: number;
  remittanceId?: string;
  ourAmount?: number;
  category: "matched" | "discrepancy" | "not_found" | "already_credited";
  difference?: number;
}

export interface SettlementPreviewResponse {
  items: SettlementPreviewItem[];
  summary: {
    matched: number;
    discrepancies: number;
    notFound: number;
    alreadyCredited: number;
  };
}

export interface ConfirmSettlementPayload {
  remittanceIds: string[];
  utrNumber: string;
}

export interface ConfirmSettlementResponse {
  message: string;
  credited: number;
  failed: number;
  errors: string[];
}
