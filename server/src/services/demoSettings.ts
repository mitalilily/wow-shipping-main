import { AppError } from "../utils/AppError.js";
export const demoSettingSections = new Set([
  "courier-priority",
  "courier-selection",
  "courier-rules",
  "courier-auto-assignment",
  "pincode-block-list",
  "courier-activity-logs",
  "user-management",
  "api-integration",
  "webhooks",
  "billing-preferences",
  "change-password",
  "shipment-features",
  "customise-order-form",
  "company-gateway-settings",
  "security-console",
  "order-intelligence",
  "exotel",
  "sandbox",
  "notifications",
]);
/** Preview settings never become credentials, invitations or provider configuration. */
export function cleanDemoSetting(
  section: unknown,
  value: unknown,
): { section: string; values: Record<string, unknown> } {
  if (
    typeof section !== "string" ||
    !demoSettingSections.has(section) ||
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  )
    throw new AppError(400, "Choose a supported sample setting");
  if (JSON.stringify(value).length > 20000)
    throw new AppError(400, "Sample settings are too large");
  const clean = (item: any): any =>
    Array.isArray(item)
      ? item.slice(0, 200).map(clean)
      : item && typeof item === "object"
        ? Object.fromEntries(
            Object.entries(item)
              .filter(
                ([key]) =>
                  !/[\s_-]?(password|api.?key|token|secret|credential)/i.test(
                    key,
                  ) && !["__proto__", "prototype", "constructor"].includes(key),
              )
              .map(([key, v]) => [key, clean(v)]),
          )
        : typeof item === "string"
          ? item.slice(0, 2000)
          : item;
  return { section, values: clean(value) };
}
