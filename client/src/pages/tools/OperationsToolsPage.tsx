import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { SellerDate, dateBounds } from "@/components/dashboard/SellerControls";
export function OperationsToolsPage() {
  const { user } = useAuth();
  const [period, setPeriod] = useState("Last 30 Days"),
    [range, setRange] = useState<[string, string]>(),
    [log, setLog] = useState("Bulk Order Import");
  const workspace = useQuery({
    queryKey: ["demo-workspace"],
    queryFn: async () => (await api.get("/demo/workspace")).data,
    enabled: !!user?.isDemo,
  });
  const download = (name: string, items: any[]) => {
    const keys = Object.keys(items[0] || {}),
      quote = (v: any) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
    const url = URL.createObjectURL(
      new Blob(
        [
          "\ufeff" +
            [
              keys.map(quote).join(","),
              ...items.map((row) =>
                keys.map((key) => quote(row[key])).join(","),
              ),
            ].join("\r\n"),
        ],
        { type: "text/csv" },
      ),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const [from, to] = dateBounds(period, range),
    orders = (workspace.data?.orders || []).filter(
      (o: any) =>
        o.createdAt.slice(0, 10) >= from && o.createdAt.slice(0, 10) <= to,
    ),
    logs = [
      "Bulk Order Import",
      "Bulk Courier Assign",
      "Bulk Pickup Schedule",
      "Bulk Invoice Download",
      "Bulk Label Download",
      "Bulk Manifest Download",
      "Bulk NDR Escalation",
      "Bulk Proof of Delivery",
      "Bulk Weight Discrepancy",
      "Bulk Order Data Download",
    ];
  return (
    <div>
      <div className="seller-page-heading">
        <h1>Bulk Activity Log</h1>
        <SellerDate value={period} onChange={setPeriod} onRange={setRange} />
      </div>
      <div className="demo-settings-layout" style={{ marginTop: 24 }}>
        <nav>
          <h3>ORDERS</h3>
          {logs.map((l) => (
            <button
              className={l === log ? "active" : ""}
              key={l}
              onClick={() => setLog(l)}
            >
              {l}
            </button>
          ))}
        </nav>
        <section className="demo-card seller-log-body">
          <h3>{log}</h3>
          <div className="demo-table-wrap">
            <table className="demo-table">
              <thead>
                <tr>
                  {[
                    "Start Time",
                    "End Time",
                    "Total Count",
                    "Success Count",
                    "Error Count",
                    "Action",
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {log === "Bulk Order Import" && orders.length > 0 && (
                  <tr>
                    <td>
                      {new Date(
                        orders[orders.length - 1].createdAt,
                      ).toLocaleString("en-IN")}
                    </td>
                    <td>
                      {new Date(orders[0].createdAt).toLocaleString("en-IN")}
                    </td>
                    <td>{orders.length}</td>
                    <td>{orders.length}</td>
                    <td>0</td>
                    <td>
                      <button
                        className="seller-button"
                        onClick={() =>
                          download(
                            "WOW-demo-import-log.csv",
                            orders.map((o: any) => ({
                              orderId: o.orderId,
                              status: o.status,
                              createdAt: o.createdAt,
                            })),
                          )
                        }
                      >
                        Download
                      </button>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {(log !== "Bulk Order Import" || orders.length === 0) && (
              <div className="seller-empty">
                <h3>{log === "Bulk Order Import" ? "No bulk import activity yet" : "No Data Found"}</h3>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
