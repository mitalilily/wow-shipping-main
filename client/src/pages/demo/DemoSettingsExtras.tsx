import { useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
const sections: Record<
  string,
  { title: string; description: string; fields: [string, string, string][] }
> = {
  "billing-preferences": {
    title: "Billing & GSTIN",
    description: "Add your billing address and configure sample invoicing.",
    fields: [
      ["billingName", "Billing Name", "text"],
      ["address", "Billing Address", "text"],
      ["gstin", "GSTIN (Sample Only)", "text"],
      ["invoiceFrequency", "Invoice Frequency", "select"],
    ],
  },
  "user-management": {
    title: "Manage Users",
    description:
      "Preview access for sample team members. No invitations are sent.",
    fields: [
      ["name", "User Name", "text"],
      ["email", "Email", "email"],
      ["role", "Role", "select"],
    ],
  },
  notifications: {
    title: "Notifications",
    description: "Choose sample shipment alerts for this browser.",
    fields: [
      ["email", "Email Notifications", "checkbox"],
      ["sms", "SMS Notifications", "checkbox"],
      ["whatsapp", "WhatsApp Notifications", "checkbox"],
    ],
  },
  webhooks: {
    title: "Webhooks",
    description:
      "Preview a sample webhook configuration. No network requests are made.",
    fields: [
      ["url", "Webhook URL", "url"],
      ["enabled", "Shipment Status Updates", "checkbox"],
    ],
  },
  "courier-priority": {
    title: "Courier Priority",
    description: "Set the preferred order of couriers for sample shipments.",
    fields: [
      ["first", "First Priority", "select"],
      ["second", "Second Priority", "select"],
      ["third", "Third Priority", "select"],
    ],
  },
  "invoice-preferences": {
    title: "Invoice Settings",
    description: "Choose the suitable invoice format for your company.",
    fields: [
      ["invoiceSize", "Invoice Size", "select"],
      ["showLogo", "Show Company Logo", "checkbox"],
      ["showTax", "Show Tax Details", "checkbox"],
    ],
  },
  "change-password": {
    title: "Password & Login Security",
    description:
      "Shared demo credentials are managed by the account owner. Password changes are disabled in this sample workspace.",
    fields: [],
  },
};
export function DemoSettingsExtras({ section }: { section: string }) {
  const { user } = useAuth(),
    config = sections[section],
    key = `wowshipping:demo-settings:${user?.id}:${section}`;
  const [values, setValues] = useState<Record<string, string | boolean>>(() => {
      try {
        return JSON.parse(localStorage.getItem(key) || "{}");
      } catch {
        return {};
      }
    }),
    [saved, setSaved] = useState(false);
  if (!config) return null;
  return (
    <>
      <h3>{config.title}</h3>
      <p className="demo-description">{config.description}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          localStorage.setItem(key, JSON.stringify(values));
          setSaved(true);
        }}
      >
        <div className="wow-field-grid">
          {config.fields.map(([name, title, type]) =>
            type === "checkbox" ? (
              <label className="demo-checkbox" key={name}>
                <input
                  type="checkbox"
                  checked={!!values[name]}
                  onChange={(e) => {
                    setValues({ ...values, [name]: e.target.checked });
                    setSaved(false);
                  }}
                />
                {title}
              </label>
            ) : (
              <label key={name} className="wow-field">
                <span>{title}</span>
                {type === "select" ? (
                  <select
                    required
                    value={String(values[name] || "")}
                    onChange={(e) => {
                      setValues({ ...values, [name]: e.target.value });
                      setSaved(false);
                    }}
                  >
                    <option value="">Select {title}</option>
                    {(section === "courier-priority"
                      ? ["Delhivery", "DTDC", "Blue Dart"]
                      : name === "role"
                        ? ["Admin", "Operations", "Finance", "Read Only"]
                        : name === "invoiceSize"
                          ? ["A4", "4x6"]
                          : ["Weekly", "Monthly"]
                    ).map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type={type}
                    required
                    value={String(values[name] || "")}
                    onChange={(e) => {
                      setValues({ ...values, [name]: e.target.value });
                      setSaved(false);
                    }}
                  />
                )}
              </label>
            ),
          )}
        </div>
        {config.fields.length > 0 && (
          <button className="wow-primary">Save Changes</button>
        )}
        {saved && (
          <p role="status">
            Sample settings saved in this browser. No live account was changed.
          </p>
        )}
      </form>
    </>
  );
}
export const hasDemoSettings = (section: string) => section in sections;
