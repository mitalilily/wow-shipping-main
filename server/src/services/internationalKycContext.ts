import { sql } from "drizzle-orm";
import { db } from "../config/db.js";

type RecordRow = Record<string, any>;

/** Reuse approved domestic identity and registration evidence without copying private files. */
export async function internationalKycContext(userId: string) {
  const result = await db.execute(sql`SELECT u.name,u.email,u.phone,u.contact_number,u.business_name,u.address,u.city,u.state,u.pincode,
    k.status AS domestic_status,k.business_structure,k.pan_card,k.aadhaar,k.business_pan,k.company_address_proof,
    k.board_resolution,k.partnership_deed,k.llp_agreement,k.gst_certificate,k.gstin
    FROM users u LEFT JOIN kyc_documents k ON k.user_id=u.id WHERE u.id=${userId}::uuid LIMIT 1`);
  const row = result.rows[0] as RecordRow | undefined;
  if (!row) return { approved: false, defaults: {}, evidence: [] as { kind: string }[] };
  const structure: Record<string, string> = {
    individual: "Individual", company: "Company", partnership_firm: "Partnership", sole_proprietor: "Sole Proprietor",
  };
  const defaults = {
    organisationType: structure[row.business_structure] || "",
    companyName: row.business_name || row.name || "",
    registeredAddress1: row.address || "",
    registeredCity: row.city || "",
    registeredState: row.state || "",
    registeredPostcode: row.pincode || "",
    contactName: row.name || "",
    contactEmail: row.email || "",
    contactPhone: row.contact_number || row.phone || "",
    gstin: row.gstin || "",
    gstStatus: row.gstin ? "registered" : "",
  };
  const approved = row.domestic_status === "approved";
  const available = (key: string) => approved && row[key]?.url && row[key]?.status === "approved";
  const evidence: { kind: string }[] = [];
  if (available("pan_card") || available("business_pan")) evidence.push({ kind: "pan" });
  if (available("pan_card") || available("aadhaar")) evidence.push({ kind: "identity" });
  if (available("company_address_proof") || available("aadhaar")) evidence.push({ kind: "addressProof" });
  if (["board_resolution", "partnership_deed", "llp_agreement", "business_pan"].some(available)) evidence.push({ kind: "businessRegistration" });
  if (available("gst_certificate")) evidence.push({ kind: "gstCertificate" });
  return { approved, defaults, evidence };
}
