export const EMPTY_ORDER_FILTERS = { search: "", status: "", payment: "", courier: "", datePreset: "", dateFrom: "", dateTo: "" };
export type OrderFilters = typeof EMPTY_ORDER_FILTERS;
const filterKeys = { search: "search", status: "status", payment: "payment", courier: "courier", datePreset: "date", dateFrom: "from", dateTo: "to" } as const;

export function readOrdersView(query: string) {
  const params = new URLSearchParams(query);
  const filters = Object.fromEntries(Object.entries(filterKeys).map(([key, param]) => [key, params.get(param) ?? ""])) as OrderFilters;
  const page = Number(params.get("page"));
  const size = Number(params.get("limit"));
  const sortField = params.get("sortField") ?? "";
  const sortOrder = params.get("sortOrder");
  return { filters, page: Number.isSafeInteger(page) && page > 0 ? page : 1,
    pageSize: [10, 20, 50, 100].includes(size) ? size : 20,
    sortField: ["createdAt", "orderAmount", "rate.totalCharge", "status"].includes(sortField) ? sortField : undefined,
    sortOrder: sortOrder === "asc" || sortOrder === "desc" ? sortOrder as "asc" | "desc" : undefined };
}

export function writeOrderFilters(params: URLSearchParams, filters: OrderFilters) {
  for (const [key, param] of Object.entries(filterKeys)) {
    const value = filters[key as keyof OrderFilters];
    if (value) params.set(param, value); else params.delete(param);
  }
  params.delete("page");
  return params;
}

/** Only our four order-list routes are valid return destinations. */
export function ordersReturnTo(value: string | null | undefined, fallback = "/orders") {
  return value && /^\/orders(?:\/(?:draft|b2b|b2c))?(?:\?[^#]*)?$/.test(value) ? value : fallback;
}

export function withOrdersReturnTo(target: string, returnTo: string) {
  const url = new URL(target, "https://orders.invalid");
  url.searchParams.set("returnTo", ordersReturnTo(returnTo));
  return url.pathname + url.search;
}
