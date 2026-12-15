import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db } from "../config/db.js";
import { pickupAddresses, platformSettings } from "../db/schema.js";
import { rows, openInternational } from "./international.js";
import {
  requiredOrderDocuments,
  validateKycSubmission,
} from "./internationalCompliance.js";
import { AppError } from "../utils/AppError.js";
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
  const kyc = JSON.parse(
    openInternational(profile.encrypted_data, `${user}:kyc`),
  );
  const docs = await rows(
    sql`SELECT id,kind,name FROM wowshipping_international_documents WHERE user_id=${user}::uuid`,
  );
  validateKycSubmission(kyc, docs);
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
  const missing = requiredOrderDocuments(data).filter(
    (kind) =>
      !selected.some(
        (d) => d.kind === kind || (kind === "lut" && d.kind === "bond"),
      ),
  );
  if (missing.length)
    throw new AppError(
      400,
      `Attach required shipment documents: ${missing.join(", ")}`,
    );
  return { profile, kyc, documents: selected, pickup };
}
export async function requireClearanceReview(
  user: string,
  order: any,
  data: any,
) {
  if (data.complianceVersion !== 2)
    throw new AppError(
      409,
      "Update this shipment using the complete international form before live booking",
    );
  const state = await internationalReadiness(user, data);
  const approval = await db.query.platformSettings.findFirst({
    where: eq(platformSettings.key, `international.clearance.${order.id}`),
  });
  const value = approval?.value as any;
  if (
    value?.fingerprint !==
      clearanceFingerprint(order, state.profile, state.pickup) ||
    value?.status !== "approved"
  )
    throw new AppError(
      409,
      "Admin must approve this shipment’s current customs document pack and carrier handling before booking",
    );
  return state;
}
