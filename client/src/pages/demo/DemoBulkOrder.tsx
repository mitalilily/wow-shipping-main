import { useState } from "react";
import { Link } from "react-router-dom";
import { Upload, Download } from "lucide-react";
export function DemoBulkOrder({
  create,
  template,
}: {
  create: (row: any) => Promise<any>;
  template: any;
}) {
  const [rows, setRows] = useState<any[]>([]),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const headers = [
    "name",
    "phone",
    "address",
    "city",
    "pincode",
    "product",
    "sku",
    "quantity",
    "amount",
    "weight",
    "length",
    "breadth",
    "height",
    "paymentMode",
    "courier",
  ];
  const download = () => {
    const blob = new Blob(
      [headers.join(",") + "\n" + headers.map((h) => template[h]).join(",")],
      { type: "text/csv" },
    );
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "WOW-sample-bulk-orders.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <div>
      <nav className="wow-tabs">
        <Link aria-current="page" to="/orders/create">
          Domestic Order
        </Link>
        <Link to="/international/orders/create">International Order</Link>
      </nav>
      <div className="seller-subtabs">
        <Link className="seller-button" to="/orders/create">
          Single Order
        </Link>
        <button className="active">Bulk Order</button>
      </div>
      <section className="demo-card" style={{ marginTop: 24 }}>
        <h3>Add Bulk Orders</h3>
        <p>
          Download the sample template, fill your order details and upload the
          file.
        </p>
        <button className="seller-button" onClick={download}>
          <Download size={16} />
          Download Template
        </button>
        <label className="seller-bulk-upload">
          <Upload size={32} />
          <strong>Upload CSV or Excel file</strong>
          <span>Up to 50 sample orders per upload</span>
          <input
            type="file"
            accept=".csv,.xlsx,.xls"
            aria-label="Upload bulk orders"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              try {
                const XLSX = await import("xlsx");
                const book = XLSX.read(await file.arrayBuffer());
                const records = XLSX.utils.sheet_to_json<any>(
                  book.Sheets[book.SheetNames[0]],
                  { defval: "" },
                );
                if (!records.length || records.length > 50)
                  throw new Error(
                    "Upload a file containing 1–50 sample orders.",
                  );
                const missing = headers.filter((h) => !(h in records[0]));
                if (missing.length)
                  throw new Error(`Missing columns: ${missing.join(", ")}`);
                setRows(records);
                setNotice(`${records.length} sample orders ready to import.`);
              } catch (err) {
                setRows([]);
                setNotice((err as Error).message);
              }
            }}
          />
        </label>
        {rows.length > 0 && (
          <div className="demo-table-wrap">
            <table className="demo-table">
              <thead>
                <tr>
                  {["Buyer", "Pincode", "Product", "Order Value"].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td>{r.name}</td>
                    <td>{r.pincode}</td>
                    <td>{r.product}</td>
                    <td>₹{r.amount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p role="status">{notice}</p>
        <button
          className="wow-primary"
          disabled={!rows.length || busy}
          onClick={async () => {
            setBusy(true);
            let done = 0;
            for (const r of rows) {
              const result = await create({
                ...template,
                ...r,
                phone: String(r.phone),
                pincode: String(r.pincode),
              });
              if (!result) break;
              done++;
            }
            setRows(rows.slice(done));
            setNotice(
              `${done} sample orders imported. Live courier booking is disabled.`,
            );
            setBusy(false);
          }}
        >
          Import {rows.length || ""} Sample Orders
        </button>
      </section>
    </div>
  );
}
