import { useState } from "react";
import { Link } from "react-router-dom";
import { Package, IndianRupee, Truck } from "lucide-react";
import dayjs from "dayjs";
import { useDashboard } from "@/queries/useDashboard";
export function HomeSummary() {
  const today = dayjs().format("YYYY-MM-DD"),
    yesterday = dayjs().subtract(1, "day").format("YYYY-MM-DD");
  const current = useDashboard({ from: today, to: today }),
    previous = useDashboard({ from: yesterday, to: yesterday });
  const revenue = (data: typeof current.data) =>
    data
      ? (
          (data.paymentSplit?.prepaid.totalAmount || 0) +
          (data.paymentSplit?.cod.totalAmount || 0)
        ).toLocaleString("en-IN")
      : "—";
  return (
    <section className="seller-card">
      <h2>Summary</h2>
      <div className="seller-home-summary">
        <Link to="/orders">
          <Package />
          <div>
            <h3>Orders</h3>
            <div>
              <span>
                Today
                <strong>{current.data?.kpis.totalOrders.current ?? "—"}</strong>
              </span>
              <span>
                Yesterday
                <strong>
                  {previous.data?.kpis.totalOrders.current ?? "—"}
                </strong>
              </span>
            </div>
          </div>
        </Link>
        <Link to="/analytics">
          <IndianRupee />
          <div>
            <h3>Revenue</h3>
            <div>
              <span>
                Today<strong>{revenue(current.data)}</strong>
              </span>
              <span>
                Yesterday<strong>{revenue(previous.data)}</strong>
              </span>
            </div>
          </div>
        </Link>
      </div>
    </section>
  );
}
export function UpcomingPickups() {
  const [day, setDay] = useState("Today");
  return (
    <section className="seller-card">
      <div className="seller-section-heading">
        <h2>Upcoming Pickups</h2>
        <div className="seller-subtabs">
          {["Today", "Tomorrow"].map((d) => (
            <button
              className={d === day ? "active" : ""}
              key={d}
              onClick={() => setDay(d)}
            >
              {d}
            </button>
          ))}
        </div>
      </div>
      <div className="seller-pickup-documents">
        {["Labels", "Manifests", "Invoices"].map((d) => (
          <button className="seller-button" disabled key={d}>
            {d}
          </button>
        ))}
      </div>
      <div className="seller-empty">
        <Truck />
        <h3>No upcoming pickups</h3>
        <p>No pickups are scheduled for {day.toLowerCase()}.</p>
      </div>
    </section>
  );
}
