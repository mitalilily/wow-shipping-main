// Shared booking flow mirrored from seller panel; keep API contracts aligned.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, getWorkspaceSeller } from "./api";
import { Field, Section, Notice, countries, errorMessage } from "./common";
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
      description="Choose contents and shipment purpose. Documents use CSB-III automatically."
    >
      <div className="wow-field-grid">
        <Field label="What are you sending?">
          <select
            value={form.shipmentType || ""}
            onChange={(e) =>
              setForm((f: any) => ({
                ...f,
                complianceVersion: 2,
                shipmentType: e.target.value,
                classificationChoice: "",
                goodsType: e.target.value === "documents" ? "Dox" : "NDox",
                customsRoute: e.target.value === "documents" ? "CSB-III" : "",
                otherPurpose: e.target.value === "documents" ? "Documents" : "",
                preferences: { ...f.preferences, purpose: e.target.value === "documents" ? "Other" : "" },
              }))
            }
          >
            <option value="">Select contents</option>
            <option value="documents">Documents</option>
            <option value="goods">Non-document goods</option>
          </select>
        </Field>
        {form.shipmentType !== "documents" && <Field label="Why are you sending it?">
          <select
            value={form.classificationChoice || (["Gift", "Sample", "Commercial"].includes(form.preferences?.purpose)
              ? form.preferences.purpose : form.customsRoute === "CSB-IV" || form.customsRoute === "CSB-V" ? form.customsRoute : "")}
            onChange={(e) => {
              const selection = e.target.value;
              setForm((f: any) => ({
                ...f,
                classificationChoice: selection,
                customsRoute: ["Gift", "Sample", "CSB-IV"].includes(selection) ? "CSB-IV" : selection ? "CSB-V" : "",
                csbv: ["CSB-V", "Commercial"].includes(selection),
                otherPurpose: selection === "CSB-IV" ? f.otherPurpose || "" : "",
                preferences: { ...f.preferences, purpose: selection === "CSB-IV" ? "Other" : selection === "CSB-V" ? "Commercial" : selection },
              }));
            }}
          >
            <option value="">Select purpose</option>
            {["Gift", "Sample", "CSB-IV", "CSB-V", "Commercial"].map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        </Field>}
      </div>
      {form.preferences.purpose === "Other" && form.shipmentType !== "documents" && (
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
  const set = (key: string, value: any) =>
    setForm((f: any) => ({ ...f, [key]: value }));
  const goods = form.shipmentType !== "documents";
  const requiredFields = new Set<string>([
    ...(goods ? ["invoiceNumber", "invoiceDate", "invoiceType"] : []),
    ...(form.preferences?.igst === "B" ? ["lutReference", "lutExpiry"] : []),
    ...(form.dutyPayer === "thirdParty" ? ["importerName"] : []),
    ...(form.ecommerce ? ["ecommercePlatform", "marketplaceOrderId"] : []),
    ...(form.restrictedGoods ? ["restrictedDetails"] : []),
  ]);
  const input = (key: string, label: string, type = "text") => (
    <Field label={label} key={key} optional={!requiredFields.has(key)} required={requiredFields.has(key)}>
      <input
        type={type}
        value={form[key] || ""}
        onChange={(e) => set(key, e.target.value)}
      />
    </Field>
  );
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
              <Field label="Invoice type" optional={!goods} required={goods}>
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
      <ShipmentDocuments form={form} setForm={setForm} />
    </fieldset>
  );
}


type ShipmentDocument = { id: string; kind: string; name: string };

function ShipmentDocuments({ form, setForm }: {
  form: any;
  setForm: (update: (current: any) => any) => void;
}) {
  const queryClient = useQueryClient();
  const queryKey = ["international-documents", getWorkspaceSeller()];
  const docs = useQuery<ShipmentDocument[]>({
    queryKey,
    queryFn: async () => (await api.get("/international/documents")).data.documents,
  });
  const selected = new Set<string>(form.documentIds || []);
  const required = new Set<string>();
  if (form.shipmentType === "goods") {
    if (!["shipmozo", "unassigned"].includes(form.carrier)) {
      required.add("invoice");
      required.add("packingList");
      if (form.preferences?.purpose === "Gift") required.add("giftDeclaration");
      if (form.preferences?.purpose === "Sample") required.add("sampleDeclaration");
    }
    if (form.preferences?.igst === "B") required.add("lut");
  }
  if (form.containsBattery) {
    required.add("batteryDeclaration");
    required.add("msds");
  }
  if (form.containsLiquid) required.add("msds");
  if (form.containsFood) required.add("foodCertificate");
  if (form.containsMedicine) required.add("prescription");
  if (form.restrictedGoods) required.add("exportLicence");

  function attach(id: string, checked: boolean) {
    setForm(current => {
      const ids = new Set<string>(current.documentIds || []);
      if (checked) ids.add(id);
      else ids.delete(id);
      return { ...current, documentIds: [...ids] };
    });
  }

  const upload = useMutation({
    mutationFn: async ({ kind, file }: { kind: string; file: File }): Promise<ShipmentDocument> => {
      if (file.size > 3 * 1024 * 1024) throw new Error("Choose a PDF, JPG or PNG up to 3 MB.");
      const body = new FormData();
      body.append("kind", kind);
      body.append("document", file);
      return (await api.post("/international/documents", body, {
        headers: { "Content-Type": "multipart/form-data" },
      })).data;
    },
    onSuccess: (doc) => {
      queryClient.setQueryData<ShipmentDocument[]>(queryKey, (current = []) =>
        [...current.filter(item => item.id !== doc.id), doc],
      );
      attach(doc.id, true);
      void queryClient.invalidateQueries({ queryKey });
    },
  });
  const uploadField = (kind: string, label: string) => (
    <Field label={label}>
      <input type="file" accept=".pdf,.jpg,.jpeg,.png" disabled={upload.isPending}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (file) upload.mutate({ kind, file });
        }}
      />
    </Field>
  );
  const [otherKind, setOtherKind] = useState("");
  const otherTypes = Object.keys(documentLabels).filter(kind =>
    kind !== "authorisation" && !required.has(kind) && !(kind === "bond" && required.has("lut")),
  );
  function existingFile(doc: ShipmentDocument, label: string) {
    return (
      <label key={doc.id} className="wow-check">
        <input type="checkbox" checked={selected.has(doc.id)} onChange={e => attach(doc.id, e.target.checked)} />
        {label}
      </label>
    );
  }
  return (
    <Section title="Shipment documents & declaration"
      description="Upload a PDF, JPG or PNG up to 3 MB, or select a file already on the account.">
      {docs.error && <Notice error>Could not load saved documents. <button type="button" className="wow-text-button" onClick={() => docs.refetch()}>Retry</button></Notice>}
      <div role="status">
        {upload.isPending ? "Uploading document…" : upload.isSuccess ? upload.data.name + " attached to the shipment." : ""}
      </div>
      {upload.error && <Notice error>{errorMessage(upload.error)}</Notice>}
      {required.size > 0 && (
        <div className="wow-field-grid">
          {[...required].map(kind => {
            const eligible = (docs.data || []).filter(doc => doc.kind === kind || (kind === "lut" && doc.kind === "bond"));
            const attached = eligible.some(doc => selected.has(doc.id));
            const reused = kind === "lut" && eligible.length > 0;
            const label = kind === "lut" ? "LUT / bond" : documentLabels[kind];
            return (
              <div className="wow-product" key={kind}>
                <h3>{label}</h3>
                <p className="wow-description">{attached ? "Attached" : reused ? "Saved exporter evidence available" : "Required for booking"}</p>
                {eligible.map(doc => existingFile(doc, doc.name))}
                {uploadField(kind, "Upload " + (kind === "lut" ? "LUT" : label))}
              </div>
            );
          })}
        </div>
      )}
      <details className="wow-details">
        <summary>Other shipment documents</summary>
        {(docs.data || [])
          .filter(doc => documentLabels[doc.kind] && !required.has(doc.kind) && !(doc.kind === "bond" && required.has("lut")))
          .map(doc => existingFile(doc, documentLabels[doc.kind] + " · " + doc.name))}
        <div className="wow-field-grid">
          <Field label="Document type" optional>
            <select value={otherTypes.includes(otherKind) ? otherKind : ""} onChange={e => setOtherKind(e.target.value)}>
              <option value="">Choose a type</option>
              {otherTypes.map(kind => <option key={kind} value={kind}>{documentLabels[kind]}</option>)}
            </select>
          </Field>
          {otherTypes.includes(otherKind) && uploadField(otherKind, "Upload " + documentLabels[otherKind])}
        </div>
      </details>
      <p className="wow-description">Saved courier authorisation and valid LUT or bond evidence are reused automatically.</p>
      <label className="wow-check">
        <input type="checkbox" checked={!!form.customsDeclaration} onChange={e => {
          const checked = e.target.checked;
          setForm(current => ({ ...current, customsDeclaration: checked }));
        }} />
        I declare the contents, quantities, origin, values and documents accurately and confirm that no prohibited goods are included.
      </label>
      <label className="wow-check">
        <input type="checkbox" checked={!!form.exporterConfirmed} onChange={e => {
          const checked = e.target.checked;
          setForm(current => ({ ...current, exporterConfirmed: checked }));
        }} />
        The exporter’s legal identity and address match the approved KYC and shipment documents.
      </label>
    </Section>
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
