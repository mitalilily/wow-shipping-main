import { AppError } from "../utils/AppError.js";
const defaults = ["Delhivery", "DTDC", "Blue Dart"];
function matches(name: string, value: any, order: any): boolean {
  const text = String(value).toLowerCase(),
    values = text.split(",").map((s) => s.trim());
  const fields: Record<string, string> = {
    "Payment Mode": "paymentMode",
    "Shipping fee payment mode": "paymentMode",
    "Order Value": "amount",
    "Product SKU": "sku",
    "Order Quantity": "quantity",
    "Product Category": "productCategory",
    "Order Tags": "tags",
    "Order Channel": "channel",
    Weight: "weight",
    "Dangerous Goods": "dangerousGoods",
    "Order Journey Type": "journeyType",
    "Pickup Location": "pickupId",
    Pincodes: "pincode",
    City: "city",
    State: "state",
    Zone: "zone",
    "Shipping Distance": "shippingDistance",
    "AWB Assigned Time": "createdAt",
  };
  if (name === "Block Next Rules") return true;
  let actual = String(
    order[fields[name]] ??
      (name === "Order Channel"
        ? "Custom"
        : name === "Order Journey Type"
          ? "Forward"
          : name === "Dangerous Goods"
            ? "No"
            : ""),
  ).toLowerCase();
  if (name === "Payment Mode" && text === "cash on delivery")
    return actual === "cod";
  const numeric = text.match(/^(>=|<=|>|<|=)?\s*(\d+(?:\.\d+)?)$/);
  if (
    numeric &&
    ["Order Value", "Order Quantity", "Weight", "Shipping Distance"].includes(
      name,
    )
  ) {
    const a = Number(actual),
      b = Number(numeric[2]);
    return numeric[1] === ">="
      ? a >= b
      : numeric[1] === "<="
        ? a <= b
        : numeric[1] === ">"
          ? a > b
          : numeric[1] === "<"
            ? a < b
            : a === b;
  }
  return values.includes(actual);
}
export function chooseDemoCourier(
  settings: Record<string, any> | undefined,
  order: any,
): string {
  const s = settings || {},
    blocks = s["pincode-block-list"];
  if (blocks?.enabled && blocks.pincodes?.includes(order.pincode))
    throw new AppError(
      409,
      "This delivery pincode is blocked in your sample settings",
    );
  const disabled = s["courier-selection"]?.couriers || {};
  let available = defaults.filter((c) => disabled[c] !== false);
  const preference = s["courier-priority"] || {},
    ranking =
      preference.mode === "Cheapest"
        ? ["DTDC", "Delhivery", "Blue Dart"]
        : preference.mode === "Fastest" || preference.mode === "Best Rated"
          ? ["Blue Dart", "Delhivery", "DTDC"]
          : preference.ranking || defaults;
  const now = Date.now();
  for (const rule of s["courier-rules"]?.rules || []) {
    if (!rule.active || rule.shippingType !== "Domestic") continue;
    if (
      rule.schedule &&
      (now < Date.parse(rule.starts) || now > Date.parse(rule.ends))
    )
      continue;
    if (
      !Object.entries(rule.parameters || {}).every(([k, v]) =>
        matches(k, v, order),
      )
    )
      continue;
    available = available.filter((c) => !rule.restricted?.includes(c));
    const preferred =
      rule.mode === "Custom"
        ? rule.ranking
        : rule.mode === "Cheapest"
          ? ["DTDC", "Delhivery", "Blue Dart"]
          : ["Blue Dart", "Delhivery", "DTDC"];
    const chosen = preferred?.find((c: string) => available.includes(c));
    if (chosen) return chosen;
    if (rule.parameters?.["Block Next Rules"]) break;
  }
  if (
    available.includes(order.courier) &&
    !s["courier-priority"] &&
    !s["courier-rules"]?.rules?.length
  )
    return order.courier;
  const selected =
    ranking.find((c: string) => available.includes(c)) || available[0];
  if (!selected)
    throw new AppError(409, "Enable a sample courier before booking");
  return selected;
}
