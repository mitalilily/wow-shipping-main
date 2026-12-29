import { internationalExtras, complianceIssues } from "./internationalCompliance.js";
import { AppError } from "../utils/AppError.js";
import { validateShipmozoInternational } from "./shipmozoInternational.js";
import { courierDeliveryTerms } from "./internationalBookingDefaults.js";

export const INTERNATIONAL_CARRIERS = [
  "aramex",
  "dhl",
  "fedex",
  "m5c",
  "skynet",
  "shipmozo",
] as const;
export type InternationalCarrier = (typeof INTERNATIONAL_CARRIERS)[number];
export const PROFILE_FIELDS: Record<string, string[]> = {
  preferences: [
    "purpose",
    "currency",
    "commodity3c",
    "meis",
    "igst",
    "incoterm",
    "abn",
    "swissVat",
    "rfcType",
    "rfc",
    "lut",
  ],
  taxes: ["eori", "ioss", "taxId", "voec"],
  kyc: [
    "registeredAddress1",
    "registeredAddress2",
    "registeredCity",
    "registeredState",
    "registeredPostcode",
    "contactName",
    "contactEmail",
    "contactPhone",
    "gstStatus",
    "gstin",
    "gstExemptionReason",
    "iecStatus",
    "iecExemptionReason",
    "adCodePort",
    "adCodeRegistered",
    "authorisationExpiry",
    "organisationType",
    "companyName",
    "iec",
    "adCode",
    "pan",
    "documentType",
    "documentNumber",
    "aadhaar",
    "termsAccepted",
  ],
  bank: [
    "accountNumber",
    "accountType",
    "beneficiary",
    "ifsc",
    "bankName",
    "branchName",
  ],
};

export function cleanProfile(
  section: string,
  value: unknown,
): Record<string, string | boolean> {
  if (
    !Object.prototype.hasOwnProperty.call(PROFILE_FIELDS, section) ||
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  )
    throw new AppError(400, "Invalid settings section");
  const source = value as Record<string, unknown>;
  const result: Record<string, string | boolean> = {};
  for (const field of PROFILE_FIELDS[section]) {
    const input = source[field];
    if (input === undefined) continue;
    if (
      ["commodity3c", "meis", "termsAccepted", "adCodeRegistered"].includes(
        field,
      )
    ) {
      if (typeof input !== "boolean")
        throw new AppError(400, `${field} must be a boolean`);
      result[field] = input;
    } else {
      if (typeof input !== "string" || input.length > 500)
        throw new AppError(400, `Invalid ${field}`);
      result[field] = input.trim();
    }
  }
  const enums: Record<string, string[]> = {
    purpose: ["Gift", "Sample", "Commercial", "Other"],
    currency: ["INR", "USD", "GBP", "EUR", "AUD", "CAD", "SAR", "AED", "SGD"],
    igst: ["A", "B", "C"],
    incoterm: ["FOB", "CIF", "FCA", "CPT", "CIP", "DAP", "DDP", "EXW"],
    rfcType: ["Individual", "Business"],
    organisationType: [
      "Individual",
      "Company",
      "Trust or Foundation",
      "Partnership",
      "Sole Proprietor",
    ],
    accountType: ["Savings", "Current"],
    gstStatus: ["registered", "exempt"],
    iecStatus: ["registered", "exempt"],
  };
  for (const [field, values] of Object.entries(enums))
    if (result[field] && !values.includes(String(result[field])))
      throw new AppError(400, `Invalid ${field}`);
  for (const [field, pattern] of Object.entries({
    gstin: /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/,
    pan: /^[A-Z]{5}[0-9]{4}[A-Z]$/,
    iec: /^[A-Z0-9]{10}$/,
    adCode: /^\d{14}$/,
    aadhaar: /^\d{12}$/,
    ifsc: /^[A-Z]{4}0[A-Z0-9]{6}$/,
    accountNumber: /^\d{6,34}$/,
  })) {
    if (result[field] && !pattern.test(String(result[field])))
      throw new AppError(400, `Please enter a valid ${field}`);
  }
  return result;
}

export function positiveNumber(
  value: unknown,
  name: string,
  min = 0.01,
  max = 100000,
): number {
  if (value === "" || value === null || typeof value === "boolean")
    throw new AppError(400, `Enter a valid ${name}`);
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max)
    throw new AppError(400, `Enter a valid ${name}`);
  return n;
}

export function validateInternationalOrder(value: any, complete = true) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new AppError(400, "Invalid order");
  if (!INTERNATIONAL_CARRIERS.includes(value.carrier) && !(value.carrier === "unassigned" && !complete))
    throw new AppError(400, "Select an assigned courier");
  // Drafts may be incomplete, but are bounded and never treated as booked shipments.
  if (JSON.stringify(value).length > 100000)
    throw new AppError(400, "Order is too large");
  const data: any = { carrier: value.carrier };
  for (const field of [
    "serviceCode",
    "purchaseCourierId",
    "goodsType",
    "exportType",
    "pickupAddressId",
    "country",
    "postalCode",
    "state",
    "city",
    "address1",
    "address2",
    "phone",
    "name",
    "email",
    "company",
    "orderId",
    "orderDate",
    "invoiceNumber",
    "taxId",
    "billingAddress",
  ]) {
    if (value[field] === undefined) continue;
    if (typeof value[field] !== "string" || value[field].length > 500)
      throw new AppError(400, `Invalid ${field}`);
    data[field] = value[field].trim();
  }
  for (const field of [
    "igstPaid",
    "cess",
    "weight",
    "length",
    "breadth",
    "height",
    "shippingCharges",
    "giftWrap",
    "transactionFee",
    "discount",
  ]) {
    if (value[field] === undefined || value[field] === "") continue;
    data[field] = positiveNumber(value[field], field, 0, 10000000);
  }
  data.csbv = value.csbv === true;
  data.billingSame = value.billingSame !== false;
  data.preferences = cleanProfile("preferences", value.preferences || {});
  if (
    value.products !== undefined &&
    (!Array.isArray(value.products) || value.products.length > 100)
  )
    throw new AppError(400, "Invalid products");
  data.products = (value.products || []).map((p: any) => {
    if (!p || typeof p !== "object" || Array.isArray(p))
      throw new AppError(400, "Invalid product");
    const result: any = {};
    for (const key of ["name", "sku", "hsn", "description"]) {
      if (
        p[key] !== undefined &&
        (typeof p[key] !== "string" || p[key].length > 500)
      )
        throw new AppError(400, `Invalid product ${key}`);
      result[key] = p[key] || "";
    }
    result.price =
      p.price === "" || p.price === undefined
        ? 0
        : positiveNumber(p.price, "unit price", 0, 10000000);
    result.quantity =
      p.quantity === "" || p.quantity === undefined
        ? 1
        : positiveNumber(p.quantity, "quantity", 1, 100000);
    if (
      (!p.unit || ["PCS", "SET", "PAIR", "BOX"].includes(p.unit)) &&
      !Number.isInteger(result.quantity)
    )
      throw new AppError(400, "Quantity must be a whole number");
    for (const tax of ["igstPaid", "cess"])
      if (p[tax] !== undefined && p[tax] !== "")
        result[tax] = positiveNumber(p[tax], tax, 0, 10000000);
    return result;
  });
  if (
    data.carrier === "m5c" &&
    complete &&
    !/^[A-Za-z0-9]{1,8}$/.test(data.serviceCode || "")
  )
    throw new AppError(400, "Select an M5C service");
  if (data.goodsType && !["Dox", "NDox"].includes(data.goodsType))
    throw new AppError(400, "Invalid goods type");

  {
    data.invoiceNumber ||= data.orderId || "";
    data.invoiceDate ||= data.orderDate || "";
    data.invoiceType ||= data.preferences.purpose === "Commercial" ? "commercial" : "proforma";
    data.products = data.products.map((p: any) => ({ ...p, description: p.description || p.name }));
  }
  internationalExtras(value, data, false);
  data.invoiceDate ||= data.orderDate || "";
  data.invoiceType ||= data.preferences.purpose === "Commercial" ? "commercial" : "proforma";
  if (complete && data.complianceVersion === 2) {
    const issues = complianceIssues(data);
    if (issues.length) throw new AppError(400, issues.join(" • "));
  }
  if (data.carrier === "shipmozo") {
    data.shipmozo = {};
    for (const field of ["stateId", "shipmentPurpose", "invoiceTerms", "incoterms", "exportType", "lutIssueDate", "documentValue", "ewaybill"]) {
      const v=value.shipmozo?.[field];
      if(v===undefined) continue;
      if(!["string","number"].includes(typeof v)||String(v).length>100)throw new AppError(400,`Invalid Shipmozo ${field}`);
      data.shipmozo[field]=String(v).trim();
    }
    data.shipmozo.shipmentPurpose ||= data.shipmentType === "documents" ? "DCSB4" : data.customsRoute === "CSB-V" ? "CSB5" : data.customsRoute === "CSB-IV" ? "SCSB4" : "";
    data.shipmozo.incoterms ||= courierDeliveryTerms(data);
    if (["FOB", "CIF"].includes(data.preferences.incoterm)) data.shipmozo.invoiceTerms ||= data.preferences.incoterm;
    if (data.preferences.igst === "C") data.shipmozo.exportType ||= "NA";
    validateShipmozoInternational(data, complete);
  }
  if (data.carrier === "skynet") {
    const source = value.skynet || {};
    if (typeof source !== "object" || Array.isArray(source))
      throw new AppError(400, "Invalid SkyNet shipment settings");
    data.skynet = {};
    if (source.freeFormInvoice !== undefined && typeof source.freeFormInvoice !== "boolean")
      throw new AppError(400, "Invalid courier invoice option");
    data.skynet.freeFormInvoice = source.freeFormInvoice === undefined ? source.invoiceTypeId !== undefined : source.freeFormInvoice === true;
    for (const field of [
      "originCode",
      "trackingNo",
      "termsOfTrade",
      "rateId",
    ]) {
      if (source[field] === undefined) continue;
      if (typeof source[field] !== "string" || source[field].length > 100)
        throw new AppError(400, `Invalid SkyNet ${field}`);
      data.skynet[field] = source[field].trim();
    }
    data.skynet.termsOfTrade ||= courierDeliveryTerms(data);
    for (const field of ["invoiceTypeId", "documentValue"])
      if (source[field] !== undefined && source[field] !== "")
        data.skynet[field] = positiveNumber(source[field], field, 0, 10000000);
    if (
      data.skynet.invoiceTypeId !== undefined &&
      !Number.isInteger(data.skynet.invoiceTypeId)
    )
      throw new AppError(400, "SkyNet invoice type ID must be a whole number");
    for (let i = 0; i < data.products.length; i++)
      if (
        value.products[i].unitWeight !== undefined &&
        value.products[i].unitWeight !== ""
      )
        data.products[i].unitWeight = positiveNumber(
          value.products[i].unitWeight,
          "unit weight",
          0.000001,
          1000,
        );
    if (
      complete &&
      (!data.serviceCode ||
        data.serviceCode.length > 100 ||
        !data.skynet.rateId ||
        !/^[A-Za-z0-9_-]{2,20}$/.test(data.skynet.originCode || "") ||
        !/^[A-Za-z0-9]{1,40}$/.test(data.skynet.trackingNo || "") ||
        !["DDU", "DDP"].includes(data.skynet.termsOfTrade))
    )
      throw new AppError(
        400,
        "Complete SkyNet service, allocated tracking number, origin code and delivery terms",
      );
    if (complete) {
      if (!data.address2 || !data.invoiceNumber || !data.invoiceDate) throw new AppError(400, "SkyNet requires recipient address line 2 and invoice/reference number and date");
      if (data.shipmentType === "documents") {
        if (data.skynet.documentValue === undefined) throw new AppError(400, "Enter the SkyNet document declaration value, including explicit zero if permitted");
      } else if (data.skynet.freeFormInvoice) {
        if (!data.skynet.invoiceTypeId) throw new AppError(400, "Enter the invoice type ID confirmed by SkyNet");
        if (data.products.some((p: any) => p.unitWeight === undefined || p.igstPaid === undefined || !Number.isInteger(p.quantity))) throw new AppError(400, "SkyNet needs unit weight, whole-number quantity and explicit IGST amount for each invoice line");
      }
    }
  }
  if (!complete) return data;
  for (const field of [
    "pickupAddressId",
    "country",
    "postalCode",
    "state",
    "city",
    "address1",
    "phone",
    "name",
    "email",
    "orderDate",
  ]) {
    if (
      typeof data[field] !== "string" ||
      !data[field].trim() ||
      data[field].length > 500
    )
      throw new AppError(400, `Please complete ${field}`);
  }
  if (!/^[A-Z]{2}$/.test(data.country) || data.country === "IN")
    throw new AppError(400, "Select a destination outside India");
  if (
    !/^\+?[\d ()-]{7,24}$/.test(data.phone) ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)
  )
    throw new AppError(400, "Enter valid buyer contact details");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(data.orderDate) ||
    Number.isNaN(Date.parse(data.orderDate))
  )
    throw new AppError(400, "Enter a valid order date");
  data.weight = positiveNumber(data.weight, "dead weight", 0.05, 1000);
  for (const dim of ["length", "breadth", "height"])
    data[dim] = positiveNumber(data[dim], dim, 0.51, 1000);
  if (data.shipmentType !== "documents") {
    if (
      !Array.isArray(data.products) ||
      !data.products.length ||
      data.products.length > 100
    )
      throw new AppError(400, "Add between 1 and 100 products");
    data.products = data.products.map((p: any) => {
      if (
        !p ||
        typeof p.name !== "string" ||
        !p.name.trim() ||
        (p.hsn && !(data.carrier === "shipmozo" ? /^\d{6}(?:\d{2})?(?:\d{2})?$/ : data.complianceVersion === 2 ? /^\d{8}$/ : /^\d{6,8}$/).test(String(p.hsn))) ||
        (p.description != null && typeof p.description !== "string")
      )
        throw new AppError(
          400,
          "Complete product name and HSN description; if entered, HSN must be 6–8 digits",
        );
      const quantity = positiveNumber(p.quantity, "quantity", 1, 100000);
      if (
        (!p.unit || ["PCS", "SET", "PAIR", "BOX"].includes(p.unit)) &&
        !Number.isInteger(quantity)
      )
        throw new AppError(400, "Quantity must be a whole number");
      if (
        data.carrier === "m5c" &&
        data.csbv &&
        (p.igstPaid === undefined || p.cess === undefined)
      )
        throw new AppError(
          400,
          "Enter IGST paid and cess for each CSB-V product, including explicit zero where applicable",
        );
      return {
        ...(p.unitWeight !== undefined ? { unitWeight: p.unitWeight } : {}),
        ...(p.igstPaid !== undefined ? { igstPaid: p.igstPaid } : {}),
        ...(p.cess !== undefined ? { cess: p.cess } : {}),
        name: p.name.slice(0, 500),
        sku: String(p.sku || "").slice(0, 100),
        hsn: p.hsn ? String(p.hsn) : "",
        description: String(p.description || "").slice(0, 500),
        quantity,
        price: positiveNumber(p.price, "unit price", 0.01, 10000000),
      };
    });
  } else data.products = [];
  internationalExtras(
    { ...value, products: value.products || [] },
    data,
    false,
  );
  data.preferences = cleanProfile("preferences", data.preferences || {});
  if (!data.preferences.purpose || !data.preferences.currency)
    throw new AppError(400, "Select shipment purpose and currency");
  for (const field of [
    "shippingCharges",
    "giftWrap",
    "transactionFee",
    "discount",
  ])
    data[field] = positiveNumber(data[field] || 0, field, 0, 10000000);
  if (
    data.billingSame === false &&
    (typeof data.billingAddress !== "string" ||
      !data.billingAddress.trim() ||
      data.billingAddress.length > 2000)
  )
    throw new AppError(400, "Enter the billing address");
  data.paymentType = "prepaid";
  return data;
}

export function internationalWeight(
  carrier: string,
  weight: number,
  length: number,
  breadth: number,
  height: number,
) {
  const volumetric =
    (length * breadth * height) / (carrier === "aramex" ? 6000 : 5000);
  return { volumetric, chargeable: Math.max(weight, volumetric) };
}

export function validateInternationalFile(buffer: Buffer, mime: string) {
  if (!buffer.length || buffer.length > 3 * 1024 * 1024)
    throw new AppError(400, "Documents must be at most 3 MB");
  const valid =
    mime === "application/pdf"
      ? buffer.subarray(0, 5).toString() === "%PDF-"
      : mime === "image/png"
        ? buffer
            .subarray(0, 8)
            .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : mime === "image/jpeg"
          ? buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255
          : false;
  if (!valid)
    throw new AppError(400, "Upload a valid JPG, PNG or PDF document");
}
