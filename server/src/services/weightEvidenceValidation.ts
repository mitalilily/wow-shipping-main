import { AppError } from "../utils/AppError.js";

export const evidenceCategories = ["product_front", "product_back", "package_length", "package_width", "package_height", "scale", "package_label"] as const;

export function validateEvidenceDetails(input: Record<string, unknown>) {
  const dimensions = input.dimensions as Record<string, unknown> | undefined;
  const positive = (value: unknown, label: string, max: number) => {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0 || n > max) throw new AppError(400, `${label} must be greater than zero and at most ${max}`);
    return n;
  };
  const length = positive(dimensions?.length, "Length (cm)", 1000);
  const width = positive(dimensions?.width, "Width (cm)", 1000);
  const height = positive(dimensions?.height, "Height (cm)", 1000);
  const actualWeight = positive(input.actualWeight, "Actual weight (kg)", 10000);
  const productCategory = String(input.productCategory ?? "").trim();
  const productUrl = String(input.productUrl ?? "").trim();
  if (productCategory.length > 200 || productUrl.length > 2048) throw new AppError(400, "Product category or URL is too long");
  if (productUrl) {
    try {
      if (!["http:", "https:"].includes(new URL(productUrl).protocol)) throw new Error();
    } catch { throw new AppError(400, "Enter a valid http or https product URL"); }
  }
  // Evidence records a measurement, not a new booking quotation or bill.
  // Keep the existing weight-freeze measurement convention explicit and immutable.
  const volumetricDivisor = 5000;
  const volumetricWeight = length * width * height / volumetricDivisor;
  return { productCategory, productUrl, dimensions: { length, width, height }, actualWeight, volumetricDivisor,
    volumetricWeight: Number(volumetricWeight.toFixed(3)), chargeableWeight: Number(Math.max(actualWeight, volumetricWeight).toFixed(3)) };
}

export function validateEvidenceImage(file: { buffer: Buffer; mimetype: string }) {
  const b = file.buffer;
  const jpeg = b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  const png = b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const webp = b.length >= 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP";
  if (!(jpeg && file.mimetype === "image/jpeg" || png && file.mimetype === "image/png" || webp && file.mimetype === "image/webp")) {
    throw new AppError(400, "Evidence must be a JPEG, PNG or WebP image");
  }
}
