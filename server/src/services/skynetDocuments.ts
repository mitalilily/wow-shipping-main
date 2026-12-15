import { createHmac, timingSafeEqual } from "node:crypto";
import { AppError } from "../utils/AppError.js";
function signature(
  document: string,
  user: string,
  order: string,
  expires: string,
) {
  const key = process.env.STORE_CREDENTIALS_KEY;
  if (!key) throw new AppError(503, "Document signing is not configured");
  return createHmac("sha256", key)
    .update(`skynet-document-v1:${document}:${user}:${order}:${expires}`)
    .digest("hex");
}
export function skynetDocumentUrl(
  document: string,
  user: string,
  order: string,
) {
  const base = new URL(
    process.env.API_PUBLIC_URL || "https://wowshipping-api.onrender.com",
  );
  if (base.protocol !== "https:")
    throw new AppError(
      503,
      "SkyNet KYC sharing requires an HTTPS API_PUBLIC_URL",
    );
  const expires = String(Date.now() + 15 * 60 * 1000);
  const url = new URL(`/api/international/skynet/document/${document}`, base);
  url.search = new URLSearchParams({
    user,
    order,
    expires,
    signature: signature(document, user, order, expires),
  }).toString();
  return url.href;
}
export function verifySkynetDocument(
  document: string,
  query: Record<string, any>,
  now = Date.now(),
) {
  const { user, order, expires, signature: supplied } = query;
  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (
    ![document, user, order].every(
      (v) => typeof v === "string" && uuid.test(v),
    ) ||
    typeof expires !== "string" ||
    !/^\d{13}$/.test(expires) ||
    Number(expires) < now ||
    Number(expires) > now + 15 * 60 * 1000 ||
    typeof supplied !== "string" ||
    !/^[0-9a-f]{64}$/.test(supplied)
  )
    throw new AppError(403, "SkyNet document link is invalid or expired");
  if (
    !timingSafeEqual(
      Buffer.from(supplied, "hex"),
      Buffer.from(signature(document, user, order, expires), "hex"),
    )
  )
    throw new AppError(403, "SkyNet document link is invalid or expired");
  return { user, order };
}
