import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { pickupAddresses } from "../db/schema.js";
import { rows, openInternational } from "./international.js";
import {
  requiredOrderDocuments,
  SHIPMENT_DOCUMENT_LABELS,
  validateKycSubmission,
} from "./internationalCompliance.js";
import { AppError } from "../utils/AppError.js";
import { internationalKycContext } from "./internationalKycContext.js";
export const clearanceFingerprint = (order: any, profile: any, pickup?: any) =>
  createHash("sha256")
    .update(
      order.encrypted_data +
        profile.encrypted_data +
        String(profile.revision) +
        JSON.stringify(pickup || {}),
    )
    .digest("hex");
export async function internationalReadiness(user: string, data: any) {
  const [profile] = await rows(
    sql`SELECT * FROM wowshipping_international_profiles WHERE user_id=${user}::uuid AND section='kyc'`,
  );
  if (!profile || profile.status !== "approved")
    throw new AppError(
      409,
      "International exporter KYC must be approved first",
    );
  const storedKyc = JSON.parse(
    openInternational(profile.encrypted_data, `${user}:kyc`),
  );
  const docs = await rows(
    sql`SELECT id,kind,name FROM wowshipping_international_documents WHERE user_id=${user}::uuid`,
  );
  const domestic = await internationalKycContext(user);
  const kyc = { ...domestic.defaults, ...storedKyc };
  validateKycSubmission(kyc, [...docs, ...domestic.evidence], domestic.approved);
  const pickup = await db.query.pickupAddresses.findFirst({
    where: eq(pickupAddresses.id, data.pickupAddressId),
  });
  if (!pickup || pickup.userId !== user || !pickup.isActive)
    throw new AppError(400, "Select your active pickup address");
  if (
    data.preferences.purpose === "Commercial" ||
    data.customsRoute === "CSB-V"
  ) {
    if (!kyc.iec || !kyc.adCode || !kyc.adCodeRegistered || !kyc.adCodePort)
      throw new AppError(
        400,
        "Commercial export requires IEC and registered AD code/port",
      );
    if (!kyc.gstin && !(kyc.gstStatus === "exempt" && kyc.gstExemptionReason))
      throw new AppError(
        400,
        "Complete exporter GST registration or exemption",
      );
  }
  if (
    kyc.authorisationExpiry &&
    kyc.authorisationExpiry < new Date().toISOString().slice(0, 10)
  )
    throw new AppError(400, "Courier authorisation has expired");
  const selected = docs.filter((d) => data.documentIds.includes(d.id));
  if (selected.length !== new Set(data.documentIds).size)
    throw new AppError(
      400,
      "A selected document is unavailable or belongs to another account",
    );
  // Reuse approved account evidence instead of asking the seller to reselect it.
  const reusable = ["authorisation", "lut", "bond"];
  for (const kind of reusable) {
    if (!selected.some(d => d.kind === kind)) {
      const existing = docs.find(d => d.kind === kind);
      if (existing) selected.push(existing);
    }
  }
  const required = requiredOrderDocuments(data).filter(kind => data.carrier !== "shipmozo" || !["invoice", "packingList", "giftDeclaration", "sampleDeclaration"].includes(kind));
  const missing = required.filter(
    (kind) =>
      !selected.some(
        (d) => d.kind === kind || (kind === "lut" && d.kind === "bond"),
      ),
  );
  if (missing.length)
    throw new AppError(
      400,
      `Attach required shipment documents: ${missing.map(kind => SHIPMENT_DOCUMENT_LABELS[kind] || "Courier authorisation").join(", ")}`,
    );
  return { profile, kyc, documents: selected, pickup };
}
export async function requireClearanceReview(
  user: string,
  _order: any,
  data: any,
) {
  if (data.complianceVersion !== 2)
    throw new AppError(
      409,
      "Update this shipment using the complete international form before live booking",
    );
  // Account KYC and shipment data are checked automatically. There is no
  // separate WOW per-shipment approval requirement before requesting an AWB.
  return internationalReadiness(user, data);
}
