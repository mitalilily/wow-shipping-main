import { useState } from "react";
import { Link } from "react-router-dom";
import {
  SellerSelect,
  SellerTabs,
} from "@/components/dashboard/SellerControls";
export function DemoRateCard() {
  const [type, setType] = useState("Forward"),
    [gst, setGst] = useState(false),
    [courier, setCourier] = useState("Select Couriers"),
    [mode, setMode] = useState("Select Modes"),
    [weight, setWeight] = useState("Select Weights"),
    [sort, setSort] = useState("Courier Name (A-Z)");
  const list = ["Delhivery", "DTDC", "Blue Dart"]
    .flatMap((name, i) =>
      ["Surface", "Air"].map((service, j) => ({
        name,
        service,
        base: 45 + i * 12 + j * 20,
      })),
    )
    .filter(
      (c) =>
        (courier === "Select Couriers" || c.name === courier) &&
        (mode === "Select Modes" || c.service === mode),
    )
    .sort((a, b) =>
      sort === "Courier Name (Z-A)"
        ? b.name.localeCompare(a.name)
        : a.name.localeCompare(b.name),
    );
  const money = (n: number) =>
    `₹${(n * (gst ? 1.18 : 1) * (weight === "1 kg" ? 2 : 1) * (type === "Document" ? 0.8 : 1)).toFixed(2)}`;
  return (
    <>
      <nav className="wow-tabs">
        <Link aria-current="page" to="/tools/rate-card">
          Domestic
        </Link>
        <Link to="/tools/international-rate-calculator">International</Link>
      </nav>
      <div className="seller-rate-options">
        <SellerTabs
          tabs={["Forward", "Document"]}
          value={type}
          onChange={setType}
        />
        <label className="demo-checkbox">
          <span>Rates exclude GST</span>
          <input
            role="switch"
            type="checkbox"
            checked={gst}
            onChange={(e) => setGst(e.target.checked)}
          />
          Show incl. GST
        </label>
      </div>
      <p className="seller-count">Sample rates for demonstration</p>
      <div className="seller-filter-row">
        <SellerSelect
          label="Select Couriers"
          value={courier}
          options={["Select Couriers", "Delhivery", "DTDC", "Blue Dart"]}
          onChange={setCourier}
        />
        <SellerSelect
          label="Select Modes"
          value={mode}
          options={["Select Modes", "Surface", "Air"]}
          onChange={setMode}
        />
        <SellerSelect
          label="Select Weights"
          value={weight}
          options={["Select Weights", "0.5 kg", "1 kg"]}
          onChange={setWeight}
        />
        <div style={{ marginLeft: "auto" }}>
          <SellerSelect
            label="Sort by"
            value={sort}
            options={["Courier Name (A-Z)", "Courier Name (Z-A)"]}
            onChange={setSort}
          />
        </div>
      </div>
      <div className="demo-table-wrap">
        <table className="demo-table">
          <thead>
            <tr>
              <th>Couriers</th>
              <th>Mode</th>
              <th>Min. Weight</th>
              {[
                ["A", "Within City"],
                ["B", "Within State"],
                ["C", "Metro to Metro"],
                ["D", "Rest of India"],
                ["E", "Special Destination"],
              ].map(([zone, name]) => (
                <th key={zone}>
                  Zone {zone}
                  <small>{name}</small>
                  <small>Forward | RTO</small>
                </th>
              ))}
              <th>COD Charges | COD%</th>
              <th>Other Charges</th>
            </tr>
          </thead>
          <tbody>
            {list.map((c) => (
              <tr key={c.name + c.service}>
                <td>{c.name}</td>
                <td>{c.service}</td>
                <td>{weight === "Select Weights" ? "0.5 kg" : weight}</td>
                {[0, 10, 20, 40, 60].map((n) => (
                  <td key={n}>
                    {money(c.base + n)} | {money(c.base + n)}
                  </td>
                ))}
                <td>{money(35)} | 2%</td>
                <td>—</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="demo-description">
        All amounts are illustrative {gst ? "including" : "excluding"} GST. Live
        courier quotes and purchases are disabled.
      </p>
    </>
  );
}
