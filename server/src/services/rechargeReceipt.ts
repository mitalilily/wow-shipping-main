import { createHash } from "node:crypto";
import { AppError } from "../utils/AppError.js";
import { openInternational, sealInternational } from "./international.js";

export const RECHARGE_RECEIPT_LIMIT = 5 * 1024 * 1024;
const pngMagic = Buffer.from("89504e470d0a1a0a", "hex");

export function readReceiptUpload(file: Express.Multer.File | undefined) {
  const bytes = file?.buffer;
  if (!bytes?.length || bytes.length > RECHARGE_RECEIPT_LIMIT)
    throw new AppError(400, "Attach a payment receipt up to 5 MB");
  const mime = bytes.subarray(0, 8).equals(pngMagic) ? "image/png"
    : bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? "image/jpeg"
    : bytes.subarray(0, 5).toString() === "%PDF-" ? "application/pdf"
    : null;
  if (!mime || mime !== file?.mimetype)
    throw new AppError(400, "Upload a JPG, PNG or PDF payment receipt");
  return { bytes, mime, digest: createHash("sha256").update(bytes).digest("hex") };
}

export function sealRechargeReceipt(id: string, bytes: Buffer) {
  return sealInternational(bytes.toString("base64"), `wallet-recharge:receipt:${id}`);
}

export function openRechargeReceipt(id: string, envelope: string) {
  return Buffer.from(openInternational(envelope, `wallet-recharge:receipt:${id}`), "base64");
}
