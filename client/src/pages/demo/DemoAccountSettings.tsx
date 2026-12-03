import { useState } from "react";
import { Modal } from "antd";
import { SellerTabs } from "@/components/dashboard/SellerControls";
import { useDemoSetting } from "./useDemoSetting";
import {
  SettingField,
  SettingToggle,
  SettingsTable,
  SettingsStatus,
} from "./DemoSettingsUI";
export function DemoAccountSettings({
  section,
  profile,
  bank,
  onBankSave,
}: {
  section: string;
  profile: any;
  bank: any;
  onBankSave: (value: any) => Promise<unknown>;
}) {
  const { value, setValue, save, pending, notice } = useDemoSetting<
    Record<string, any>
  >(section, {
    gstEnabled: false,
    gstin: "",
    contactNumber: profile.contactNumber || "9999999999",
    address: profile.address || "Sample Business Park",
    landmark: "",
    pincode: profile.pincode || "110001",
    city: profile.city || "New Delhi",
    state: profile.state || "Delhi",
    url: "",
    enabled: false,
    events: ["Shipment Status Updates"],
    email: true,
    sms: false,
    whatsapp: false,
  });
  const [tab, setTab] = useState("Change Password"),
    [editing, setEditing] = useState(false),
    [details, setDetails] = useState<any>({
      ...bank,
      confirmAccountNumber: bank.accountNumber,
      branchName: bank.branchName || "Sample Branch",
    }),
    [saved, setSaved] = useState("");
  if (section === "billing-preferences")
    return (
      <>
        <h2>Billing Address</h2>
        <p>
          Billing address is the same as your company pick-up address entered
          during onboarding.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="wow-field-grid">
            {[
              ["contactNumber", "Contact Number"],
              ["address", "Complete Address"],
              ["landmark", "Address Landmark (Optional)"],
              ["pincode", "Pincode"],
              ["city", "City"],
              ["state", "State"],
            ].map(([key, title]) => (
              <SettingField key={key} label={title}>
                <input
                  required={key !== "landmark"}
                  pattern={key === "pincode" ? "[0-9]{6}" : undefined}
                  value={value[key]}
                  onChange={(e) =>
                    setValue({ ...value, [key]: e.target.value })
                  }
                />
              </SettingField>
            ))}
          </div>
          <button className="wow-primary" disabled={pending}>
            Save
          </button>
        </form>
        <section className="seller-setting-section">
          <h2>GSTIN Invoice</h2>
          <p>
            You can add the GSTIN here according to your billing address(s)
            which will be reflected on WOW and Customer Invoice
          </p>
          <SettingToggle
            label="Enable GSTIN invoicing"
            checked={value.gstEnabled}
            onChange={(gstEnabled) => setValue({ ...value, gstEnabled })}
          />
          {value.gstEnabled && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              <SettingField label="GSTIN (Sample Only)">
                <input
                  required
                  pattern="[0-9A-Za-z]{15}"
                  maxLength={15}
                  value={value.gstin}
                  onChange={(e) =>
                    setValue({ ...value, gstin: e.target.value.toUpperCase() })
                  }
                />
              </SettingField>
              <button className="wow-primary" disabled={pending}>
                Save
              </button>
            </form>
          )}
        </section>
        <SettingsStatus notice={notice} />
      </>
    );
  if (section === "bank-details")
    return (
      <>
        <h2>Bank Details</h2>
        <p>Add bank account details where you want your COD to be remitted.</p>
        <div className="wow-notice">
          {bank.status === "pending"
            ? "Sample verification is pending."
            : "Congrats! Your sample Bank details have been verified."}
        </div>
        <h3>Note:</h3>
        <p>
          Account holder’s name should match the sample KYC name. Demo
          verification does not make a bank transaction.
        </p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (details.accountNumber !== details.confirmAccountNumber) {
              setSaved("Account numbers must match.");
              return;
            }
            if (await onBankSave(details)) {
              setEditing(false);
              setSaved("Sample bank details submitted for review.");
            }
          }}
        >
          <fieldset disabled={!editing || pending}>
            <div className="wow-field-grid">
              {[
                ["accountNumber", "Account Number"],
                ["confirmAccountNumber", "Confirm Account Number"],
                ["beneficiary", "Account Holder’s Name"],
                ["ifsc", "IFSC Code"],
                ["bankName", "Bank Name"],
                ["branchName", "Branch Name"],
              ].map(([key, title]) => (
                <SettingField key={key} label={title}>
                  <input
                    required
                    value={details[key] || ""}
                    onChange={(e) =>
                      setDetails({ ...details, [key]: e.target.value })
                    }
                  />
                </SettingField>
              ))}
              <SettingField label="Account Type">
                <select
                  value={details.accountType || "Current"}
                  onChange={(e) =>
                    setDetails({ ...details, accountType: e.target.value })
                  }
                >
                  <option>Current</option>
                  <option>Saving Account</option>
                </select>
              </SettingField>
            </div>
          </fieldset>
          {editing ? (
            <div className="demo-row-actions">
              <button
                type="button"
                className="wow-secondary"
                onClick={() => setEditing(false)}
              >
                Cancel
              </button>
              <button type="submit" className="wow-primary" disabled={pending}>
                Submit Sample Details
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="wow-primary"
              onClick={() => setEditing(true)}
            >
              Edit Details
            </button>
          )}
          <SettingsStatus notice={saved} />
        </form>
      </>
    );
  if (section === "change-password")
    return (
      <>
        <h2>Password & Login Security</h2>
        <p>Manage and update your account password & Login Security here.</p>
        <SellerTabs
          tabs={[
            "Change Password",
            "Two Factor Authentication (2FA)",
            "Active Sessions",
            "Security Logs",
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === "Change Password" ? (
          <>
            <div className="wow-field-grid">
              {["Current Password", "New Password", "Confirm Password"].map(
                (title) => (
                  <SettingField key={title} label={title}>
                    <input
                      type="password"
                      disabled
                      placeholder={
                        title === "Confirm Password"
                          ? "Re-Enter New Password"
                          : `Enter ${title}`
                      }
                    />
                  </SettingField>
                ),
              )}
            </div>
            <p>
              Demo credentials are managed by the account owner. Password
              changes are disabled.
            </p>
            <button className="wow-primary" disabled>
              Save
            </button>
          </>
        ) : tab === "Two Factor Authentication (2FA)" ? (
          <>
            <SettingToggle
              label="Enable Two Factor Authentication"
              checked={false}
              disabled
              onChange={() => {}}
            />
            <p>
              Authentication settings cannot be changed from a sample session.
            </p>
          </>
        ) : (
          <SettingsTable
            rows={
              tab === "Active Sessions"
                ? [
                    {
                      id: "demo",
                      name: "Current Demo Session",
                      status: "Active",
                    },
                  ]
                : []
            }
            columns={[
              {
                title: tab === "Active Sessions" ? "Device" : "Event",
                render: (r) => r.name,
              },
              { title: "Status", render: (r) => r.status },
            ]}
            empty="No security logs in this sample session"
          />
        )}
      </>
    );
  if (section === "webhooks")
    return (
      <>
        <h2>Webhooks</h2>
        <p>Set up & manage webhooks for real-time shipment updates</p>
        <SettingToggle
          label="Shipment Status Updates"
          checked={value.enabled}
          onChange={(enabled) => setValue({ ...value, enabled })}
        />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <SettingField label="Webhook URL">
            <input
              type="url"
              required
              placeholder="https://example.invalid/webhooks/shipping"
              value={value.url}
              onChange={(e) => setValue({ ...value, url: e.target.value })}
            />
          </SettingField>
          <p>Sample configuration only. No network delivery is made.</p>
          <div className="demo-row-actions">
            <button
              type="button"
              className="seller-button"
              disabled={!value.url}
              onClick={() =>
                Modal.info({
                  title: "Sample Webhook",
                  content: (
                    <pre>
                      {JSON.stringify(
                        {
                          event: "shipment.updated",
                          awb: "DEMO-DOM-830101",
                          status: "in_transit",
                          sample: true,
                        },
                        null,
                        2,
                      )}
                    </pre>
                  ),
                })
              }
            >
              View Sample Payload
            </button>
            <button className="wow-primary" disabled={pending}>
              Save
            </button>
          </div>
        </form>
        <SettingsStatus notice={notice} />
      </>
    );
  return (
    <>
      <h2>Notifications</h2>
      <p>Choose sample shipment alerts.</p>
      {["email", "sms", "whatsapp"].map((key) => (
        <SettingToggle
          key={key}
          label={`${key.toUpperCase()} Notifications`}
          checked={value[key]}
          onChange={(next) => setValue({ ...value, [key]: next })}
        />
      ))}
      <button
        className="wow-primary"
        disabled={pending}
        onClick={() => void save()}
      >
        Save
      </button>
      <SettingsStatus notice={notice} />
    </>
  );
}
