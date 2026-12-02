export type ImportedDiscrepancy = {
  input: Record<string, unknown>;
  reportedExcessCharge?: number;
};

function normaliseKey(key: string) {
  return key.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
}

function asText(value: unknown) {
  return String(value ?? "").trim();
}

function asNumber(value: unknown): number | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  const number = Number(String(value).replace(/[^0-9.-]/g, ""));
  return Number.isFinite(number) ? number : undefined;
}

function money(value: number) {
  return Math.round(value * 100) / 100;
}

function lookup(row: Record<string, unknown>, ...keys: string[]) {
  const values = new Map(Object.entries(row).map(([key, value]) => [normaliseKey(key), value]));
  for (const key of keys) {
    const value = values.get(normaliseKey(key));
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

function parseDimensions(value: unknown) {
  const text = asText(value);
  if (!text || /^n\/?a$/i.test(text)) return undefined;
  const parts = text.split(/[x×*]/i).map((part) => asNumber(part));
  if (parts.length !== 3 || parts.some((part) => part === undefined || part < 0)) return undefined;
  return { length: parts[0]!, breadth: parts[1]!, height: parts[2]! };
}

function productNames(row: Record<string, unknown>) {
  const values = new Map(Object.entries(row).map(([key, value]) => [normaliseKey(key), value]));
  return [...values.entries()]
    .filter(([key]) => /^product[0-9]*name$/.test(key))
    .map(([, value]) => asText(value))
    .filter(Boolean)
    .join("; ");
}

/**
 * Convert the courier-exported headings used by operational spreadsheets into
 * the platform's canonical discrepancy input. The courier's reported excess
 * is retained as reference evidence. Seller adjustments are calculated by the
 * backend from booking-time terms, independently of these reported amounts.
 */
export function parseWeightDiscrepancyImportRow(row: Record<string, unknown>): ImportedDiscrepancy {
  const initialAmount = asNumber(lookup(row, "initial amount charged", "initial amount", "original amount charged"));
  const finalAmount = asNumber(lookup(row, "final amount charged", "final amount"));
  const reportedExcess = asNumber(lookup(row, "excess amount", "excess aemount", "excess charge", "excess charges"));

  const calculatedExcess = initialAmount !== undefined && finalAmount !== undefined
    ? money(finalAmount - initialAmount)
    : undefined;
  // These are courier reference amounts, never seller wallet instructions.
  const reportedChargeMismatch = reportedExcess !== undefined && calculatedExcess !== undefined && money(reportedExcess) !== calculatedExcess;

  const courierImageUrls = [1, 2, 3, 4, 5]
    .map((index) => asText(lookup(row, `courier image ${index}`)))
    .filter(Boolean);
  const enteredDimensions = asText(lookup(row, "entered dimension lxbxh", "entered dimensions"));
  const chargedDimensions = asText(lookup(row, "charged dimension lxbxh", "charged dimensions"));
  const externalReference = asText(lookup(row, "transaction id", "transaction reference"));
  const reportedStatus = asText(lookup(row, "weight dispute status", "status"));
  const productName = asText(lookup(row, "product name")) || productNames(row);

  return {
    input: {
      userId: lookup(row, "user id", "seller id", "seller", "company name"),
      awb: lookup(row, "awb", "awb number", "waybill"),
      orderNumber: lookup(row, "order number", "order id"),
      productName,
      quantity: lookup(row, "quantity", "total product", "total products"),
      appliedWeight: lookup(row, "applied weight", "entered weight in kg", "entered weight"),
      courierDeadWeight: lookup(row, "courier dead weight", "dead weight"),
      courierVolumetricWeight: lookup(row, "courier volumetric weight", "volumetric weight"),
      courierChargedWeight: lookup(row, "courier charged weight", "charge weight in kg", "charged weight"),
      dimensions: parseDimensions(chargedDimensions),
      courierPartner: lookup(row, "courier name", "courier partner"),
      metadata: {
        importSource: "courier_weight_dispute_csv",
        externalReference: externalReference || undefined,
        courierReportedStatus: reportedStatus || undefined,
        initialAmountCharged: initialAmount,
        finalAmountCharged: finalAmount,
        reportedExcessAmount: reportedExcess,
        enteredDimensions: enteredDimensions || undefined,
        chargedDimensions: chargedDimensions || undefined,
        courierImageUrls,
        reportedChargeMismatch,
      },
    },
    reportedExcessCharge: reportedExcess === undefined ? calculatedExcess : money(reportedExcess),
  };
}

export function isEmptyWeightDiscrepancyImportRow(row: Record<string, unknown>) {
  // Courier exports commonly append a grand-total row. It has a charge but no
  // shipment identity, so treating it as a discrepancy would duplicate the
  // entire file's total as a seller debit.
  return !asText(lookup(row, "awb", "awb number", "waybill", "order number", "order id"));
}
