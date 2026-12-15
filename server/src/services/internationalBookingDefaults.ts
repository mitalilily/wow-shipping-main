import { createHash } from "node:crypto";

/** Values derived from the seller's existing selections, never prices or declarations. */
export function courierDeliveryTerms(data: any): string {
  if (data.preferences?.incoterm === "DDP") return "DDP";
  if (data.preferences?.incoterm === "DAP") return "DDU";
  if (data.dutyPayer === "sender") return "DDP";
  if (data.dutyPayer === "recipient") return "DDU";
  return "";
}

/** SkyNet accepts customer-supplied alphanumeric label/tracking references.
 * This is a request reference until the carrier explicitly confirms it. */
export function skynetSubmissionReference(orderId: string): string {
  return `WOW${createHash("sha256").update(orderId).digest("hex").slice(0, 25).toUpperCase()}`;
}

export function skynetBookingData(data: any, account: { originCode?: string }, orderId?: string) {
  return {
    ...data,
    skynet: {
      ...data.skynet,
      originCode: account.originCode || data.skynet?.originCode || "",
      termsOfTrade: courierDeliveryTerms(data) || data.skynet?.termsOfTrade || "",
      // The ordinary booking uses the seller's invoice, not the optional
      // carrier invoice generator and its internal template/line-weight fields.
      freeFormInvoice: false,
      ...(orderId ? { trackingNo: skynetSubmissionReference(orderId) } : {}),
    },
  };
}
