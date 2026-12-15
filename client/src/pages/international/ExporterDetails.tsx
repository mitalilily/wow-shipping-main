import { Field, Section } from "./common";
export function ExporterDetails({
  form,
  update,
}: {
  form: any;
  update: (key: string, value: any) => void;
}) {
  const input = (key: string, label: string, type = "text") => (
    <Field key={key} label={label}>
      <input
        type={type}
        maxLength={500}
        value={form[key] || ""}
        onChange={(e) => update(key, e.target.value)}
      />
    </Field>
  );
  return (
    <>
      <Section
        title="Exporter address & authorised contact"
        description="Use the legal identity and address shown on the KYC and invoice. Pickup contact and exporter may be different people."
      >
        <div className="wow-field-grid">
          {input("registeredAddress1", "Registered / legal address line 1")}
          {input("registeredAddress2", "Address line 2 (optional)")}
          {input("registeredCity", "City")}
          {input("registeredState", "State")}
          {input("registeredPostcode", "PIN code")}
          {input("contactName", "Authorised contact name")}
          {input("contactEmail", "Contact email", "email")}
          {input("contactPhone", "Contact phone", "tel")}
        </div>
      </Section>
      {form.organisationType !== "Individual" && (
        <Section title="Business registrations">
          <div className="wow-field-grid">
            <Field label="GST registration">
              <select
                value={form.gstStatus || ""}
                onChange={(e) => update("gstStatus", e.target.value)}
              >
                <option value="">Select status</option>
                <option value="registered">Registered</option>
                <option value="exempt">
                  Exempt / not registered (review required)
                </option>
              </select>
            </Field>
            {form.gstStatus === "registered"
              ? input("gstin", "GSTIN")
              : input(
                  "gstExemptionReason",
                  "GST exemption / non-registration reason",
                )}
            <Field label="IEC registration">
              <select
                value={form.iecStatus || ""}
                onChange={(e) => update("iecStatus", e.target.value)}
              >
                <option value="">Select status</option>
                <option value="registered">Registered IEC</option>
                <option value="exempt">Exempt (review required)</option>
              </select>
            </Field>
            {form.iecStatus === "exempt" &&
              input("iecExemptionReason", "IEC exemption category and reason")}
          </div>
        </Section>
      )}
      <Section title="Customs registration & authorisation">
        <div className="wow-field-grid">
          {input("adCodePort", "AD code registration port / location")}
          {input(
            "authorisationExpiry",
            "Courier authorisation valid until (if applicable)",
            "date",
          )}
        </div>
        <label className="wow-check">
          <input
            type="checkbox"
            checked={!!form.adCodeRegistered}
            onChange={(e) => update("adCodeRegistered", e.target.checked)}
          />
          The AD code is registered for the applicable customs location on
          ICEGATE.
        </label>
      </Section>
    </>
  );
}
