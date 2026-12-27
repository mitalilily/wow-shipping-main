import { createHash } from "node:crypto";
import { AppError } from "../utils/AppError.js";
import { shipmozoArray, type ShipmozoClient } from "./shipmozo.js";

/** Short provider reference, deterministically linked to the internal UUID. */
export function shipmozoBookingReference(orderId: string) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(orderId))
    throw new AppError(400, "Invalid internal order ID");
  const bits = createHash("sha256").update(orderId.toLowerCase()).digest("hex").slice(0, 20);
  return `W${BigInt(`0x${bits}`).toString(36).toUpperCase().padStart(16, "0")}`;
}

export async function shipmozoDestination(client: ShipmozoClient, data: any, requireState = true) {
  const countries = shipmozoArray(await client.call("countries"));
  const country = countries.find((c) =>
    [c.country_code, c.iso_code].some(
      (code) =>
        String(code).toUpperCase() === String(data.country).toUpperCase(),
    ),
  );
  if (!country)
    throw new AppError(
      400,
      "Destination country is not in the courier country list",
    );
  const states = shipmozoArray(
    await client.call("states", { country_id: country.id }),
  );
  const state = states.find(
    (s) => String(s.id) === String(data.shipmozo?.stateId) || [s.name,s.code,s.state_code].some(v=>v && String(v).toLowerCase()===String(data.state).toLowerCase()),
  );
  if (!state && requireState)
    throw new AppError(
      400,
      "Select the destination state from the courier list",
    );
  return { countryId: country.id, stateId: state?.id };
}
export function validateShipmozoInternational(data: any, complete: boolean) {
  const settings = data.shipmozo || {};
  for (const [key, value] of Object.entries(settings))
    if (
      !["string", "number"].includes(typeof value) ||
      String(value).length > 100
    )
      throw new AppError(400, `Invalid Shipmozo ${key}`);
  if (!complete) return;
  if (!/^\d{1,10}$/.test(String(settings.stateId || "")))
    throw new AppError(400, "Select the courier destination state");
  if (!["DCSB4", "SCSB4", "CSB5"].includes(settings.shipmentPurpose))
    throw new AppError(400, "Select the provider filing code");
  if (data.shipmentType === "documents" && settings.shipmentPurpose !== "DCSB4")
    throw new AppError(
      400,
      "Document shipments require the provider DCSB4 code and customs review",
    );
  if (data.shipmentType === "goods" && settings.shipmentPurpose === "DCSB4")
    throw new AppError(400, "Goods require SCSB4 or CSB5 provider filing");
  if (
    (data.customsRoute === "CSB-V" ||
      data.preferences.purpose === "Commercial") &&
    settings.shipmentPurpose !== "CSB5"
  )
    throw new AppError(
      400,
      "Commercial / CSB-V shipments require provider CSB5 filing",
    );
  if (!["DDU", "DDP"].includes(settings.incoterms))
    throw new AppError(400, "Select DDU or DDP carrier delivery terms");
  if (
    data.shipmentType === "documents" &&
    (!Number.isFinite(Number(settings.documentValue)) ||
      Number(settings.documentValue) < 0 ||
      settings.documentValue === "")
  )
    throw new AppError(
      400,
      "Enter the document declaration value, including explicit zero where permitted",
    );
  if (settings.shipmentPurpose === "CSB5") {
    if (
      !["FOB", "CIF"].includes(settings.invoiceTerms) ||
      !["NA", "BOND", "UT"].includes(settings.exportType)
    )
      throw new AppError(400, "Complete carrier invoice terms and export type");
    if (
      ["BOND", "UT"].includes(settings.exportType) &&
      (!data.lutReference ||
        !data.lutExpiry ||
        !/^\d{4}-\d{2}-\d{2}$/.test(settings.lutIssueDate || ""))
    )
      throw new AppError(
        400,
        "Complete LUT/bond number, issue date and expiry",
      );
    if (
      data.preferences.igst === "B" &&
      !["BOND", "UT"].includes(settings.exportType)
    )
      throw new AppError(
        400,
        "The selected LUT/bond tax treatment requires carrier BOND or UT export type",
      );
    if (data.preferences.igst === "C" && settings.exportType !== "NA")
      throw new AppError(
        400,
        "The selected paid-IGST treatment requires the carrier payment-of-duties export type",
      );
  }
  if (settings.ewaybill && !/^\d{12}$/.test(settings.ewaybill))
    throw new AppError(400, "GST e-waybill must contain 12 digits");
  if (data.weight > (data.packages.length > 1 ? 10000 : 70))
    throw new AppError(400, "Weight exceeds the international package limit");
}
export function shipmozoInternationalPayload(
  data: any,
  kyc: any,
  warehouse: string,
  shipper: string,
  destination: { countryId: any; stateId: any },
  reference: string,
) {
  validateShipmozoInternational(data, true);
  const settings = data.shipmozo;
  const products =
    data.shipmentType === "documents"
      ? [
          {
            name: data.documentDescription,
            quantity: 1,
            unit_price: Number(settings.documentValue),
            product_category: "Documents",
          },
        ]
      : data.products.map((p: any) => ({
          name: p.name,
          quantity: p.quantity,
          hsn: p.hsn,
          unit_price: p.price,
          tax: p.igstPaid || 0,
          product_category: "Other",
        }));
  const body: any = {
    order_id: reference.replace(/[^A-Za-z0-9]/g, "").slice(0, 20),
    order_date: data.orderDate,
    consignee_name: data.name,
    ...(data.company ? { consignee_company_name: data.company } : {}),
    consignee_phone: data.phone.replace(/\D/g, ""),
    ...(data.email ? { consignee_email: data.email } : {}),
    consignee_address_line_one: data.address1,
    ...(data.address2 ? { consignee_address_line_two: data.address2 } : {}),
    consignee_country_id: destination.countryId,
    consignee_pin_code: data.postalCode,
    consignee_city: data.city,
    consignee_state_id: destination.stateId,
    row_content: products,
    type_of_package: data.packages.length > 1 ? "MPS" : "SPS",
    shipment_purpose: settings.shipmentPurpose,
    weight_unit: "kg",
    weight: data.weight,
    length: data.length,
    width: data.breadth,
    height: data.height,
    dimensions: data.packages.map((p: any) => ({
      no_of_box: 1,
      length: p.length,
      width: p.breadth,
      height: p.height,
      weight: p.weight,
    })),
    warehouse_id: warehouse,
    shipper_id: shipper,
    currency: data.preferences.currency,
    incoterms: settings.incoterms,
    ...(kyc.gstin ? { gstin_number: kyc.gstin } : {}),
    ...(data.taxes?.ioss ? { ioss_number: data.taxes.ioss } : {}),
  };
  if (settings.shipmentPurpose === "CSB5") {
    if (!kyc.iec || !kyc.adCode || !data.invoiceNumber || !data.invoiceDate)
      throw new AppError(400, "Complete IEC, AD code and invoice number/date");
    Object.assign(body, {
      iec_number: kyc.iec,
      ad_code: kyc.adCode,
      invoice_number: data.invoiceNumber,
      invoice_date: data.invoiceDate,
      terms_of_invoice: settings.invoiceTerms,
      ecomm: data.ecommerce ? "YES" : "NO",
      meis: data.preferences.meis === "YES" ? "YES" : "NO",
      export_type: settings.exportType,
    });
    if (["BOND", "UT"].includes(settings.exportType))
      Object.assign(body, {
        lut_number: data.lutReference,
        lut_issue_date: settings.lutIssueDate,
        lut_till_date: data.lutExpiry,
      });
  }
  if (settings.ewaybill) body.gst_ewaybill_number = settings.ewaybill;
  if (data.importerTaxType === "GSTIN" && data.importerTaxId)
    body.consignee_gst_number = data.importerTaxId;
  if (data.insuranceAmount !== undefined)
    body.insurance_amount = data.insuranceAmount;
  return body;
}
export function shipmozoInternationalRatePayload(
  data: any,
  pickup: any,
  countryId: any,
) {
  return {
    pickup_pincode: pickup.pincode,
    delivery_country_id: countryId,
    delivery_pincode: data.postalCode,
    order_amount:
      data.shipmentType === "documents"
        ? Number(data.shipmozo.documentValue)
        : data.products.reduce(
            (s: number, p: any) => s + p.price * p.quantity,
            0,
          ),
    type_of_package: data.packages.length > 1 ? "MPS" : "SPS",
    shipment_purpose: data.shipmozo.shipmentPurpose,
    weight: Math.round(data.weight * 1000),
    dimensions: data.packages.map((p: any) => ({
      no_of_box: 1,
      length: p.length,
      width: p.breadth,
      height: p.height,
    })),
  };
}
