import type { ReactNode } from "react";
import { Switch } from "antd";
export function SettingToggle({
  label,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="seller-setting-toggle">
      <p>
        {label} <span>{checked ? "ENABLED" : "DISABLED"}</span>
      </p>
      <Switch
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
      />
    </div>
  );
}
export function SettingField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="wow-field">
      <span>{label}</span>
      {children}
    </label>
  );
}
export function SettingsTable({
  columns,
  rows,
  empty = "No results found",
}: {
  columns: { title: string; render: (r: any) => ReactNode }[];
  rows: any[];
  empty?: string;
}) {
  return (
    <div className="seller-settings-table">
      <table>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.title}>{c.title}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={row.id || i}>
              {columns.map((c) => (
                <td key={c.title}>{c.render(row)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && (
        <div className="seller-empty">
          <h3>{empty}</h3>
          <p>
            Try adjusting your search or filter to find what you’re looking for.
          </p>
        </div>
      )}
    </div>
  );
}
export function SettingsStatus({ notice }: { notice: string }) {
  return notice ? (
    <p className="seller-settings-status" role="status">
      {notice}
    </p>
  ) : null;
}
