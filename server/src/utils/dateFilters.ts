import { gte, lte, type AnyColumn, type SQL } from "drizzle-orm";

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const INDIA_OFFSET = "+05:30";

/**
 * Panel date filters represent India calendar days. Parsing YYYY-MM-DD with
 * `new Date()` treats it as UTC and drops the first 5.5 hours of the selected
 * day, so date-only values need an explicit business-time-zone offset.
 */
export function parseDateFilterBoundary(
  value: unknown,
  boundary: "start" | "end",
): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;

  const normalized = value.trim();
  const isDateOnly = DATE_ONLY_PATTERN.test(normalized);
  const date = isDateOnly
    ? new Date(
        `${normalized}T${boundary === "start" ? "00:00:00.000" : "23:59:59.999"}${INDIA_OFFSET}`,
      )
    : new Date(normalized);

  if (Number.isNaN(date.getTime())) return null;
  if (isDateOnly && indiaDateString(date) !== normalized) return null;
  return date;
}

export function indiaDateString(value = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function addDateRangeFilters(
  clauses: SQL[],
  column: AnyColumn | SQL,
  dateFrom?: unknown,
  dateTo?: unknown,
) {
  const from = parseDateFilterBoundary(dateFrom, "start");
  const to = parseDateFilterBoundary(dateTo, "end");
  if (from) clauses.push(gte(column as SQL, from));
  if (to) clauses.push(lte(column as SQL, to));
}
