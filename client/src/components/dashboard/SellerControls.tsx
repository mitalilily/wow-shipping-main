import { useState, type ReactNode } from "react";
import { Select, DatePicker, Drawer, Popover } from "antd";
import dayjs from "dayjs";
import { CalendarDays, Filter, ChevronDown } from "lucide-react";

export function SellerCheckFilter({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: string[];
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const [open, setOpen] = useState(false),
    [pending, setPending] = useState(value);
  return (
    <Popover
      trigger="click"
      placement="bottomLeft"
      open={open}
      onOpenChange={(next) => {
        if (next) setPending(value);
        setOpen(next);
      }}
      content={
        <div
          className="seller-check-filter"
          role="listbox"
          aria-label={label}
          aria-multiselectable="true"
        >
          <div>
            {options.map((option) => (
              <button
                type="button"
                role="option"
                aria-selected={pending.includes(option)}
                key={option}
                onClick={() =>
                  setPending(
                    pending.includes(option)
                      ? pending.filter((v) => v !== option)
                      : [...pending, option],
                  )
                }
              >
                <input
                  type="checkbox"
                  readOnly
                  checked={pending.includes(option)}
                  tabIndex={-1}
                />
                {option}
              </button>
            ))}
          </div>
          <footer>
            <button
              type="button"
              onClick={() => {
                setPending([]);
                onChange([]);
                setOpen(false);
              }}
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => {
                onChange(pending);
                setOpen(false);
              }}
            >
              Apply
            </button>
          </footer>
        </div>
      }
    >
      <button
        type="button"
        className="seller-button seller-check-trigger"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
      >
        {value.length
          ? `${value[0]}${value.length > 1 ? ` +${value.length - 1}` : ""}`
          : label}
        <ChevronDown size={12} />
      </button>
    </Popover>
  );
}

export function SellerSelect({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  options: (string | { label: string; value: string })[];
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <Select
      aria-label={label}
      className="seller-select"
      value={value}
      disabled={disabled}
      onChange={onChange}
      options={options.map((o) =>
        typeof o === "string" ? { label: o, value: o } : o,
      )}
      popupMatchSelectWidth={false}
    />
  );
}
export function SellerTabs({
  tabs,
  value,
  onChange,
}: {
  tabs: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="seller-tabs" role="tablist">
      {tabs.map((t) => (
        <button
          type="button"
          role="tab"
          aria-selected={t === value}
          key={t}
          onClick={() => onChange(t)}
        >
          {t}
        </button>
      ))}
    </div>
  );
}
export function SellerDate({
  value,
  onChange,
  onRange,
}: {
  value: string;
  onChange: (v: string) => void;
  onRange?: (r: [string, string]) => void;
}) {
  return (
    <div className="seller-date">
      <CalendarDays size={16} />
      <SellerSelect
        label="Date range"
        value={value}
        onChange={onChange}
        options={[
          "Last 7 Days",
          "Current Month",
          "Last Month",
          "Last 30 Days",
          "Last 60 Days",
          "Last 90 Days",
          "Custom",
        ]}
      />
      {value === "Custom" && (
        <DatePicker.RangePicker
          aria-label="Custom date range"
          onChange={(r) => {
            if (r?.[0] && r[1])
              onRange?.([r[0].format("YYYY-MM-DD"), r[1].format("YYYY-MM-DD")]);
          }}
        />
      )}
    </div>
  );
}
export function dateBounds(
  preset: string,
  custom?: [string, string],
): [string, string] {
  const today = dayjs();
  if (preset === "Custom" && custom) return custom;
  if (preset === "Current Month")
    return [
      today.startOf("month").format("YYYY-MM-DD"),
      today.format("YYYY-MM-DD"),
    ];
  if (preset === "Last Month")
    return [
      today.subtract(1, "month").startOf("month").format("YYYY-MM-DD"),
      today.subtract(1, "month").endOf("month").format("YYYY-MM-DD"),
    ];
  return [
    today
      .subtract(Number(preset.match(/\d+/)?.[0] || 30) - 1, "day")
      .format("YYYY-MM-DD"),
    today.format("YYYY-MM-DD"),
  ];
}
export function SellerFilters({
  children,
  onApply,
  onReset,
  count = 0,
  onOpen,
}: {
  children: ReactNode;
  onApply?: () => void;
  onReset: () => void;
  count?: number;
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="seller-button"
        onClick={() => {
          onOpen?.();
          setOpen(true);
        }}
      >
        <Filter size={16} />
        More Filters{count > 0 && ` (${count})`}
      </button>
      <Drawer
        title="Filters"
        open={open}
        onClose={() => setOpen(false)}
        width={400}
        footer={
          <div className="seller-filter-footer">
            <button className="seller-button" onClick={onReset}>
              Reset All
            </button>
            <button
              className="seller-button primary"
              onClick={() => {
                onApply?.();
                setOpen(false);
              }}
            >
              Apply Filter
            </button>
          </div>
        }
      >
        <div className="seller-filter-fields">{children}</div>
      </Drawer>
    </>
  );
}
export function MetricStrip({ items }: { items: [string, ReactNode][] }) {
  return (
    <div className="seller-metric-strip">
      {items.map(([k, v]) => (
        <div key={k}>
          <span>{k}</span>
          <strong>{v}</strong>
        </div>
      ))}
    </div>
  );
}
