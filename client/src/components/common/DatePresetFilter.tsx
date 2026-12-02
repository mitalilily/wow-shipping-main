import { DatePicker, Select } from "antd";
import dayjs from "dayjs";

export type DatePresetValue = "" | "today" | "yesterday" | "7" | "30" | "90" | "custom";

export const DATE_PRESET_OPTIONS: Array<{ value: DatePresetValue; label: string }> = [
  { value: "", label: "All Dates" },
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "custom", label: "Custom Date" },
];

export function localDateString(date: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(date);
}

export function resolveDatePresetRange(preset?: string, customFrom?: string, customTo?: string) {
  const today = new Date();
  if (preset === "today") {
    const value = localDateString(today);
    return { from: value, to: value };
  }
  if (preset === "yesterday") {
    const date = new Date(today);
    date.setDate(date.getDate() - 1);
    const value = localDateString(date);
    return { from: value, to: value };
  }
  if (preset === "custom") {
    if (!customFrom || !customTo || customTo < customFrom) return null;
    return { from: customFrom, to: customTo };
  }
  const days = Number(preset);
  if (!Number.isFinite(days) || days <= 0) return null;
  const from = new Date(today);
  from.setDate(from.getDate() - (days - 1));
  return { from: localDateString(from), to: localDateString(today) };
}

export function hasActiveDateFilter(preset?: string, customFrom?: string, customTo?: string) {
  return Boolean(preset && (preset !== "custom" || resolveDatePresetRange(preset, customFrom, customTo)));
}

export default function DatePresetFilter({
  preset,
  from,
  to,
  onPresetChange,
  onFromChange,
  onToChange,
  size = "middle",
}: {
  preset?: string;
  from?: string;
  to?: string;
  onPresetChange: (value: DatePresetValue) => void;
  onFromChange: (value: string) => void;
  onToChange: (value: string) => void;
  size?: "small" | "middle" | "large";
}) {
  return (
    <div className="space-y-2">
      <Select
        value={(preset ?? "") as DatePresetValue}
        onChange={(value) => {
          onPresetChange(value);
          if (value !== "custom") {
            onFromChange("");
            onToChange("");
          }
        }}
        options={DATE_PRESET_OPTIONS}
        className="w-full"
        size={size}
      />
      {preset === "custom" && (
        <div className="grid grid-cols-2 gap-2">
          <DatePicker
            value={from ? dayjs(from) : null}
            onChange={(d) => onFromChange(d?.format("YYYY-MM-DD") ?? "")}
            disabledDate={(date) => Boolean(to && date.isAfter(dayjs(to), "day"))}
            placeholder="From"
            className="w-full"
            size={size}
          />
          <DatePicker
            value={to ? dayjs(to) : null}
            onChange={(d) => onToChange(d?.format("YYYY-MM-DD") ?? "")}
            disabledDate={(date) => Boolean(from && date.isBefore(dayjs(from), "day"))}
            placeholder="To"
            className="w-full"
            size={size}
          />
        </div>
      )}
    </div>
  );
}
