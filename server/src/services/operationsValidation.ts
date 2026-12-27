import { AppError } from "../utils/AppError.js";

export function object(value: unknown): Record<string, any> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new AppError(400, "Invalid form data");
  return value as Record<string, any>;
}
export function text(
  value: unknown,
  label: string,
  required = true,
  max = 250,
): string {
  if (value == null && !required) return "";
  if (
    typeof value !== "string" ||
    value.trim().length > max ||
    (required && !value.trim())
  )
    throw new AppError(
      400,
      `${label} is required and must be at most ${max} characters`,
    );
  return value.trim();
}
export function uuid(value: unknown): string {
  const id = text(value, "Record ID", true, 36);
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      id,
    )
  )
    throw new AppError(400, "Invalid record ID");
  return id;
}
function phone(value: unknown, required = true): string {
  const result = text(value, "Mobile", required, 10);
  if ((result || required) && !/^\d{10}$/.test(result))
    throw new AppError(400, "Mobile must contain exactly 10 digits");
  return result;
}
function email(value: unknown, required = false): string {
  const result = text(value, "Email", required, 254);
  if (result && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result))
    throw new AppError(400, "Enter a valid email");
  return result;
}
export function active(value: unknown): boolean {
  if (value === undefined) return true;
  if (typeof value !== "boolean")
    throw new AppError(400, "Active must be true or false");
  return value;
}
export function address(value: unknown) {
  const data = object(value);
  const pincode = text(data.pincode, "Pincode", true, 6);
  if (!/^\d{6}$/.test(pincode))
    throw new AppError(400, "Pincode must contain exactly 6 digits");
  return {
    addressLine1: text(data.addressLine1, "Address", true, 500),
    addressLine2: text(data.addressLine2, "Address line 2", false, 500),
    city: text(data.city, "City", true, 100),
    state: text(data.state, "State", true, 100),
    country: text(data.country ?? "India", "Country", true, 100),
    pincode,
  };
}
export function recipientInput(value: unknown) {
  const data = object(value);
  if (
    !Array.isArray(data.addresses) ||
    !data.addresses.length ||
    data.addresses.length > 10
  )
    throw new AppError(400, "Add between 1 and 10 addresses");
  const gstNumber = text(data.gstNumber, "GST number", false, 15).toUpperCase();
  if (gstNumber && !/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(gstNumber))
    throw new AppError(400, "Enter a valid GST number");
  return {
    firstName: text(data.firstName, "First name", true, 100),
    lastName: text(data.lastName, "Last name", false, 100),
    phone: phone(data.phone),
    alternatePhone: phone(data.alternatePhone, false),
    email: email(data.email),
    gstNumber,
    addresses: data.addresses.map(address),
    isActive: active(data.isActive),
  };
}
export function warehouseInput(value: unknown) {
  const data = object(value);
  const a = address(data);
  if (!/\d/.test(a.addressLine1))
    throw new AppError(
      400,
      "Include a house, building or road number in the address",
    );
  return {
    ...a,
    nickname: text(data.nickname, "Warehouse name"),
    companyName: text(data.companyName, 'Company name', false),
    contactName: text(data.contactName, "Contact name"),
    phone: phone(data.phone),
    email: email(data.email, true),
    role: "warehouse_manager",
    isSameAsRto: true,
    isActive: active(data.isActive),
  };
}
export function rechargeInput(value: unknown) {
  const data = object(value);
  const amount = Number(data.amount);
  if (
    !Number.isFinite(amount) ||
    amount < 1 ||
    amount > 500000 ||
    Math.abs(amount * 100 - Math.round(amount * 100)) > 0.00001
  )
    throw new AppError(
      400,
      "Amount must be between ₹1 and ₹5,00,000 with at most two decimals",
    );
  const reference = text(data.reference, "Payment reference", true, 100).toUpperCase();
  const referenceKey = reference.replace(/[^A-Z0-9]/g, "");
  if (referenceKey.length < 6 || !/^[A-Z0-9 ./_-]+$/.test(reference))
    throw new AppError(400, "Enter the UTR or transaction reference from your payment receipt");
  if (data.paymentMethod !== "bank" && data.paymentMethod !== "upi")
    throw new AppError(400, "Choose UPI QR or bank transfer");
  return {
    amount: amount.toFixed(2),
    reference,
    referenceKey,
    paymentMethod: data.paymentMethod,
    notes: text(data.notes, "Notes", false, 1000),
  };
}
export function enquiryInput(value: unknown) {
  const data = object(value);
  const contactPhone = text(data.phone, "Phone", false, 30);
  const digits = contactPhone.replace(/\D/g, "");
  if (contactPhone && (!/^[+0-9 ()-]+$/.test(contactPhone) || digits.length < 7 || digits.length > 15))
    throw new AppError(400, "Enter a valid contact phone number");
  const contactEmail = email(data.email);
  if (!contactPhone && !contactEmail)
    throw new AppError(400, "Enter an email or phone number");
  return {
    name: text(data.name, "Name", true, 150),
    email: contactEmail,
    phone: contactPhone,
    company: text(data.company, "Company", false),
    monthlyVolume: text(data.monthlyVolume, "Monthly volume", false, 100),
    businessModel: text(data.businessModel, "Business model", false, 100),
    subject: text(data.subject, "Subject"),
    message: text(data.message, "Message", true, 5000),
  };
}
export function pickupInput(value: unknown) {
  const data = object(value);
  const pickupDate = text(data.pickupDate, "Pickup date", true, 10);
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
  }).format(new Date());
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(pickupDate) ||
    !Number.isFinite(Date.parse(pickupDate)) ||
    new Date(`${pickupDate}T00:00:00Z`).toISOString().slice(0, 10) !==
      pickupDate ||
    pickupDate < today
  )
    throw new AppError(400, "Choose today or a future pickup date");
  const pickupTime = text(data.pickupTime, "Pickup time", true, 8);
  if (!/^([01]\d|2[0-3]):[0-5]\d(:00)?$/.test(pickupTime))
    throw new AppError(400, "Choose a valid pickup time");
  const packageCount = Number(data.packageCount);
  if (
    !Number.isInteger(packageCount) ||
    packageCount < 1 ||
    packageCount > 5000
  )
    throw new AppError(400, "Expected packages must be between 1 and 5000");
  if (
    !Array.isArray(data.orderIds) ||
    data.orderIds.length < 1 ||
    data.orderIds.length > 100
  )
    throw new AppError(400, "Select between 1 and 100 booked orders");
  const orderIds = [...new Set<string>(data.orderIds.map(uuid))];
  if (packageCount < orderIds.length)
    throw new AppError(
      400,
      "Expected packages cannot be less than the selected order count",
    );
  return {
    warehouseId: uuid(data.warehouseId),
    courierId: uuid(data.courierId),
    pickupDate,
    pickupTime,
    packageCount,
    orderIds,
  };
}
