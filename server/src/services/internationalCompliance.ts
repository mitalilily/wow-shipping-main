import { AppError } from "../utils/AppError.js";
export const COMPLIANCE_DOCUMENT_KINDS = [
  "addressProof",
  "businessRegistration",
  "authorisation",
  "gstCertificate",
  "invoice",
  "packingList",
  "giftDeclaration",
  "sampleDeclaration",
  "lut",
  "bond",
  "certificateOfOrigin",
  "exportLicence",
  "msds",
  "batteryDeclaration",
  "foodCertificate",
  "prescription",
  "otherPermit",
];
export const SHIPMENT_DOCUMENT_LABELS: Readonly<Record<string, string>> = {
  invoice: "Invoice / pro-forma",
  packingList: "Packing list",
  giftDeclaration: "Gift declaration",
  sampleDeclaration: "Free sample declaration",
  lut: "LUT",
  bond: "Bond",
  certificateOfOrigin: "Certificate of origin",
  exportLicence: "Export licence",
  msds: "MSDS / safety sheet",
  batteryDeclaration: "Battery declaration",
  foodCertificate: "Food certificate",
  prescription: "Prescription / medical documentation",
  otherPermit: "Other permit",
};
const textFields = [
  "recipientType",
  "dutyPayerReference",
  "shipmentType",
  "customsRoute",
  "otherPurpose",
  "otherRoute",
  "documentDescription",
  "invoiceDate",
  "invoiceType",
  "dutyPayer",
  "importerName",
  "importerTaxType",
  "importerTaxId",
  "lutReference",
  "lutExpiry",
  "ecommercePlatform",
  "marketplaceOrderId",
  "restrictedDetails",
  "documentReason",
  "insuranceCurrency",
];
const flags = [
  "nonSaleDeclaration",
  "noCommercialValue",
  "restrictedGoods",
  "containsBattery",
  "containsLiquid",
  "containsFood",
  "containsMedicine",
  "customsDeclaration",
  "exporterConfirmed",
  "ecommerce",
];
export function internationalExtras(input: any, data: any, complete: boolean) {
  if (input.complianceVersion !== 2) return;
  data.complianceVersion = 2;
  for (const key of textFields) {
    if (input[key] !== undefined) {
      if (typeof input[key] !== "string" || input[key].length > 1000)
        throw new AppError(400, `Invalid ${key}`);
      data[key] = input[key].trim();
    }
  }
  for (const key of flags) {
    if (input[key] !== undefined && typeof input[key] !== "boolean")
      throw new AppError(400, `Invalid ${key}`);
    data[key] = input[key] === true;
  }
  data.goodsType = data.shipmentType === "documents" ? "Dox" : "NDox";
  data.csbv = data.customsRoute === "CSB-V";
  data.packages = (Array.isArray(input.packages) ? input.packages : []).map(
    (p: any) => {
      if (!p || typeof p !== "object")
        throw new AppError(400, "Invalid package");
      const out: any = {};
      for (const key of ["weight", "length", "breadth", "height"]) {
        const n = Number(p[key]);
        if (complete && (!Number.isFinite(n) || n <= 0 || n > 1000))
          throw new AppError(400, `Complete package ${key}`);
        out[key] = Number.isFinite(n) ? n : 0;
      }
      return out;
    },
  );
  if (data.packages.length > 50) throw new AppError(400, "Maximum 50 packages");
  data.documentIds = Array.isArray(input.documentIds) ? input.documentIds : [];
  if (
    data.documentIds.length > 50 ||
    data.documentIds.some(
      (v: any) => typeof v !== "string" || !/^[a-f0-9-]{36}$/i.test(v),
    )
  )
    throw new AppError(400, "Invalid document selection");
  data.products = data.products.map((p: any, i: number) => {
    const source = input.products[i];
    const origin = String(source.originCountry || "");
    const unit = String(source.unit || "");
    const box = Number(source.box || 1);
    if (
      origin.length > 2 ||
      unit.length > 15 ||
      !Number.isInteger(box) ||
      box < 1 ||
      box > 50
    )
      throw new AppError(400, "Invalid product origin, unit or box");
    return { ...p, originCountry: origin, unit, box };
  });
  if (data.packages.length) {
    data.weight = data.packages.reduce((s: number, p: any) => s + p.weight, 0);
    Object.assign(data, {
      length: data.packages[0].length,
      breadth: data.packages[0].breadth,
      height: data.packages[0].height,
    });
  }
  if (!complete) return;
  const issues = complianceIssues(data);
  if (issues.length) throw new AppError(400, issues.join(" • "));
}
export function complianceIssues(d: any) {
  const issues: string[] = [];
  const required = (key: string, label: string) => {
    if (!d[key]) issues.push(label);
  };
  if (!["documents", "goods"].includes(d.shipmentType))
    issues.push("Select document or goods shipment");
  if (!["CSB-III", "CSB-IV", "CSB-V", "Other"].includes(d.customsRoute))
    issues.push("Select customs clearance route");
  if (d.shipmentType === "documents") {
    if (d.customsRoute !== "CSB-III" && d.customsRoute !== "Other")
      issues.push("Documents need CSB-III or an approved other route");
    if (d.preferences.purpose !== "Other")
      issues.push("Use Other purpose with a document explanation");
    required("documentDescription", "Describe the documents");
    if (!d.noCommercialValue)
      issues.push("Confirm documents have no commercial value");
  } else {
    if (d.customsRoute === "CSB-III")
      issues.push("Goods cannot use the document clearance route");
    if (
      d.preferences.purpose === "Commercial" &&
      d.customsRoute !== "CSB-V" &&
      d.customsRoute !== "Other"
    )
      issues.push("Commercial sale needs CSB-V or an approved alternative");
    if (
      ["Gift", "Sample"].includes(d.preferences.purpose) &&
      !d.nonSaleDeclaration
    )
      issues.push("Confirm gift/sample is supplied without sale consideration");
    required("invoiceNumber", "Enter invoice/pro-forma number");
    required("invoiceDate", "Enter invoice date");
    required("invoiceType", "Choose invoice type");
    if (d.invoiceDate && !/^\d{4}-\d{2}-\d{2}$/.test(d.invoiceDate))
      issues.push("Enter valid invoice date");
    if (!["commercial", "proforma"].includes(d.invoiceType))
      issues.push("Select commercial or pro-forma invoice");
    if (
      d.preferences.purpose === "Commercial" &&
      d.invoiceType !== "commercial"
    )
      issues.push("A commercial sale requires a commercial invoice");
    for (const p of d.products) {
      if (d.carrier !== "shipmozo" && !/^[A-Z]{2}$/.test(p.originCountry || ""))
        issues.push("Every goods line needs manufacture/origin country");
      if (
        d.carrier !== "shipmozo" && !["PCS", "KGS", "GMS", "MTR", "LTR", "SET", "PAIR", "BOX"].includes(
          p.unit,
        )
      )
        issues.push("Select a unit for each product");
      if (p.box > d.packages.length)
        issues.push("Assign each product to an existing package");
    }
    if (
      d.preferences.purpose === "Commercial" &&
      !["B", "C"].includes(d.preferences.igst)
    )
      issues.push("Select LUT/bond or IGST-paid export treatment");
    if (d.preferences.igst === "B") {
      required("lutReference", "Enter LUT/bond reference");
      required("lutExpiry", "Enter LUT/bond validity date");
      if (d.lutExpiry && d.lutExpiry < new Date().toISOString().slice(0, 10))
        issues.push("LUT/bond has expired");
    }
  }
  if (d.preferences.purpose === "Other")
    required("otherPurpose", "Explain the export purpose");
  if (d.customsRoute === "Other")
    required("otherRoute", "Explain the requested alternative customs route");
  if (!["sender", "recipient", "thirdParty"].includes(d.dutyPayer))
    issues.push("Choose duties/taxes payer");
  if (d.recipientType && !["individual", "business"].includes(d.recipientType))
    issues.push("Invalid recipient type");
  if (d.recipientType === "business")
    required("company", "Enter recipient business legal name");
  if (d.dutyPayer === "thirdParty")
    required("importerName", "Identify third-party payer/importer");
  if (!d.packages.length) issues.push("Add at least one package");
  if (d.ecommerce) {
    required("ecommercePlatform", "Enter marketplace/platform");
    required("marketplaceOrderId", "Enter marketplace order reference");
  }
  if (d.restrictedGoods)
    required(
      "restrictedDetails",
      "Describe regulated goods and clearance requirements",
    );
  if (!d.customsDeclaration)
    issues.push("Accept the contents and valuation declaration");
  if (!d.exporterConfirmed)
    issues.push("Confirm the exporter identity matches the shipping documents");
  return [...new Set(issues)];
}
export function requiredOrderDocuments(d: any) {
  const kinds = ["authorisation"];
  if (d.shipmentType === "goods") {
    kinds.push("invoice", "packingList");
    if (d.preferences.purpose === "Gift") kinds.push("giftDeclaration");
    if (d.preferences.purpose === "Sample") kinds.push("sampleDeclaration");
    if (d.preferences.igst === "B") kinds.push("lut");
  }
  if (d.containsBattery) kinds.push("batteryDeclaration", "msds");
  if (d.containsLiquid) kinds.push("msds");
  if (d.containsFood) kinds.push("foodCertificate");
  if (d.containsMedicine) kinds.push("prescription");
  if (d.restrictedGoods) kinds.push("exportLicence");
  return [...new Set(kinds)];
}
export function validateKycSubmission(d: any, docs: { kind: string }[]) {
  const need = (keys: string[]) => {
    for (const k of keys)
      if (!d[k]) throw new AppError(400, `Complete exporter ${k}`);
  };
  const file = (kind: string) => {
    if (!docs.some((v) => v.kind === kind))
      throw new AppError(400, `Upload ${kind}`);
  };
  need([
    "organisationType",
    "companyName",
    "registeredAddress1",
    "registeredCity",
    "registeredState",
    "registeredPostcode",
    "contactName",
    "contactEmail",
    "contactPhone",
  ]);
  if (!d.termsAccepted)
    throw new AppError(400, "Accept the exporter declaration");
  file("authorisation");
  file("addressProof");
  file("identity");
  if (d.organisationType !== "Individual") {
    need(["pan", "gstStatus", "iecStatus"]);
    file("businessRegistration");
    file("pan");
    if (d.gstStatus === "registered") {
      need(["gstin"]);
      file("gstCertificate");
    } else need(["gstExemptionReason"]);
    if (d.iecStatus === "registered") {
      need(["iec"]);
      file("iec");
    } else need(["iecExemptionReason"]);
  }
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.contactEmail) ||
    !/^\+?[\d ()-]{7,24}$/.test(d.contactPhone)
  )
    throw new AppError(400, "Enter valid exporter contact email and phone");
  if (!d.documentType || !d.documentNumber)
    throw new AppError(400, "Select identity document and enter its number");
  if (d.adCode) {
    if (!d.adCodeRegistered || !d.adCodePort)
      throw new AppError(400, "Confirm AD-code registration and customs port");
    file("adCode");
  }
}
