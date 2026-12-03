import { useState } from "react";
const groups = [
  {
    title: "Sold By (Billing Entity)",
    description:
      "Mandatory fields appear on every invoice — toggle the optional ones",
    required: ["Business Name", "Full Address", "State Code", "GSTIN"],
    optional: ["Phone Number", "Email Address", "Website"],
  },
  {
    title: "Shipping Address (Consignee)",
    description: "Choose what buyer info shows on the invoice",
    required: ["Buyer Name", "Delivery Address", "State & PIN Code"],
    optional: ["Customer Phone", "Customer Email"],
  },
  {
    title: "Invoice Details & Preferences",
    description: "Configure invoice numbering and which order metadata to show",
    required: ["Invoice Number", "Invoice Date"],
    optional: [
      "E-Way Bill No.",
      "Order No.",
      "Order Date",
      "Channel",
      "Shipped By",
      "AWB No.",
      "Payment Method",
      "Remarks",
    ],
  },
  {
    title: "Product Table & Charges",
    description: "Pick which columns show in the line items table",
    required: [
      "Product Name",
      "Quantity",
      "Unit Price",
      "Taxable Value",
      "Tax (IGST/CGST)",
      "Row Total",
    ],
    optional: ["HSN Code", "SKU", "Discount", "Net Amount in Words"],
  },
];
const initial = {
  format: "A4",
  prefix: "DEMO",
  series: "1",
  skuLimit: 20,
  productLimit: 80,
  cin: "",
  fields: Object.fromEntries(
    groups
      .flatMap((g) => g.optional)
      .map((k) => [k, !["Customer Email", "Discount"].includes(k)]),
  ),
  reverseCharge: true,
  branding: false,
};
export function DemoInvoicePreferences({
  values,
  onSave,
  profile,
}: {
  values: any;
  onSave: (v: any) => Promise<unknown>;
  profile: any;
}) {
  const [draft, setDraft] = useState<any>({
      ...initial,
      ...values,
      fields: { ...initial.fields, ...values?.fields },
    }),
    [editor, setEditor] = useState(false),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [signature, setSignature] = useState("");
  const save = async () => {
    setBusy(true);
    try {
      if (await onSave(draft)) {
        setEditor(false);
        setNotice("Invoice preferences saved.");
      }
    } finally {
      setBusy(false);
    }
  };
  const field = (key: string) => draft.fields[key] !== false;
  const input = (key: string, title: string, type = "text") => (
    <label className="wow-field">
      <span>{title}</span>
      <input
        type={type}
        min={type === "number" ? "1" : undefined}
        value={draft[key]}
        onChange={(e) =>
          setDraft({
            ...draft,
            [key]: type === "number" ? Number(e.target.value) : e.target.value,
          })
        }
      />
    </label>
  );
  const preview = (
    <div
      className={`seller-invoice-preview ${draft.format === "Thermal" ? "thermal" : ""}`}
      aria-label="Invoice Preview"
    >
      <header>
        <strong>
          {draft.branding
            ? "WOW SHIPPINGS"
            : profile.businessName || "WOW Demo Studio"}
        </strong>
        <h2>TAX INVOICE</h2>
        <small>SAMPLE DOCUMENT · NO PAYMENT</small>
      </header>
      <div className="seller-invoice-parties">
        <div>
          <b>SHIPPING ADDRESS:</b>
          <p>
            Alex Demo
            <br />
            24 Sample Avenue
            <br />
            Mumbai 400001
            <br />
            India
          </p>
          {field("Customer Phone") && <small>Ph: 9999999999</small>}
          {field("Customer Email") && <small>customer@example.invalid</small>}
        </div>
        <div>
          <b>SOLD BY:</b>
          <p>
            {profile.businessName || "WOW Demo Studio"}
            <br />
            Sample Business Park
            <br />
            New Delhi 110001
            <br />
            India
          </p>
          {field("Phone Number") && <small>Ph: 9999999999</small>}
          {field("Email Address") && <small>seller@example.invalid</small>}
        </div>
        <div>
          <b>INVOICE DETAILS:</b>
          <p>
            {draft.prefix}
            {String(draft.series).padStart(5, "0")}
          </p>
          {[
            "Order No.",
            "Order Date",
            "Channel",
            "Shipped By",
            "AWB No.",
            "Payment Method",
            "Remarks",
          ]
            .filter(field)
            .map((k) => (
              <small key={k}>
                {k}:{" "}
                {
                  (
                    {
                      "Order No.": "DEMO-001",
                      "Order Date": "01/12/2026",
                      Channel: "Custom",
                      "Shipped By": "Delhivery",
                      "AWB No.": "DEMO-DOM-830101",
                      "Payment Method": "Prepaid",
                      Remarks: "Sample order",
                    } as Record<string, string>
                  )[k]
                }
              </small>
            ))}
        </div>
      </div>
      <table>
        <thead>
          <tr>
            {[
              "S.NO.",
              "PRODUCT NAME",
              ...(field("HSN Code") ? ["HSN"] : []),
              "QTY",
              "UNIT PRICE",
              "TAXABLE VALUE",
              "TOTAL",
            ].map((k) => (
              <th key={k}>{k}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>1</td>
            <td>
              {"Cotton T-shirt (Blue, Size M)".slice(0, draft.productLimit)}
              {field("SKU") && (
                <small>{"WOW-SKU-101".slice(0, draft.skuLimit)}</small>
              )}
            </td>
            {field("HSN Code") && <td>6109</td>}
            <td>2</td>
            <td>₹500</td>
            <td>₹847.46</td>
            <td>₹1,000</td>
          </tr>
        </tbody>
      </table>
      <div className="seller-invoice-total">
        <strong>NET TOTAL ₹1,000.00</strong>
        {field("Net Amount in Words") && <p>One Thousand Rupees Only</p>}
      </div>
      {draft.reverseCharge && (
        <p>Whether tax is payable under reverse charge – No</p>
      )}
      <footer>
        {signature && <img src={signature} alt="Sample authorised signature" />}
        <b>Authorised Signature</b>
      </footer>
    </div>
  );
  return (
    <div className="seller-invoice-settings">
      {editor ? (
        <>
          <div className="seller-section-heading">
            <h2>
              <button
                className="seller-back-button"
                type="button"
                onClick={() => setEditor(false)}
              >
                ←
              </button>{" "}
              Edit Invoice{" "}
              <small>
                {draft.format === "A4" ? "CLASSIC A4" : "THERMAL RECEIPT"}
              </small>
            </h2>
            <label>
              <input
                type="checkbox"
                checked={draft.branding}
                onChange={(e) =>
                  setDraft({ ...draft, branding: e.target.checked })
                }
              />{" "}
              Use WOW Branding
            </label>
          </div>
          <div className="seller-invoice-editor">
            <div>
              <section>
                <h3>Branding</h3>
                <p>Choose how your branding appears on the invoice</p>
                <div className="wow-field-grid">
                  <label className="wow-field">
                    <span>Brand Name</span>
                    <input
                      disabled
                      value={
                        profile.brandName ||
                        profile.businessName ||
                        "WOW Demo Studio"
                      }
                    />
                  </label>
                  <label className="wow-field">
                    <span>Company Name</span>
                    <input
                      disabled
                      value={profile.businessName || "WOW Demo Studio"}
                    />
                  </label>
                </div>
              </section>
              {groups.map((g) => (
                <section key={g.title}>
                  <h3>{g.title}</h3>
                  <p>{g.description}</p>
                  {g.title.startsWith("Invoice Details") && (
                    <div className="wow-field-grid">
                      {input("prefix", "Invoice Prefix")}
                      {input("series", "Starting Series Number")}
                    </div>
                  )}
                  <div className="seller-invoice-checks">
                    {[...g.required, ...g.optional].map((k) => (
                      <label key={k}>
                        <input
                          type="checkbox"
                          disabled={g.required.includes(k)}
                          checked={g.required.includes(k) || field(k)}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              fields: {
                                ...draft.fields,
                                [k]: e.target.checked,
                              },
                            })
                          }
                        />
                        {k}
                      </label>
                    ))}
                  </div>
                  {g.title.startsWith("Sold By") &&
                    input("cin", "CIN Number (optional)")}
                  {g.title.startsWith("Product") && (
                    <div className="wow-field-grid">
                      {input("skuLimit", "Trim SKU Upto", "number")}
                      {input(
                        "productLimit",
                        "Trim Product Name Upto",
                        "number",
                      )}
                    </div>
                  )}
                </section>
              ))}
              <section>
                <h3>Footer</h3>
                <p>Signature, declarations and legal text</p>
                <label>
                  <input
                    type="checkbox"
                    checked={draft.reverseCharge}
                    onChange={(e) =>
                      setDraft({ ...draft, reverseCharge: e.target.checked })
                    }
                  />{" "}
                  Reverse Charge Declaration
                </label>
                <label className="wow-field">
                  <span>Authorised Signature (Optional)</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg"
                    aria-label="Authorised Signature"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      if (file.size > 100000) {
                        setNotice("Choose a sample signature under 100 KB.");
                        return;
                      }
                      const reader = new FileReader();
                      reader.onload = () => setSignature(String(reader.result));
                      reader.readAsDataURL(file);
                    }}
                  />
                </label>
              </section>
            </div>
            <aside>
              <h3>Invoice Preview</h3>
              {preview}
            </aside>
          </div>
          <div className="seller-invoice-editor-footer">
            <button
              type="button"
              className="wow-secondary"
              onClick={() => setEditor(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="wow-primary"
              disabled={busy}
              onClick={save}
            >
              Save Changes
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="seller-section-heading">
            <div>
              <h2>Invoice Preferences</h2>
              <p>
                Configure your invoices according to your preferences. Pick the
                format that matches your packaging workflow, then customise
                fields, columns and branding.
              </p>
            </div>
            <button
              type="button"
              className="wow-primary"
              disabled={busy}
              onClick={save}
            >
              Save
            </button>
          </div>
          <section>
            <h3>Invoice Type</h3>
            <p>Select the preferred invoice format and apply changes</p>
            <div className="seller-invoice-formats">
              {[
                [
                  "A4",
                  "Classic A4 Invoice",
                  "Full-page tax invoice for desktop laser & inkjet printers. Ideal for standard box packaging.",
                ],
                [
                  "Thermal",
                  "Thermal Receipt",
                  "Compact 3-inch invoice for thermal label printers. Pairs with your shipping label workflow.",
                ],
              ].map(([format, title, description]) => (
                <article
                  key={format}
                  className={draft.format === format ? "selected" : ""}
                >
                  <label>
                    <input
                      type="radio"
                      name="invoiceFormat"
                      checked={draft.format === format}
                      onChange={() => setDraft({ ...draft, format })}
                    />
                    <strong>{title}</strong>
                    <small>{format === "A4" ? "A4" : '3"'}</small>
                  </label>
                  <p>{description}</p>
                  <button
                    type="button"
                    className="seller-button"
                    onClick={() => {
                      setDraft({ ...draft, format });
                      setEditor(true);
                    }}
                  >
                    Edit
                  </button>
                </article>
              ))}
            </div>
          </section>
          <h3>Invoice Preview</h3>
          {preview}
        </>
      )}
      {notice && <p role="status">{notice}</p>}
    </div>
  );
}
