import { createHash } from "node:crypto";
import { AppError } from "../utils/AppError.js";
import { reportCourierResponse, type CourierResponseObserver } from "./courierResponse.js";

export const SKYNET_COMPANY_ID = 3;
export const SKYNET_PATHS = {
  token: "https://skylink.skynetww.com/docket_api/get_token",
  booking: "https://skylink.skynetww.com/docket_api/create_docket",
  rates: "https://admin.skylink.skynetww.com/docket_api/customer_rate_cals",
  tracking:
    "https://admin.skylink.skynetww.com/api/tracking_api/get_tracking_data",
} as const;
export type SkynetCredentials = {
  email: string;
  password: string;
  customerCode: string;
};
export type SkynetRateInput = {
  product_code: string;
  destination_code: string;
  booking_date: string;
  origin_code: string;
  pcs: number;
  actual_weight: number;
};
export type SkynetRate = {
  id: string;
  code: string;
  serviceCode: string;
  name: string;
  weight: number;
  total: number;
  rate: number;
  fuel: number;
  other: number;
  igst: number;
  cgst: number;
  sgst: number;
  note: string;
  bookable: boolean;
};
const tokens = new Map<
  string,
  { token: string; customerId: string; expires: number }
>();
const pending = new Map<
  string,
  Promise<{ token: string; customerId: string; expires: number }>
>();
export const skynetCredentialFingerprint = (c: SkynetCredentials) =>
  createHash("sha256").update(JSON.stringify(c)).digest("hex");
const successful = (v: any) =>
  v === true || v === 1 || v === "1" || v === "true";
const amount = (v: any) =>
  v === "" || v === undefined || v === null ? 0 : Number(v);

export function normalizeSkynetRates(raw: any): SkynetRate[] {
  if (!successful(raw?.success)) {
    if (
      JSON.stringify(raw?.error || [])
        .toLowerCase()
        .includes("no rate found")
    )
      return [];
    throw new AppError(
      422,
      "SkyNet could not calculate rates. Check the customer code, rate login and origin code.",
    );
  }
  if (!Array.isArray(raw.data))
    throw new AppError(502, "SkyNet returned an invalid rate response");
  return raw.data.map((r: any) => {
    if (
      !r ||
      typeof r.code !== "string" ||
      !r.code ||
      !Number.isFinite(Number(r.total)) ||
      Number(r.total) <= 0
    )
      throw new AppError(502, "SkyNet returned an invalid rate");
    const numeric = [
      r.rate,
      r.fsc,
      r.other_charges,
      r.igst,
      r.cgst,
      r.sgst,
    ].map(amount);
    if (numeric.some((v) => !Number.isFinite(v) || v < 0))
      throw new AppError(502, "SkyNet returned invalid rate charges");
    const serviceCode = String(r.internal_api_service_code || "");
    return {
      id: String(r.id || r.code),
      code: r.code,
      serviceCode,
      name: String(r.vendor_name || r.code),
      weight: amount(r.weight),
      ...(r.currency||r.currency_code?{currency:r.currency||r.currency_code}:{}),
      total: Number(r.total),
      rate: numeric[0],
      fuel: numeric[1],
      other: numeric[2],
      igst: numeric[3],
      cgst: numeric[4],
      sgst: numeric[5],
      note: String(r.note || "").slice(0, 2000),
      bookable: !!serviceCode,
    };
  });
}

export class SkynetClient {
  responseObserver?: CourierResponseObserver;
  private fingerprint: string;
  constructor(
    private credentials: SkynetCredentials,
    private transport: typeof fetch = fetch,
  ) {
    if (
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(credentials.email) ||
      !credentials.password ||
      !/^[A-Za-z0-9_-]{1,60}$/.test(credentials.customerCode)
    )
      throw new AppError(
        400,
        "SkyNet email, password and assigned customer code are required",
      );
    this.fingerprint = skynetCredentialFingerprint(credentials);
  }
  private async request(url: string, init: RequestInit, booking = false) {
    let response: Response | undefined;
    let recorded = false;
    const operation = booking ? "createDocket" : url === SKYNET_PATHS.token ? "authenticate"
      : url.startsWith(SKYNET_PATHS.rates) ? "rates" : "tracking";
    const secrets = [
      this.credentials.email,
      this.credentials.password,
      Buffer.from(this.credentials.password).toString("base64"),
      new Headers(init.headers).get("authorization")?.replace(/^Bearer /i, "") || "",
    ];
    try {
      response = await this.transport(url, {
        ...init,
        redirect: "error",
        signal: AbortSignal.timeout(45000),
      });
      if (!response.ok && !this.responseObserver) throw new Error("upstream HTTP error");
      const text = await response.text();
      if (!text || text.length > 14000000)
        throw new Error("invalid response size");
      await reportCourierResponse(this.responseObserver, {
        operation,
        httpStatus: response.status,
        requestId: response.headers.get("x-request-id") || undefined,
        body: text,
      }, secrets);
      recorded = true;
      if (!response.ok) throw new Error("upstream HTTP error");
      return JSON.parse(text);
    } catch {
      if (!recorded) {
        await reportCourierResponse(this.responseObserver, {
          operation,
          httpStatus: response?.status,
          transportError: response ? "Response body was unavailable or invalid" : "No HTTP response received",
        }, secrets);
      }
      throw new AppError(
        502,
        booking
          ? "SkyNet booking outcome is uncertain. Reconcile this tracking number with SkyNet before retrying."
          : "SkyNet returned an unavailable or invalid response. Check API access and try again later.",
      );
    }
  }
  async authenticate() {
    const cached = tokens.get(this.fingerprint);
    if (cached && cached.expires > Date.now()) return cached;
    const inflight = pending.get(this.fingerprint);
    if (inflight) return inflight;
    const task = (async () => {
      const raw = await this.request(SKYNET_PATHS.token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          company_id: SKYNET_COMPANY_ID,
          email: this.credentials.email,
          password: this.credentials.password,
        }),
      });
      if (
        !successful(raw?.success) ||
        !successful(raw?.data?.success) ||
        typeof raw?.data?.token !== "string" ||
        !raw.data.token ||
        !/^\d+$/.test(String(raw.data.customer_id || ""))
      )
        throw new AppError(
          502,
          "SkyNet authentication failed. Check the email, password and API activation.",
        );
      // SkyNet does not publish token expiry. Keep a short local cache; never replay a booking.
      const auth = {
        token: raw.data.token,
        customerId: String(raw.data.customer_id),
        expires: Date.now() + 240000,
      };
      if (tokens.size >= 100) tokens.delete(tokens.keys().next().value!);
      tokens.set(this.fingerprint, auth);
      return auth;
    })();
    pending.set(this.fingerprint, task);
    try {
      return await task;
    } finally {
      pending.delete(this.fingerprint);
    }
  }
  async rates(input: SkynetRateInput) {
    const form = new FormData();
    for (const [key, value] of Object.entries({
      ...input,
      customer_code: this.credentials.customerCode,
      username: Buffer.from(this.credentials.email).toString("base64"),
      password: Buffer.from(this.credentials.password).toString("base64"),
    }))
      form.append(key, String(value));
    const url = new URL(SKYNET_PATHS.rates);
    url.searchParams.set("api_company_id", String(SKYNET_COMPANY_ID));
    return normalizeSkynetRates(
      await this.request(url.href, { method: "POST", body: form }),
    );
  }
  async createDocket(payload: Record<string, any>) {
    const auth = await this.authenticate();
    const raw = await this.request(
      SKYNET_PATHS.booking,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${auth.token}`,
        },
        body: JSON.stringify({
          ...payload,
          customer_id: Number(auth.customerId),
        }),
      },
      true,
    );
    if (!successful(raw?.success))
      throw new AppError(
        422,
        "SkyNet did not confirm the booking. Reconcile the tracking number before any retry.",
      );
    const data = Array.isArray(raw.data) ? raw.data[0] : raw.data;
    const awb =
      data?.tracking_no || data?.awb_no || data?.docket_no || raw.tracking_no;
    if (typeof awb !== "string" || !/^[A-Za-z0-9-]{1,60}$/.test(awb))
      throw new AppError(
        502,
        "SkyNet booking outcome is uncertain: no tracking number returned. Reconcile before retrying.",
      );
    if (awb !== payload.tracking_no)
      throw new AppError(
        502,
        "SkyNet returned a different tracking number. Reconcile this booking before continuing.",
      );
    return { awb, raw };
  }
  async tracking(awb: string) {
    if (!/^[A-Za-z0-9-]{1,60}$/.test(awb))
      throw new AppError(400, "Enter a valid SkyNet tracking number");
    const url = new URL(SKYNET_PATHS.tracking);
    url.search = new URLSearchParams({
      api_company_id: String(SKYNET_COMPANY_ID),
      customer_code: this.credentials.customerCode,
      tracking_no: awb,
    }).toString();
    const raw = await this.request(url.href, { method: "GET" });
    const root = Array.isArray(raw) ? raw[0] : raw?.data || raw;
    if (
      !root ||
      typeof root !== "object" ||
      raw.success === false ||
      root.errors === true
    )
      throw new AppError(
        404,
        "SkyNet has no tracking data for this account and tracking number",
      );
    return raw;
  }
}

export function skynetRateInput(data: any): SkynetRateInput {
  const origin = String(data.skynet?.originCode || "");
  if (!/^[A-Za-z0-9_-]{2,20}$/.test(origin))
    throw new AppError(
      400,
      "Enter the SkyNet origin location code supplied for your pickup hub",
    );
  if (!/^[A-Z]{2}$/.test(data.country || "") || data.country === "IN")
    throw new AppError(400, "Select an international destination");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(data.orderDate || "") ||
    Number.isNaN(Date.parse(data.orderDate))
  )
    throw new AppError(400, "Enter a booking date");
  if (
    !["documents", "goods"].includes(data.shipmentType) ||
    !Array.isArray(data.packages) ||
    !data.packages.length ||
    data.packages.length > 50 ||
    !data.packages.every(
      (p: any) =>
        p &&
        [p.weight, p.length, p.breadth, p.height].every(
          (v) => Number.isFinite(v) && v > 0 && v <= 1000,
        ),
    )
  )
    throw new AppError(
      400,
      "Complete every package weight and dimension before requesting rates",
    );
  // Rate endpoint accepts only actual_weight, not dimensions. Disclose this limit in the quote UI.
  return {
    product_code: data.shipmentType === "documents" ? "DOX" : "NONDOX",
    destination_code: data.country,
    booking_date: data.orderDate,
    origin_code: origin,
    pcs: data.packages.length,
    actual_weight: data.packages.reduce((s: number, p: any) => s + p.weight, 0),
  };
}
export const skynetQuoteFingerprint = (
  data: any,
  credentials: SkynetCredentials,
) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        skynetRateInput(data),
        data.packages,
        data.pickupAddressId,
        skynetCredentialFingerprint(credentials),
      ]),
    )
    .digest("hex");

export function skynetIdentity(kyc: any) {
  if (kyc.gstin)
    return {
      type: "GSTIN (Normal)",
      number: kyc.gstin,
      kinds: ["gstCertificate"],
    };
  if (kyc.aadhaar || kyc.documentType === "Aadhaar")
    return {
      type: "Aadhaar Number",
      number: kyc.aadhaar || kyc.documentNumber,
      kinds: ["aadhaarFront", "aadhaarBack", "identity"],
    };
  const types: Record<string, string> = {
    "PAN Card": "PAN Number",
    Passport: "Passport Number",
    "Voter ID": "Voter Id",
    "GST Certificate": "GSTIN (Normal)",
  };
  const type = types[kyc.documentType] || (kyc.pan ? "PAN Number" : "");
  const number = types[kyc.documentType] ? kyc.documentNumber : kyc.pan;
  if (!type || !number)
    throw new AppError(
      400,
      "Complete a SkyNet-supported exporter identity in KYC",
    );
  return {
    type,
    number,
    kinds: type === "PAN Number" ? ["pan", "identity"] : ["identity"],
  };
}

export function buildSkynetDocket(
  data: any,
  kyc: any,
  pickup: any,
  reference: string,
  kycDetails: any[],
  otp = "",
) {
  const s = data.skynet || {};
  const documents = data.shipmentType === "documents";
  const generateInvoice = !documents && s.freeFormInvoice !== false;
  if (!/^[A-Za-z0-9]{1,40}$/.test(s.trackingNo || ""))
    throw new AppError(
      400,
      "The courier booking reference is unavailable. Reload and try again.",
    );
  if (!data.serviceCode || !["DDU", "DDP"].includes(s.termsOfTrade))
    throw new AppError(
      400,
      "Select the SkyNet service and supported delivery terms",
    );
  if (!data.invoiceNumber || !data.invoiceDate)
    throw new AppError(
      400,
      "SkyNet requires invoice/reference number and date, including for documents",
    );
  if (
    generateInvoice &&
    (!Number.isInteger(s.invoiceTypeId) || s.invoiceTypeId <= 0)
  )
    throw new AppError(
      400,
      "Enter the free-form invoice type ID confirmed by SkyNet",
    );
  const identity = skynetIdentity(kyc);
  if (!kycDetails.length)
    throw new AppError(
      400,
      "Upload the exporter identity document matching the SkyNet KYC type",
    );
  if (!pickup.addressLine2 || !data.address2)
    throw new AppError(
      400,
      "SkyNet requires sender and recipient address line 2",
    );
  if (!kyc.contactEmail || !pickup.contactName || !pickup.phone)
    throw new AppError(
      400,
      "Complete exporter email and pickup contact details",
    );
  if (!documents && data.preferences.purpose === "Other")
    throw new AppError(
      400,
      "SkyNet goods booking supports Gift, Sample or Commercial purpose; confirm another purpose with the carrier",
    );
  if (/DHL/i.test(data.serviceCode) && !/^\d{4,10}$/.test(otp))
    throw new AppError(
      400,
      "Enter the DHL OTP obtained through SkyNet before booking this service",
    );
  const lineItems = !generateInvoice
    ? []
    : data.products.map((p: any) => {
        if (
          !Number.isFinite(p.unitWeight) ||
          p.unitWeight <= 0 ||
          !Number.isFinite(p.igstPaid) ||
          p.igstPaid < 0 ||
          !Number.isInteger(p.quantity)
        )
          throw new AppError(
            400,
            "SkyNet needs unit weight, whole-number quantity and explicit IGST amount for every invoice item",
          );
        return {
          total: Number((p.price * p.quantity).toFixed(2)),
          no_of_packages: p.quantity,
          box_no: String(p.box),
          rate: p.price,
          hscode: p.hsn,
          description: p.description,
          unit_of_measurement: p.unit === "PCS" ? "Pc" : p.unit,
          unit_weight: p.unitWeight,
          igst_amount: p.igstPaid,
        };
      });
  if (
    lineItems.reduce(
      (sum: number, p: any) => sum + p.unit_weight * p.no_of_packages,
      0,
    ) >
    data.weight + 0.001
  )
    throw new AppError(
      400,
      "Total invoice item weight exceeds the packed shipment weight",
    );
  const taxTypes = [
    "Aadhaar Number",
    "Authorization Letter",
    "Citizenship Number",
    "DRIVING LICENCE",
    "EORI",
    "GSTIN (Diplomats)",
    "GSTIN (Govt.)",
    "GSTIN (Normal)",
    "IEC Certificate",
    "National ID Number",
    "NCN",
    "NTN",
    "Others",
    "PAN Number",
    "Passport Number",
    "PNIC NUMBER",
    "TAN Number",
    "TRN NO",
    "VAT",
    "Voter Id",
  ];
  if (
    (data.importerTaxId || data.importerTaxType) &&
    (!data.importerTaxId || !taxTypes.includes(data.importerTaxType))
  )
    throw new AppError(
      400,
      "Enter the importer identifier and a SkyNet-supported identifier type (for example EORI or VAT)",
    );
  const shipmentValue = documents
    ? s.documentValue
    : data.products.reduce((n: number, p: any) => n + Number(p.price) * Number(p.quantity), 0);
  if (!Number.isFinite(shipmentValue) || shipmentValue < 0)
    throw new AppError(
      400,
      "Enter the SkyNet document declaration value, including explicit zero if permitted",
    );
  return {
    label_no: s.trackingNo,
    tracking_no: s.trackingNo,
    reference_name: reference,
    origin_code: "IN",
    product_code: documents ? "DOX" : "NONDOX",
    destination_code: data.country,
    booking_date: data.orderDate,
    booking_time: new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(new Date()),
    pcs: data.packages.length,
    shipment_value: shipmentValue,
    shipment_value_currency: data.preferences.currency,
    actual_weight: data.weight,
    shipment_invoice_no: data.invoiceNumber,
    shipment_invoice_date: data.invoiceDate,
    shipment_content: documents
      ? data.documentDescription
      : data.products.map((p: any) => p.name).join(", "),
    entry_type: 2,
    api_service_code: data.serviceCode,
    new_docket_free_form_invoice: generateInvoice ? "1" : "0",
    ...(!generateInvoice
      ? {}
      : {
          free_form_invoice_type_id: s.invoiceTypeId,
          free_form_currency: data.preferences.currency,
        }),
    terms_of_trade: s.termsOfTrade,
    free_form_note_master_code: documents
      ? ""
      : data.preferences.purpose.toUpperCase(),
    shipper_name: kyc.contactName,
    shipper_company_name: kyc.companyName,
    shipper_contact_no: pickup.phone,
    shipper_email: kyc.contactEmail,
    shipper_address_line_1: pickup.addressLine1,
    shipper_address_line_2: pickup.addressLine2,
    shipper_address_line_3: "",
    shipper_city: pickup.city,
    shipper_state: pickup.state,
    shipper_country: "IN",
    shipper_zip_code: pickup.pincode,
    shipper_gstin_type: identity.type,
    shipper_gstin_no: identity.number,
    consignee_name: data.name,
    consignee_company_name: data.company || data.name,
    consignee_contact_no: data.phone,
    consignee_email: data.email,
    consignee_address_line_1: data.address1,
    consignee_address_line_2: data.address2,
    consignee_address_line_3: "",
    consignee_city: data.city,
    consignee_state: data.state,
    consignee_country: data.country,
    consignee_zip_code: data.postalCode,
    consignee_gstin_type: data.importerTaxType || "",
    consignee_gstin_no: data.importerTaxId || "",
    docket_items: data.packages.map((p: any) => ({
      actual_weight: p.weight,
      length: p.length,
      width: p.breadth,
      height: p.height,
      number_of_boxes: 1,
    })),
    free_form_line_items: lineItems,
    kyc_details: kycDetails,
    ...(/DHL/i.test(data.serviceCode)
      ? { dhl_otp: otp, dhl_service: s.termsOfTrade }
      : {}),
  };
}

export function skynetTrackingView(raw: any) {
  const body = Array.isArray(raw) ? raw[0] : raw.data || raw;
  const scans =
    body?.docket_events ||
    body?.tracking_details ||
    body?.tracking_history ||
    body?.events ||
    body?.scans ||
    raw.tracking_details ||
    [];
  const list = Array.isArray(scans) ? scans : [];
  const status = Array.isArray(body?.docket_info)
    ? body.docket_info.find(
        (r: any) => Array.isArray(r) && r[0] === "Status",
      )?.[1]
    : undefined;
  return {
    status: String(
      status ||
        body?.current_status ||
        body?.status ||
        list[0]?.event_state ||
        "Tracking received",
    ),
    events: list.map((e: any) => ({
      title: String(
        e.event_description ||
          e.event_desc ||
          e.activity ||
          e.status ||
          e.description ||
          "Carrier update",
      ),
      description: [
        e.event_location || e.location || e.city || "",
        e.event_remark || e.remarks || "",
      ]
        .filter(Boolean)
        .join(" · "),
      occurred_at: String(
        e.event_at ||
          e.event_date_time ||
          e.event_date ||
          e.datetime ||
          e.date ||
          e.timestamp ||
          "",
      ),
    })),
    available: list.length > 0,
  };
}

export async function skynetLabel(raw: any, transport: typeof fetch = fetch) {
  const data = Array.isArray(raw?.data) ? raw.data[0] : raw?.data || raw;
  const value =
    data?.label_pdf ||
    data?.pdf ||
    data?.label_url ||
    data?.label_path ||
    raw?.label_url;
  if (typeof value !== "string" || value.length > 14000000)
    throw new AppError(
      409,
      "SkyNet did not return a downloadable label. Retrieve it from the SkyNet portal using the confirmed tracking number.",
    );
  let buffer: Buffer;
  if (value.startsWith("https://")) {
    const url = new URL(value);
    if (
      !["skylink.skynetww.com", "admin.skylink.skynetww.com"].includes(
        url.hostname,
      ) ||
      url.port ||
      url.username ||
      url.password
    )
      throw new AppError(502, "SkyNet returned an untrusted label location");
    let response: Response;
    try {
      response = await transport(url.href, {
        redirect: "error",
        signal: AbortSignal.timeout(30000),
      });
    } catch {
      throw new AppError(502, "SkyNet label download failed");
    }
    if (
      !response.ok ||
      Number(response.headers.get("content-length") || 0) > 10000000
    )
      throw new AppError(502, "SkyNet label download failed");
    buffer = Buffer.from(await response.arrayBuffer());
  } else {
    const base64 = value.replace(/^data:application\/pdf;base64,/, "");
    if (!/^[A-Za-z0-9+/=\r\n]+$/.test(base64))
      throw new AppError(502, "SkyNet returned an invalid label");
    buffer = Buffer.from(base64, "base64");
  }
  if (buffer.length > 10000000 || buffer.subarray(0, 5).toString() !== "%PDF-")
    throw new AppError(502, "SkyNet label is not a valid PDF");
  return buffer;
}
