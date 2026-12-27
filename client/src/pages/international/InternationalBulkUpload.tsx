import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import * as XLSX from "xlsx";

const columns = ["orderId", "shipmentType", "purpose", "customsRoute", "country", "postalCode", "state", "city", "address1", "address2", "name", "phone", "email", "company", "orderDate", "invoiceNumber", "invoiceDate", "invoiceType", "currency", "dutyPayer", "weightKg", "lengthCm", "breadthCm", "heightCm", "productName", "productDescription", "hsn", "unitPrice", "quantity", "originCountry", "unit", "documentDescription", "otherPurpose", "otherRoute", "recipientType", "importerName", "importerTaxType", "importerTaxId", "dutyPayerReference", "igst", "incoterm", "lutReference", "lutExpiry", "ecommercePlatform", "marketplaceOrderId", "restrictedDetails", "nonSaleDeclaration", "noCommercialValue", "customsDeclaration", "exporterConfirmed", "ecommerce", "restrictedGoods", "containsBattery", "containsLiquid", "containsFood", "containsMedicine", "documentIds", "packagesJson", "productsJson", "courierSettingsJson"];
export default function InternationalBulkUpload({ admin = false, embedded = false }: { admin?: boolean; embedded?: boolean }) {
  const qc = useQueryClient();
  const [sellerId, setSellerId] = useState("");
  const [pickup, setPickup] = useState("");
  const courier = "";
  const [rows, setRows] = useState<any[]>([]);
  const [batchId, setBatchId] = useState("");
  const [error, setError] = useState("");
  const sellers = useQuery({ queryKey: ["bulk-int-sellers"], enabled: admin, queryFn: async () => (await api.get("/users", { params: { limit: 500, isActive: "true" } })).data.users });
  const pickups = useQuery({ queryKey: ["bulk-int-pickups", admin, sellerId], enabled: !admin || !!sellerId, queryFn: async () => (await api.get(admin ? `/users/${sellerId}/pickup-addresses` : "/pickup-addresses")).data.addresses });
  const preview = useMutation({ mutationFn: async (input: any[]) => (await api.post("/international/orders/bulk/preview", { rows: input, courierId: courier, ...(admin ? { sellerId } : {}) })).data });
  const upload = useMutation({ mutationFn: async () => (await api.post("/international/orders/bulk", { batchId, courierId: courier, rows: preview.data.rows.filter((r: any) => !r.error).map((r: any) => r.data), ...(admin ? { sellerId } : {}) })).data,
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["international-orders"] }); qc.invalidateQueries({ queryKey: ["international-order-table"] }); qc.invalidateQueries({ queryKey: ["/international"] }); } });
  const reset = () => { setRows([]); setError(""); preview.reset(); upload.reset(); setBatchId(""); };
  function template(csv=false) {
    const wb = XLSX.utils.book_new();
    const example: Record<string, string> = { orderId: "EXAMPLE-REPLACE-ME", shipmentType: "goods", purpose: "Commercial", customsRoute: "CSB-V", country: "AU", postalCode: "2000", state: "NSW", city: "Sydney", address1: "Example address", name: "Example recipient", phone: "+61000000000", email: "example@example.invalid", currency: "INR", weightKg: "0.5", lengthCm: "10", breadthCm: "10", heightCm: "10", productName: "Example item", unitPrice: "1000", quantity: "1", originCountry: "IN", unit: "PCS" };
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(csv ? [columns, columns.map(key => example[key] || "")] : [columns]), "International orders");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ["Field", "Instructions"], ["Limits", "Up to 100 orders per upload. Select the pickup above; choose couriers after checking live rates."],
      ["shipmentType", "documents or goods"], ["purpose", "Gift, Sample, Commercial or Other"], ["customsRoute", "CSB-III, CSB-IV, CSB-V or Other"],
      ["country", "Two-letter ISO country code outside India"], ["Dates", "YYYY-MM-DD"], ["HSN", "8 digits; format the cell as text to preserve leading zeros"],
      ["Simple packages/products", "Use weightKg/dimensions and the product columns for one package and one product."],
      ["packagesJson", 'Optional array for multiple packages: [{"weight":1,"length":20,"breadth":15,"height":10}]'],
      ["productsJson", "Optional complete product array for multiple invoice lines, including originCountry, unit and box."],
      ["courierSettingsJson", "Optional saved courier filing values. Do not include API credentials."],
      ["documentIds", "Optional comma-separated IDs of your already uploaded documents."],
      ["Declaration / special-goods flags", "Only enter TRUE / YES / 1 when the statement is correct. Blank remains false; no declaration is assumed."],
      ["igst", "A = not applicable, B = LUT/bond, C = IGST paid. Include LUT details where applicable."],
      ["incoterm", "Agreed delivery terms, for example DAP or DDP."],
      ["Result", "Import creates drafts only. Open each draft to confirm declarations, complete documents, fetch rates and book. No wallet charge on import."],
    ]), "Instructions");
    XLSX.writeFile(wb,csv?"WOW-international-orders.csv":"WOW-international-orders.xlsx");
  }
  async function fileSelected(file?: File) {
    reset(); if (!file) return;
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error("Choose a file smaller than 5 MB.");
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", sheetRows: 102 });
      const input = XLSX.utils.sheet_to_json<any>(workbook.Sheets[workbook.SheetNames[0]], { defval: "", raw: false });
      if (!input.length || input.length > 100) throw new Error("Upload between 1 and 100 rows.");
      const parse = (value: any, fallback: any) => value ? JSON.parse(String(value)) : fallback;
      const mapped = input.map((r: any, index: number) => {
        try {
          const settings = parse(r.courierSettingsJson, {});
          return { ...Object.fromEntries(["orderId", "shipmentType", "customsRoute", "country", "postalCode", "state", "city", "address1", "address2", "name", "phone", "email", "company", "orderDate", "invoiceNumber", "invoiceDate", "invoiceType", "dutyPayer", "documentDescription", "otherPurpose", "otherRoute", "recipientType", "importerName", "importerTaxType", "importerTaxId", "dutyPayerReference", "lutReference", "lutExpiry", "ecommercePlatform", "marketplaceOrderId", "restrictedDetails"].map(k => [k, String(r[k] || "").trim()])),
            complianceVersion: 2,  pickupAddressId: pickup,
            preferences: { purpose: String(r.purpose || ""), currency: String(r.currency || "INR"), igst: String(r.igst || "A"), incoterm: String(r.incoterm || "DAP") },
            ...Object.fromEntries(["nonSaleDeclaration", "noCommercialValue", "customsDeclaration", "exporterConfirmed", "ecommerce", "restrictedGoods", "containsBattery", "containsLiquid", "containsFood", "containsMedicine"].map(k => [k, /^(true|yes|1)$/i.test(String(r[k] || "").trim())])),
            documentIds: String(r.documentIds || "").split(",").map(v => v.trim()).filter(Boolean),
            packages: parse(r.packagesJson, [{ weight: r.weightKg, length: r.lengthCm, breadth: r.breadthCm, height: r.heightCm }]),
            products: parse(r.productsJson, r.shipmentType === "documents" ? [] : [{ name: r.productName, description: r.productDescription, hsn: String(r.hsn || ""), price: r.unitPrice, quantity: r.quantity, originCountry: r.originCountry, unit: r.unit, box: 1 }]),
            courierSettings: settings,
          };
        } catch { throw new Error(`Spreadsheet row ${index + 2}: correct the JSON columns.`); }
      });
      setRows(mapped); setBatchId(crypto.randomUUID());
    } catch (e) { setError((e as Error).message); }
  }
  const apiError = (preview.error || upload.error) as any;
  const valid = preview.data?.rows.filter((r: any) => !r.error) || [];
  return <div className="wow-international wow-upload-wizard">{!embedded && <><h1>International bulk upload</h1>
    <nav className="wow-tabs" aria-label="Upload type"><Link to={admin ? "/orders/bulk-create" : "/orders/bulk-upload"}>Domestic</Link><Link aria-current="page" to={admin ? "/international/bulk-upload" : "/international/orders/bulk-upload"}>International</Link></nav></>}
    <p className="wow-description">Upload up to 100 international orders. Each valid row becomes a draft for review before booking. Use shipmentType: documents or goods; purpose: Gift, Sample, Commercial or Other; customsRoute: CSB-III, CSB-IV, CSB-V or Other. Replace the fictional example in Sample CSV before importing.</p>
    <div className="wow-upload-steps"><span><b>1</b> Choose pickup</span><span><b>2</b> Validate rows</span><span><b>3</b> Review and import</span></div>
    <section className="wow-section"><h2>1. Choose pickup location</h2><div className="wow-field-grid">
      {admin && <label className="wow-field"><span>Seller</span><select value={sellerId} onChange={e => { setSellerId(e.target.value); setPickup(""); reset(); }}><option value="">Select seller</option>{sellers.data?.map((s: any) => <option key={s.id} value={s.id}>{s.businessName || s.name || s.email}</option>)}</select></label>}
      <label className="wow-field"><span>Pickup address</span><select value={pickup} onChange={e => { setPickup(e.target.value); reset(); }}><option value="">Select pickup</option>{pickups.data?.filter((p: any) => p.isActive).map((p: any) => <option key={p.id} value={p.id}>{p.nickname || p.contactName} · {p.city} {p.pincode}</option>)}</select></label>
      <p className="wow-description">Couriers are selected after import, once destination availability and live plan prices have been checked.</p>
    </div><p className="wow-description">Imports create drafts. Complete any missing customs fields and confirm declarations before booking; no shipment is purchased by uploading.</p></section>
    <section className="wow-section"><div className="wow-row"><h2>Upload and preview</h2><div className="wow-form-actions"><button className="wow-secondary" type="button" onClick={()=>template()}>Download XLSX template</button><button type="button" className="wow-secondary" onClick={()=>template(true)}>Sample CSV</button></div></div><label className="wow-upload-dropzone"><strong>Drop your Excel or CSV file here</strong><span>Accepts .xlsx or .csv · up to 100 orders</span><input type="file" accept=".xlsx,.csv" disabled={!pickup || upload.isPending} onChange={e => void fileSelected(e.target.files?.[0])} /></label><div className="wow-form-actions"><button type="button" className="wow-primary" disabled={!rows.length || preview.isPending || upload.isPending} onClick={() => preview.mutate(rows)}>{preview.isPending ? "Checking rows…" : "Validate rows"}</button></div>
      {(error || apiError || pickups.error || sellers.error) && <div className="wow-notice wow-error" role="alert">{error || apiError?.response?.data?.error || apiError?.message || "Unable to load upload options."}</div>}
      {preview.data && <><p>{valid.length} valid · {preview.data.rows.length - valid.length} need correction</p><div className="wow-table-scroll"><table className="wow-table"><thead><tr><th>Spreadsheet row</th><th>Order reference</th><th>Recipient</th><th>Result</th></tr></thead><tbody>{preview.data.rows.map((r: any) => <tr key={r.row}><td>{r.row}</td><td>{r.data?.orderId || "—"}</td><td>{r.data?.name || "—"}</td><td>{r.error || "Ready to import as draft"}</td></tr>)}</tbody></table></div>
        <button className="wow-primary" type="button" disabled={!valid.length || upload.isPending || !!upload.data} onClick={() => upload.mutate()}>{upload.isPending ? "Importing…" : `Import ${valid.length} valid drafts`}</button></>}
      {upload.data && <div className="wow-notice" role="status">Imported {upload.data.orders.length} international drafts. <Link to={admin ? "/orders/international" : "/international/orders"}>Open International Orders</Link></div>}
    </section>
  </div>;
}
