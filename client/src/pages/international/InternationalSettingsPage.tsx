import { ExporterDetails } from "./ExporterDetails";
import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Upload } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { api } from "@/lib/api";
import {
  CarrierLogo,
  currencies,
  downloadInternationalDocument,
  errorMessage,
  Field,
  Notice,
  Section,
} from "./common";

const sections = [
  ["kyc", "International KYC"],
  ["carriers", "Courier Partners"],
  ["preferences", "Order Preferences"],
  ["taxes", "International Taxes"],
  ["documents", "International Documents"],
  ["bank", "International Bank Account"],
];
export function InternationalSettingsPage() {
  const { section = "kyc" } = useParams();
  const title =
    sections.find((s) => s[0] === section)?.[1] || "International Shipping";
  return (
    <div className="wow-international">
      <div className="wow-breadcrumb">
        <Link to="/settings">Settings</Link>
        <span>›</span>International Shipping<span>›</span>
        {title}
      </div>
      <div className="wow-settings-layout">
        <nav
          className="wow-settings-nav"
          aria-label="International shipping settings"
        >
          <h2>INTERNATIONAL SHIPPING</h2>
          {sections.map(([id, label]) => (
            <Link
              key={id}
              to={`/settings/international/${id}`}
              aria-current={id === section ? "page" : undefined}
            >
              {label}
            </Link>
          ))}
        </nav>
        <div className="wow-settings-content">
          <h1>{title}</h1>
          <p className="wow-description">
            {section === "kyc"
              ? "Provide your organisation details and documents for international shipping."
              : section === "bank"
                ? "Add your bank account details for international shipping."
                : "These preferences apply to your international orders. You can update order preferences while creating an order."}
          </p>
          {sections.some((s) => s[0] === section) ? (
            <SettingsForm key={section} section={section} />
          ) : (
            <Notice error>Settings page not found.</Notice>
          )}
        </div>
      </div>
    </div>
  );
}
function SettingsForm({ section }: { section: string }) {
  const { user } = useAuth();
  const sample = useMutation({
    mutationFn: () => api.post("/demo/sample-kyc"),
    onSuccess: () => {
      initialized.current = false;
      queryClient.invalidateQueries({
        queryKey: ["international-settings", "kyc"],
      });
      queryClient.invalidateQueries({ queryKey: ["international-documents"] });
      setMessage("Sample KYC submitted for demo review.");
    },
  });
  const initialized = useRef(false);
  const queryClient = useQueryClient();
  const [form, setForm] = useState<Record<string, any>>({});
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState("");
  const [step, setStep] = useState(1);
  const [confirm, setConfirm] = useState("");
  const profile = useQuery({
    queryKey: ["international-settings", section],
    queryFn: async () =>
      (await api.get(`/international/settings/${section}`)).data,
    enabled: !["carriers", "documents"].includes(section),
  });
  const docs = useQuery({
    queryKey: ["international-documents"],
    queryFn: async () =>
      (await api.get("/international/documents")).data.documents,
  });
  const carriers = useQuery({
    queryKey: ["international-carriers"],
    queryFn: async () =>
      (await api.get("/international/carriers")).data.carriers,
    enabled: section === "carriers",
  });
  useEffect(() => {
    if (profile.data) {
      if (!initialized.current) {
        setForm(profile.data.data);
        initialized.current = true;
      }
      setRevision(profile.data.revision);
    }
  }, [profile.data]);
  const save = useMutation({
    mutationFn: async (submit: boolean) =>
      (
        await api.put(`/international/settings/${section}`, {
          data: form,
          revision,
          submit,
          confirmAccountNumber: confirm,
        })
      ).data,
    onSuccess: (data) => {
      setRevision(data.revision);
      setMessage(
        data.status === "pending"
          ? "Submitted for review. Your account manager will verify these details."
          : "Preferences saved.",
      );
      queryClient.invalidateQueries({
        queryKey: ["international-settings", section],
      });
    },
  });
  const update = (name: string, value: any) => {
    setMessage("");
    setForm((f) => ({ ...f, [name]: value }));
  };
  const input = (
    name: string,
    label: string,
    options?: {
      hint?: string;
      optional?: boolean;
      type?: string;
      placeholder?: string;
    },
  ) => (
    <Field label={label} hint={options?.hint} optional={options?.optional}>
      <input
        type={options?.type || "text"}
        value={form[name] || ""}
        onChange={(e) => update(name, e.target.value)}
        placeholder={options?.placeholder || `Enter ${label}`}
        maxLength={500}
      />
    </Field>
  );
  const select = (
    name: string,
    label: string,
    values: string[],
    hint?: string,
  ) => (
    <Field label={label} hint={hint}>
      <select
        value={form[name] || ""}
        onChange={(e) => update(name, e.target.value)}
      >
        <option value="">Select {label}</option>
        {values.map((v) => (
          <option key={v}>{v}</option>
        ))}
      </select>
    </Field>
  );
  if (profile.isLoading || docs.isLoading || carriers.isLoading)
    return <p role="status">Loading international settings…</p>;
  if (profile.error || docs.error || carriers.error)
    return (
      <Notice error>
        {errorMessage(profile.error || docs.error || carriers.error)}{" "}
        <button
          type="button"
          onClick={() => {
            profile.refetch();
            docs.refetch();
            carriers.refetch();
          }}
        >
          Retry
        </button>
      </Notice>
    );
  return (
    <div className="wow-form-stack">
      {profile.data && ["kyc", "bank"].includes(section) && (
        <Notice>
          {profile.data.status === "approved"
            ? "Approved"
            : profile.data.status === "pending"
              ? "Under review"
              : profile.data.status === "rejected"
                ? `Needs changes: ${profile.data.reviewNote}`
                : "Draft — not submitted for review"}
        </Notice>
      )}
      {section === "carriers" && (
        <Section
          title="Assigned Courier Partners"
          description="These couriers are assigned to your seller account. Select a courier to start an international order."
        >
          <div className="wow-carrier-grid">
            {carriers.data?.map((c: any) => (
              <Link
                className="wow-carrier-button"
                to={`/international/orders/create?carrier=${c.id}`}
                key={c.id}
              >
                <CarrierLogo carrier={c.id} />
                <span>Create an order</span>
              </Link>
            ))}
          </div>
          {!carriers.data?.length && (
            <Notice>
              No international courier is assigned. Contact support to activate
              a courier.
            </Notice>
          )}
          <Notice>
            Live international booking requires a priced courier and an approved
            shipment clearance pack. Other carrier demos produce simulated
            labels and tracking.
          </Notice>
        </Section>
      )}
      {section === "preferences" && (
        <>
          <Section title="International Order Preference">
            <div className="wow-field-grid">
              {select(
                "purpose",
                "Shipment Purpose",
                ["Gift", "Sample", "Commercial", "Other"],
                "Purpose and customs route are selected separately on each shipment; final acceptance is reviewed.",
              )}
              {select("currency", "Currency", currencies)}
            </div>
          </Section>
          <Section title="International Order Clauses">
            <div className="wow-field-grid">
              {select(
                "igst",
                "IGST Payment Status",
                ["A", "B", "C"],
                "A: Not applicable. B: LUT or export under bond. C: Export against payment of IGST.",
              )}
              {select(
                "incoterm",
                "Inco Terms",
                ["FOB", "CIF", "FCA", "CPT", "CIP", "DAP", "DDP", "EXW"],
                "International Commercial Terms",
              )}
              {input("abn", "ABN Number", {
                optional: true,
                hint: "Australian Business Number",
              })}
              {input("swissVat", "Swiss VAT Number", { optional: true })}
              {select("rfcType", "RFC Type", ["Individual", "Business"])}
              {input("rfc", "RFC Code", {
                optional: true,
                hint: "Individual RFC: 4 letters + 6 date digits (YYMMDD) + 3 alphanumeric homoclave.",
              })}
              {input("lut", "LUT Number", {
                optional: true,
                hint: "Letter of Undertaking for exports without IGST payment",
              })}
            </div>
          </Section>
          <DocumentUpload
            kind="lut"
            label="LUT Documents Upload"
            documents={docs.data || []}
          />
        </>
      )}
      {section === "taxes" && (
        <Section title="Tax Identification Numbers">
          <div className="wow-field-grid">
            {input("eori", "EORI / HMRC Number", {
              optional: true,
              hint: "Economic Operator Registration and Identification number for applicable destinations.",
            })}
            {input("ioss", "IOSS Number", {
              optional: true,
              hint: "EU Import One Stop Shop identifier. Enter the number supplied by your tax representative.",
            })}
            {input("taxId", "Tax ID", { optional: true })}
            {input("voec", "VOEC Code", {
              optional: true,
              hint: "Norway VAT on E-Commerce registration identifier.",
            })}
          </div>
        </Section>
      )}
      {section === "bank" && (
        <>
          <Notice>
            The account holder name should match your KYC. Saving submits
            details for manual review; no verification payment is initiated.
          </Notice>
          <Section title="Bank Account Details">
            <div className="wow-field-grid">
              {input("accountNumber", "Account Number", { type: "password" })}
              <Field label="Confirm Account Number">
                <input
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="Enter the same account number"
                />
              </Field>
              {select("accountType", "Account Type", ["Savings", "Current"])}
              {input("beneficiary", "Beneficiary Name")}
              {input("ifsc", "IFSC Code")}
              {input("bankName", "Bank Name")}
              {input("branchName", "Branch Name")}
            </div>
          </Section>
        </>
      )}
      {section === "kyc" && (
        <>
          {user?.isDemo && (
            <Notice>
              <p>
                Use placeholder documents to preview KYC. Do not upload real
                identity documents to this demo.
              </p>
              <button
                type="button"
                className="wow-secondary"
                disabled={sample.isPending}
                onClick={() => sample.mutate()}
              >
                {sample.isPending
                  ? "Preparing Sample Documents…"
                  : "Submit Sample KYC"}
              </button>
              <a
                className="wow-text-button"
                href="https://wowshipping-admin.onrender.com/demo"
                target="_blank"
                rel="noreferrer"
              >
                Open Demo Admin to Review
              </a>
            </Notice>
          )}
          {sample.error && <Notice error>{errorMessage(sample.error)}</Notice>}
          <nav className="wow-step-tabs" aria-label="KYC steps">
            <button
              type="button"
              aria-current={step === 1 ? "step" : undefined}
              onClick={() => setStep(1)}
            >
              Company details
            </button>
            <button
              type="button"
              aria-current={step === 2 ? "step" : undefined}
              onClick={() => setStep(2)}
            >
              Submission declaration
            </button>
          </nav>
          {step === 1 ? (
            <>
              <Section
                title="Company details"
                description="We require company details to process and review international shipping compliance."
              >
                <div className="wow-field-grid">
                  {select("organisationType", "Organisation Type", [
                    "Individual",
                    "Company",
                    "Trust or Foundation",
                    "Partnership",
                    "Sole Proprietor",
                  ])}
                  {input("companyName", "Company / Legal Name")}
                </div>
              </Section>
              <ExporterDetails form={form} update={update} />
              <Section title="Company Codes and Documents">
                <div className="wow-field-grid">
                  {input("iec", "IEC Code", {
                    optional: true,
                    hint: "10-character Import Export Code for applicable commercial exports.",
                  })}
                  {input("adCode", "AD Code", {
                    optional: true,
                    hint: "14-digit authorised dealer code. Required for CSB5 commercial shipments.",
                  })}
                </div>
                <DocumentUpload
                  kind="iec"
                  label="IEC Code Document"
                  documents={docs.data || []}
                />
                <DocumentUpload
                  kind="adCode"
                  label="AD Code Document"
                  documents={docs.data || []}
                />
              </Section>
              <Section title="KYC Documents">
                <div className="wow-field-grid">
                  {input("pan", "PAN Card Number", {
                    optional: form.organisationType === "Individual",
                  })}
                  {select("documentType", "Address / Identity Document", [
                    "PAN Card",
                    "Aadhaar",
                    "Passport",
                    "Voter ID",
                    "Driving Licence",
                    "Company Registration",
                    "GST Certificate",
                  ])}
                  {input("documentNumber", "Document Number")}
                </div>
                <DocumentUpload
                  kind="pan"
                  label="PAN Card"
                  documents={docs.data || []}
                />
                <DocumentUpload
                  kind="identity"
                  label="Address / Identity Document"
                  documents={docs.data || []}
                />
                <div className="wow-field-grid">
                  {input("aadhaar", "Aadhaar Card Number", {
                    optional: true,
                    type: "password",
                    hint: "Optional for this setup. Only supply when required for your selected shipping service. Documents are encrypted and restricted to your account and reviewers.",
                  })}
                </div>
                <DocumentUpload
                  kind="aadhaarFront"
                  label="Aadhaar Front (Optional)"
                  documents={docs.data || []}
                />
                <DocumentUpload
                  kind="aadhaarBack"
                  label="Aadhaar Back (Optional)"
                  documents={docs.data || []}
                />
                <DocumentUpload
                  kind="signature"
                  label="Signature / company stamp (where applicable)"
                  documents={docs.data || []}
                />
              </Section>
              <Section title="Identity, address and business evidence">
                {[
                  ["addressProof", "Legal / exporter address proof"],
                  [
                    "businessRegistration",
                    "Business registration (businesses)",
                  ],
                  [
                    "gstCertificate",
                    "GST registration (registered businesses)",
                  ],
                  ["authorisation", "Signed courier authorisation"],
                ].map(([kind, label]) => (
                  <DocumentUpload
                    key={kind}
                    kind={kind}
                    label={label}
                    documents={docs.data || []}
                  />
                ))}
              </Section>
              <button
                className="wow-primary"
                type="button"
                onClick={() => setStep(2)}
              >
                Next
              </button>
            </>
          ) : (
            <Section title="Review and submit">
              <p>
                Confirm that the information and documents supplied are
                accurate, belong to you or your organisation, and can be
                reviewed by WOW Shippings to assess your international shipping
                setup.
              </p>
              <p>
                Submitting does not book a shipment or accept a carrier
                contract. Carrier agreements and destination requirements are
                confirmed separately before shipping.
              </p>
              <label className="wow-check">
                <input
                  type="checkbox"
                  checked={!!form.termsAccepted}
                  onChange={(e) => update("termsAccepted", e.target.checked)}
                />
                I confirm the information and documents are accurate and
                authorise their review for my international shipping account.
              </label>
            </Section>
          )}
        </>
      )}
      {section === "documents" && (
        <>
          <Section
            title="International Documents"
            description="Upload the licences and supporting documents applicable to your products. Accepted: JPG, PNG, PDF; maximum 3 MB each, up to five per type."
          >
            {[
              "authorisation",
              "invoice",
              "packingList",
              "giftDeclaration",
              "sampleDeclaration",
              "lut",
              "bond",
              "certificateOfOrigin",
              "exportLicence",
              "msds",
              "batteryDeclaration",
              "foodCertificate",
              "prescription",
              "otherPermit",
              "MSD LICENSE",
              "FDA LICENSE",
              "NON DG LICENSE",
              "OTHER CARGOX LICENSE",
            ].map((kind) => (
              <DocumentUpload
                key={kind}
                kind={kind}
                label={
                  (
                    {
                      authorisation: "Courier authorisation",
                      invoice: "Invoice / pro-forma",
                      packingList: "Packing list",
                      giftDeclaration: "Gift declaration",
                      sampleDeclaration: "Sample declaration",
                      lut: "LUT",
                      bond: "Bond",
                      certificateOfOrigin: "Certificate of origin",
                      exportLicence: "Export licence",
                      msds: "MSDS / safety sheet",
                      batteryDeclaration: "Battery declaration",
                      foodCertificate: "Food certificate",
                      prescription: "Prescription / medical documentation",
                      otherPermit: "Other permit",
                    } as Record<string, string>
                  )[kind] || kind
                }
                documents={docs.data || []}
              />
            ))}
          </Section>
          <Notice>
            Documents are saved when uploaded and are accessible only to your
            account owner and authorised platform reviewers.
          </Notice>
        </>
      )}
      {save.error && <Notice error>{errorMessage(save.error)}</Notice>}
      {message && <Notice>{message}</Notice>}
      {!["carriers", "documents"].includes(section) && (
        <div className="wow-form-actions">
          {["kyc", "bank"].includes(section) && (
            <button
              type="button"
              className="wow-secondary"
              onClick={() => save.mutate(false)}
              disabled={save.isPending}
            >
              Save as Draft
            </button>
          )}
          <button
            type="button"
            className="wow-primary"
            disabled={save.isPending || (section === "kyc" && step !== 2)}
            onClick={() => save.mutate(["kyc", "bank"].includes(section))}
          >
            {save.isPending
              ? "Saving…"
              : ["kyc", "bank"].includes(section)
                ? "Submit for Review"
                : "Save"}
          </button>
        </div>
      )}
    </div>
  );
}
function DocumentUpload({
  kind,
  label,
  documents,
}: {
  kind: string;
  label: string;
  documents: any[];
}) {
  const qc = useQueryClient();
  const own = documents.filter((d) => d.kind === kind);
  const [downloadError, setDownloadError] = useState("");
  const upload = useMutation({
    mutationFn: async (file: File) => {
      if (file.size > 3 * 1024 * 1024)
        throw new Error("The file must be 3 MB or smaller");
      const body = new FormData();
      body.append("kind", kind);
      body.append("document", file);
      return api.post("/international/documents", body, {
        headers: { "Content-Type": "multipart/form-data" },
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["international-documents"] });
      qc.invalidateQueries({ queryKey: ["international-settings", "kyc"] });
    },
  });
  return (
    <div className="wow-upload-group">
      <h3>{label}</h3>
      <div className="wow-upload-list">
        {own.map((d) => (
          <button
            className="wow-document"
            type="button"
            key={d.id}
            onClick={() =>
              downloadInternationalDocument(d.id, d.name).catch((e) =>
                setDownloadError(errorMessage(e)),
              )
            }
          >
            <FileText size={20} />
            <span>
              {d.name}
              <small>{Math.ceil(d.size / 1024)} KB · Download</small>
            </span>
          </button>
        ))}
        {own.length < 5 && (
          <label className="wow-upload">
            <Upload size={23} />
            <strong>
              {upload.isPending ? "Uploading…" : "Upload Document"}
            </strong>
            <small>JPG, PNG, PDF · Max 3 MB</small>
            <input
              type="file"
              accept="image/jpeg,image/png,application/pdf"
              disabled={upload.isPending}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) upload.mutate(f);
                e.target.value = "";
              }}
            />
          </label>
        )}
      </div>
      {(upload.error || downloadError) && (
        <Notice error>{downloadError || errorMessage(upload.error)}</Notice>
      )}
    </div>
  );
}
