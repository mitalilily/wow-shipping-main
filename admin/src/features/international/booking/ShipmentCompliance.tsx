// Shared booking flow mirrored from seller panel; keep API contracts aligned.
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { Field, Section, Notice, countries } from "./common";
const documentLabels: Record<string, string> = {
  invoice: "Invoice / pro-forma",
  packingList: "Packing list",
  authorisation: "Courier authorisation",
  giftDeclaration: "Gift declaration",
  sampleDeclaration: "Free sample declaration",
  lut: "LUT",
  bond: "Bond",
  certificateOfOrigin: "Certificate of origin",
  exportLicence: "Export licence",
  msds: "MSDS / safety sheet",
  batteryDeclaration: "Battery declaration",
  foodCertificate: "Food certificate",
  prescription: "Prescription / medical documentation",
  otherPermit: "Other permit",
};
export function ShipmentClassification({
  form,
  setForm,
}: {
  form: any;
  setForm: (f: any) => void;
}) {
  const set = (key: string, value: any) =>
    setForm((f: any) => ({ ...f, complianceVersion: 2, [key]: value }));
  return (
    <Section
      title="Shipment classification"
      description="Choose contents, purpose and clearance separately. Conflicting selections are checked before submission."
    >
      <div className="wow-field-grid wow-three-columns">
        <Field label="What are you sending?">
          <select
            value={form.shipmentType || ""}
            onChange={(e) =>
              setForm((f: any) => ({
                ...f,
                complianceVersion: 2,
                shipmentType: e.target.value,
                goodsType: e.target.value === "documents" ? "Dox" : "NDox",
                customsRoute: "",
                preferences: { ...f.preferences, purpose: "" },
              }))
            }
          >
            <option value="">Select contents</option>
            <option value="documents">Documents</option>
            <option value="goods">Non-document goods</option>
          </select>
        </Field>
        <Field label="Why are you sending it?">
          <select
            value={form.preferences.purpose || ""}
            onChange={(e) =>
              setForm((f: any) => ({
                ...f,
                preferences: { ...f.preferences, purpose: e.target.value },
              }))
            }
          >
            <option value="">Select purpose</option>
            {["Gift", "Sample", "Commercial", "Other"].map((p) => (
              <option key={p} value={p}>
                {p === "Commercial"
                  ? "Commercial sale"
                  : p === "Other"
                    ? "Other purpose"
                    : p}
              </option>
            ))}
          </select>
        </Field>
        <Field label="How will customs clear it?">
          <select
            value={form.customsRoute || ""}
            onChange={(e) =>
              setForm((f: any) => ({
                ...f,
                customsRoute: e.target.value,
                csbv: e.target.value === "CSB-V",
              }))
            }
          >
            <option value="">Select clearance route</option>
            {["CSB-III", "CSB-IV", "CSB-V", "Other"].map((r) => (
              <option key={r} value={r}>
                {r === "Other" ? "Another approved route" : r}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {form.preferences.purpose === "Other" && (
        <Field label="Purpose explanation">
          <input
            value={form.otherPurpose || ""}
            onChange={(e) => set("otherPurpose", e.target.value)}
            placeholder="For example: personal correspondence, return or repair"
          />
        </Field>
      )}
      {form.customsRoute === "Other" && (
        <Field label="Alternative clearance instructions">
          <textarea
            value={form.otherRoute || ""}
            onChange={(e) => set("otherRoute", e.target.value)}
          />
        </Field>
      )}
      {form.shipmentType === "documents" && (
        <>
          <Field label="Description of documents">
            <input
              maxLength={60}
              value={form.documentDescription || ""}
              onChange={(e) => set("documentDescription", e.target.value)}
            />
          </Field>
          <label className="wow-check">
            <input
              type="checkbox"
              checked={!!form.noCommercialValue}
              onChange={(e) => set("noCommercialValue", e.target.checked)}
            />
            These are documents with no commercial value; destination/carrier
            classification must be accepted.
          </label>
        </>
      )}
      {["Gift", "Sample"].includes(form.preferences.purpose) && (
        <label className="wow-check">
          <input
            type="checkbox"
            checked={!!form.nonSaleDeclaration}
            onChange={(e) => set("nonSaleDeclaration", e.target.checked)}
          />
          No sale consideration is involved. Declared customs values represent
          genuine values, even though the goods are supplied free.
        </label>
      )}
      <Notice>
        Documents usually use CSB-III; eligible gifts and samples CSB-IV;
        commercial goods CSB-V. The authorised courier confirms final
        eligibility and any alternative route.
      </Notice>
    </Section>
  );
}
export function ShipmentCompliance({
  form,
  setForm,
  readOnly,
}: {
  form: any;
  setForm: (f: any) => void;
  readOnly: boolean;
}) {
  const docs = useQuery({
    queryKey: ["international-documents"],
    queryFn: async () =>
      (await api.get("/international/documents")).data.documents,
  });
  const set = (key: string, value: any) =>
    setForm((f: any) => ({ ...f, [key]: value }));
  const input = (key: string, label: string, type = "text") => (
    <Field label={label} key={key} optional>
      <input
        type={type}
        value={form[key] || ""}
        onChange={(e) => set(key, e.target.value)}
      />
    </Field>
  );
  const goods = form.shipmentType !== "documents";
  const packages = form.packages || [];
  return (
    <fieldset disabled={readOnly} className="wow-form-stack">
      <Section
        title="Packages"
        description="Enter each physical package separately. Weight is in kilograms; dimensions are in centimetres."
      >
        {packages.map((p: any, i: number) => (
          <div className="wow-product" key={i}>
            <div className="wow-row">
              <h3>Package {i + 1}</h3>
              {packages.length > 1 && (
                <button
                  type="button"
                  className="wow-secondary"
                  onClick={() =>
                    set(
                      "packages",
                      packages.filter((_: any, j: number) => j !== i),
                    )
                  }
                >
                  Remove package
                </button>
              )}
            </div>
            <div className="wow-field-grid">
              {["weight", "length", "breadth", "height"].map((key) => (
                <Field
                  key={key}
                  label={key === "weight" ? "Weight (kg)" : `${key} (cm)`}
                >
                  <input
                    type="number"
                    min="0.01"
                    step="any"
                    value={p[key]}
                    onChange={(e) =>
                      set(
                        "packages",
                        packages.map((r: any, j: number) =>
                          i === j ? { ...r, [key]: e.target.value } : r,
                        ),
                      )
                    }
                  />
                </Field>
              ))}
            </div>
          </div>
        ))}
        <button
          type="button"
          className="wow-secondary"
          disabled={packages.length >= 50}
          onClick={() =>
            set("packages", [
              ...packages,
              { weight: "", length: "", breadth: "", height: "" },
            ])
          }
        >
          Add package
        </button>
        <p className="wow-description">
          {packages.length} package(s) · Total actual weight:{" "}
          {packages
            .reduce((sum: number, p: any) => sum + (Number(p.weight) || 0), 0)
            .toFixed(3)}{" "}
          kg. Carrier validates chargeable weight and dimensions.
        </p>
      </Section>
      <details className="wow-details wow-section">
        <summary>
          Additional invoice, importer & special handling details (optional)
        </summary>
        <p className="wow-description">
          Expand to override invoice defaults or declare special goods.
          Destination or courier requirements are checked before booking. Duties
          default to the recipient unless changed here.
        </p>
        {goods && (
          <Section title="Customs invoice & delivery terms">
            <div className="wow-field-grid">
              {input("invoiceNumber", "Invoice / pro-forma number")}
              {input("invoiceDate", "Invoice date", "date")}
              <Field label="Invoice type" optional>
                <select
                  value={form.invoiceType || ""}
                  onChange={(e) => set("invoiceType", e.target.value)}
                >
                  <option value="">Select type</option>
                  <option value="commercial">Commercial invoice</option>
                  <option value="proforma">Pro-forma invoice</option>
                </select>
              </Field>
              <Field label="Export tax treatment" optional>
                <select
                  value={form.preferences.igst || "A"}
                  onChange={(e) =>
                    setForm((f: any) => ({
                      ...f,
                      preferences: { ...f.preferences, igst: e.target.value },
                    }))
                  }
                >
                  <option value="A">Not applicable / reviewed exemption</option>
                  <option value="B">Export under LUT / bond</option>
                  <option value="C">Export with payment of IGST</option>
                </select>
              </Field>
              <Field label="Terms of delivery" optional>
                <select
                  value={form.preferences.incoterm}
                  onChange={(e) =>
                    setForm((f: any) => ({
                      ...f,
                      preferences: {
                        ...f.preferences,
                        incoterm: e.target.value,
                      },
                    }))
                  }
                >
                  {["FOB", "CIF", "FCA", "CPT", "CIP", "DAP", "DDP", "EXW"].map(
                    (t) => (
                      <option key={t}>{t}</option>
                    ),
                  )}
                </select>
              </Field>
            </div>
            {form.preferences.igst === "B" && (
              <div className="wow-field-grid">
                {input("lutReference", "LUT / bond reference")}
                {input("lutExpiry", "LUT / bond valid until", "date")}
              </div>
            )}
          </Section>
        )}
        <Section title="Importer, taxes & special handling">
          <div className="wow-field-grid">
            <Field label="Recipient type" optional>
              <select
                value={form.recipientType || "individual"}
                onChange={(e) => set("recipientType", e.target.value)}
              >
                <option value="individual">Individual</option>
                <option value="business">Business / importer</option>
              </select>
            </Field>
            <Field label="Who pays destination duties and taxes?" optional>
              <select
                value={form.dutyPayer || ""}
                onChange={(e) => set("dutyPayer", e.target.value)}
              >
                <option value="">Select payer</option>
                <option value="sender">Sender</option>
                <option value="recipient">Recipient</option>
                <option value="thirdParty">Third-party importer / payer</option>
              </select>
            </Field>
          </div>
          <details
            className="wow-details"
            open={form.dutyPayer === "thirdParty"}
          >
            <summary>
              Importer identifiers and third-party billing (when required by
              destination)
            </summary>
            <div className="wow-field-grid">
              {input("importerName", "Importer / third-party legal name")}
              {input(
                "importerTaxType",
                "Importer identifier type (EORI, VAT, etc.)",
              )}
              {input("importerTaxId", "Importer identifier / tax number")}
              {input(
                "dutyPayerReference",
                "Duty payer account / agreed billing reference (where applicable)",
              )}
            </div>
          </details>
          <label className="wow-check">
            <input
              type="checkbox"
              checked={!!form.ecommerce}
              onChange={(e) => set("ecommerce", e.target.checked)}
            />
            E-commerce / marketplace order
          </label>
          {form.ecommerce && (
            <div className="wow-field-grid">
              {input("ecommercePlatform", "Platform / marketplace")}
              {input("marketplaceOrderId", "Platform order reference")}
            </div>
          )}
          {[
            ["containsBattery", "Contains batteries"],
            ["containsLiquid", "Contains liquids / chemicals"],
            ["containsFood", "Contains food"],
            ["containsMedicine", "Contains medicines"],
            ["restrictedGoods", "Other regulated / restricted goods"],
          ].map(([key, label]) => (
            <label className="wow-check" key={key}>
              <input
                type="checkbox"
                checked={!!form[key]}
                onChange={(e) => set(key, e.target.checked)}
              />
              {label}
            </label>
          ))}
          {form.restrictedGoods &&
            input(
              "restrictedDetails",
              "Product restrictions, licences and clearance instructions",
            )}
          <Notice>
            Special goods, destination importer IDs and duty arrangements
            require carrier acceptance. Unsupported or prohibited goods cannot
            be accepted merely by uploading a document.
          </Notice>
        </Section>
      </details>
      <Section
        title="Shipment documents & declaration"
        description="Select the exact documents for this shipment. Upload or replace PDFs, JPGs and PNGs in International Documents."
      >
        <a
          className="wow-text-button"
          href="/international"
          target="_blank"
          rel="noreferrer"
        >
          Manage international documents
        </a>
        {docs.error && (
          <Notice error>
            Unable to load documents. Retry before submitting.
          </Notice>
        )}
        <div className="wow-field-grid">
          {(docs.data || [])
            .filter((d: any) => documentLabels[d.kind])
            .map((d: any) => (
              <label key={d.id} className="wow-check">
                <input
                  type="checkbox"
                  checked={(form.documentIds || []).includes(d.id)}
                  onChange={(e) =>
                    set(
                      "documentIds",
                      e.target.checked
                        ? [...(form.documentIds || []), d.id]
                        : (form.documentIds || []).filter(
                            (id: string) => id !== d.id,
                          ),
                    )
                  }
                />
                {documentLabels[d.kind]} · {d.name}
              </label>
            ))}
        </div>
        <p className="wow-description">
          {form.carrier === "shipmozo"
            ? "Your saved exporter profile is reused. Attach an invoice or other supporting documents when needed; special goods still require the applicable permits."
            : "Goods: invoice and packing list. Gifts/samples: the corresponding declaration. LUT/bond exports: valid evidence. Special goods: applicable permits and safety documents. Saved courier authorisation is reused."}
        </p>
        <label className="wow-check">
          <input
            type="checkbox"
            checked={!!form.customsDeclaration}
            onChange={(e) => set("customsDeclaration", e.target.checked)}
          />
          I declare the contents, quantities, origin, values and documents
          accurately and confirm that no prohibited goods are included.
        </label>
        <label className="wow-check">
          <input
            type="checkbox"
            checked={!!form.exporterConfirmed}
            onChange={(e) => set("exporterConfirmed", e.target.checked)}
          />
          The exporter’s legal identity and address match the approved KYC and
          shipment documents.
        </label>
        <Notice>
          Required information and documents are checked automatically before
          booking. AWB creation does not mean customs clearance.
        </Notice>
      </Section>
    </fieldset>
  );
}

export function ProductCustomsFields({
  form,
  setForm,
  index,
}: {
  form: any;
  setForm: (value: any) => void;
  index: number;
}) {
  const product = form.products[index];
  const change = (key: string, value: any) =>
    setForm((f: any) => ({
      ...f,
      products: f.products.map((p: any, i: number) =>
        i === index ? { ...p, [key]: value } : p,
      ),
    }));
  const fields = (
    <div className="wow-field-grid wow-three-columns">
      <Field
        label={`${product.name || `Product ${index + 1}`} · Country of manufacture`}
      >
        <select
          value={product.originCountry || ""}
          onChange={(e) => change("originCountry", e.target.value)}
        >
          <option value="">Select country</option>
          {countries.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Unit of measurement">
        <select
          value={product.unit || ""}
          onChange={(e) => change("unit", e.target.value)}
        >
          <option value="">Select unit</option>
          {["PCS", "KGS", "GMS", "MTR", "LTR", "SET", "PAIR", "BOX"].map(
            (u) => (
              <option key={u}>{u}</option>
            ),
          )}
        </select>
      </Field>
      <Field label="Packed in box">
        <select
          value={product.box || 1}
          onChange={(e) => change("box", Number(e.target.value))}
        >
          {form.packages.map((_: any, i: number) => (
            <option key={i} value={i + 1}>
              Box {i + 1}
            </option>
          ))}
        </select>
      </Field>
    </div>
  );
  return (
    <details className="wow-details">
      <summary>
        Country of manufacture, unit and box allocation (optional)
      </summary>
      {fields}
    </details>
  );
}
