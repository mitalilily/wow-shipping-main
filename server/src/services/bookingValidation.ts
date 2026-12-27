import type { CreateOrderInput } from "./orderCreation.js";
import { AppError } from "../utils/AppError.js";
import { normalizeDate } from "../utils/normalizeDate.js";

/** Runs inside the service, including saved/CSV/imported draft bulk booking. */
export function validateBookingInput(input: CreateOrderInput): void {
  const fail = (message: string): never => { throw new AppError(400, message); };
  for (const key of ["orderId", "buyerName", "buyerPhone", "address", "city", "state", "pincode"] as const) {
    if (typeof input[key] !== "string" || !input[key].trim()) fail(`${key} is required before booking`);
    input[key] = input[key].trim();
  }
  if (!["B2C", "B2B"].includes(input.orderType) || !["cod", "prepaid"].includes(input.paymentType)) fail("Invalid shipment or payment type");
  if (!/^\d{10}$/.test(input.buyerPhone)) fail("Valid 10-digit buyer phone required");
  if (!/^\d{6}$/.test(input.pincode)) fail("Valid 6-digit delivery pincode required");
  if (input.buyerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.buyerEmail.trim())) fail("Valid buyer email required");
  input.buyerEmail = input.buyerEmail?.trim(); input.address2 = input.address2?.trim();
  const date = normalizeDate(input.orderDate); if (!date) fail("Valid order date required"); input.orderDate = date!;
  for (const key of ["orderAmount", "codAmount"] as const) {
    if (!Number.isFinite(input[key]) || input[key] < 0) fail(`Invalid ${key}`);
  }
  if (input.orderAmount <= 0) fail("Shipment invoice amount must be greater than zero");
  if (input.paymentType === "prepaid" && input.codAmount !== 0) fail("Prepaid shipments cannot have a COD collectable amount");
  if (input.paymentType === "cod" && (input.codAmount <= 0 || input.codAmount > input.orderAmount)) fail("COD amount must be positive and cannot exceed the invoice amount");
  for (const key of ["weight", "length", "breadth", "height"] as const) {
    if (!Number.isFinite(input[key]) || input[key] <= 0) fail(`Positive package ${key} required`);
  }
  if (!Array.isArray(input.products) || input.products.length === 0) fail("At least one product is required");
  for (const p of input.products) {
    if (typeof p.name !== "string" || !p.name.trim()) fail("Every product needs a name");
    if (!Number.isInteger(p.quantity) || p.quantity <= 0) fail("Product quantity must be a positive integer");
    if (!Number.isFinite(p.unitPrice) || p.unitPrice < 0) fail("Product price must be non-negative");
    if (p.taxRate != null && (!Number.isFinite(p.taxRate) || p.taxRate < 0 || p.taxRate > 100)) fail("Invalid product tax percentage");
  }
  if (input.orderType === "B2B") {
    if (!input.companyName?.trim() || !input.packages?.length || !input.invoices?.length) fail("B2B company, boxes and invoices are required");
    for (const invoice of input.invoices ?? []) {
      if (!invoice.invoiceNumber?.trim()) fail("Enter every B2B invoice number before booking");
      if (!normalizeDate(invoice.invoiceDate)) fail("Enter every B2B invoice date before booking");
      if (!Number.isFinite(invoice.invoiceValue) || invoice.invoiceValue < 0) fail("Enter every B2B invoice value before booking");
    }
    for (const p of input.packages!) if (![p.weight, p.length, p.breadth, p.height].every(n => Number.isFinite(n) && n > 0) ||
      (p.quantity != null && (!Number.isInteger(p.quantity) || p.quantity <= 0))) fail("Invalid B2B package details");
  }
}

export function validateShiprocketAddress(input: CreateOrderInput): void {
  if (input.city.length > 30) throw new AppError(400, "Courier permits at most 30 characters in the delivery city");
  if (input.address.length + (input.address2?.length ?? 0) > 190) throw new AppError(400, "Courier permits at most 190 characters across the two delivery address lines; please shorten the address without losing delivery details");
}
