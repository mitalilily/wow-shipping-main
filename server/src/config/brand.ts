/** Server identity and connection URLs belong to this installation only. */
function env(key: string, fallback = ""): string {
  return process.env[key]?.trim() || fallback;
}

const apiUrl = env("API_PUBLIC_URL").replace(/\/+$/, "");

export const brand = {
  name: env("BRAND_NAME", "WOW Shipping"),
  legalName: env("BRAND_LEGAL_NAME", "WOW Shipping"),
  appUrl: env("CLIENT_URL").replace(/\/+$/, ""),
  apiUrl,
  adminUrl: env("ADMIN_URL").replace(/\/+$/, ""),
  supportEmail: env("SUPPORT_EMAIL"),
  fromEmail: env("EMAIL_FROM"),
  fromName: env("EMAIL_FROM_NAME", "WOW Shipping"),
  logoUrl: env("BRAND_LOGO_URL", apiUrl ? `${apiUrl}/assets/logo.png` : ""),
  apiServiceName: env("API_SERVICE_NAME", "wowshipping-api"),
} as const;

export function getAllowedOrigins(): string[] {
  const origins = env("CORS_ORIGINS");
  const configured = origins
    ? origins.split(",").map((origin) => origin.trim()).filter(Boolean)
    : [brand.appUrl, brand.adminUrl].filter(Boolean);
  return [...new Set(configured.map((origin) => new URL(origin).origin))];
}
