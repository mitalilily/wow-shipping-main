import { AppError } from "../utils/AppError.js";

/** Select an attached seller original; never synthesize a carrier invoice. */
export function originalShipmentDocument(
  data: any,
  documents: any[],
  ownerId: string,
  kind: string,
) {
  const ids = Array.isArray(data.documentIds) ? data.documentIds : [];
  const wanted = kind === "invoice" ? "invoice" : "packingList";
  const matches = documents.filter(
    (doc) =>
      doc.user_id === ownerId && ids.includes(doc.id) && doc.kind === wanted,
  );
  if (matches.length !== 1 || matches[0].mime !== "application/pdf")
    throw new AppError(
      409,
      "Attach one original PDF for this document, or download the required original from the shipment documents list.",
    );
  return matches[0];
}
