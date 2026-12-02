/** Generate order ID like "ORD-48291" */
export function generateOrderId(): string {
  let num = String(Math.floor(Math.random() * 9) + 1);
  for (let i = 1; i < 5; i++) {
    num += String(Math.floor(Math.random() * 10));
  }
  return `ORD-${num}`;
}

/** Generate 10-digit invoice number like "INV-4829173056" */
export function generateInvoiceNumber(): string {
  let num = String(Math.floor(Math.random() * 9) + 1);
  for (let i = 1; i < 10; i++) {
    num += String(Math.floor(Math.random() * 10));
  }
  return `INV-${num}`;
}

/** Format today's date as YYYY-MM-DD for input[type=date] */
export function getTodayDate(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

/**
 * Coerce a stored date into the YYYY-MM-DD that input[type=date] requires.
 *
 * Order dates reach the form from several sources and not all of them are
 * date-only: store-imported drafts saved before the date-only fix carry a full
 * ISO timestamp. A date input silently renders blank for anything else, and the
 * raw value then posts back and fails server validation.
 *
 * Mirrors the server's rule (utils/normalizeDate.ts) so the two never disagree:
 * a value carrying `Z` or a `±HH:MM` offset is an instant and is read in IST;
 * anything else is a wall-clock reading and is taken lexically. Using the
 * browser's own zone instead would date the same order differently for a seller
 * travelling abroad, and slicing an instant lexically backdates every order
 * placed between midnight and 05:30 IST.
 */
export function toDateInputValue(value: string | null | undefined): string {
  if (!value) return "";
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;

  const isInstant = /^\d{4}-\d{2}-\d{2}[T ]\d{1,2}:\d{2}(:\d{2})?(\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})$/i.test(trimmed);
  if (isInstant) {
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return "";
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(parsed);
  }

  const lexical = trimmed.match(/^(\d{4}-\d{2}-\d{2})[T ]/);
  return lexical ? lexical[1] : "";
}

/** Calculate volumetric weight in kg from dimensions in cm */
export function calcVolumetricWeight(l: number, b: number, h: number): number {
  return (l * b * h) / 5000;
}

/** Calculate chargeable weight with 0.5 kg minimum */
export function calcChargeableWeight(
  actualKg: number,
  volumetricKg: number,
): number {
  return Math.max(actualKg, volumetricKg, 0.5);
}

/** Calculate product subtotal */
export function calcSubtotal(
  products: { unitPrice: number; quantity: number }[],
): number {
  return products.reduce(
    (sum, p) => sum + (p.unitPrice || 0) * (p.quantity || 0),
    0,
  );
}

/** Format currency in INR */
export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
  }).format(amount);
}
