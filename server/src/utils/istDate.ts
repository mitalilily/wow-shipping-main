const IST = "Asia/Kolkata";

const parts = (value: Date) =>
  new Intl.DateTimeFormat("en-IN", {
    timeZone: IST,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    // hour12:false resolves to h24 on some Node/ICU versions, producing
    // 24:xx during the midnight hour. Spreadsheet readers can roll that to
    // the following day. h23 explicitly keeps the hour between 00 and 23.
    hourCycle: "h23",
  }).formatToParts(value).reduce<Record<string, string>>((result, part) => {
    result[part.type] = part.value;
    return result;
  }, {});

export function formatIstDateTime(value: Date | string | number | null | undefined): string {
  if (value == null) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const p = parts(date);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

export function formatIstDate(value: Date | string | number | null | undefined): string {
  const dateTime = formatIstDateTime(value);
  return dateTime ? dateTime.slice(0, 10) : "";
}

export function istFileDate(value = new Date()): string {
  return formatIstDate(value);
}
