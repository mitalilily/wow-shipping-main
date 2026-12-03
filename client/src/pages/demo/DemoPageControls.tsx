import { useState, type ReactNode } from "react";
import { supportCategories } from "./supportCategories";
import {
  MetricStrip,
  SellerDate,
  SellerSelect,
  SellerTabs,
  SellerFilters,
  SellerCheckFilter,
} from "@/components/dashboard/SellerControls";
export type ViewFilters = {
  stage: string;
  period: string;
  custom?: [string, string];
  courier: string;
  payment: string;
  status: string;
  zone: string;
  reasons?: string[];
  inputRequired?: string;
  criticalRequired?: string;
  shipmentType?: string;
  channel?: string;
  sort?: string;
  subcategory?: string;
  raisedBy?: string;
};
export const initialView: ViewFilters = {
  stage: "All",
  period: "Last 30 Days",
  courier: "All Couriers",
  payment: "Payment Mode",
  status: "All Statuses",
  zone: "All Zones",
};
export function stageMatches(stage: string, item: any): boolean {
  const s = item.status;
  const statuses: Record<string, string[]> = {
    New: ["draft"],
    "Ready To Ship": ["ready"],
    "Pickups & Manifests": ["picked_up"],
    "In Transit": ["in_transit", "out_for_delivery"],
    Delivered: ["delivered"],
    RTO: ["rto", "rto_initiated", "rto_delivered"],
    "Unsuccessful Deliveries": ["ndr"],
    "New Discrepancies": ["open"],
    "Discrepancies Auto Accepted": ["accepted"],
    "Request Raised": ["pending"],
    "Request Accepted": ["approved"],
    "Request Rejected": ["rejected"],
    "Weight Defreeze": ["defrozen"],
    Open: ["open", "in_progress"],
    "Awaiting Response": ["waiting"],
    Closed: ["resolved", "closed"],
    "COD Remitted": ["remitted"],
    "Upcoming COD": ["pending"],
    "New Orders": ["draft", "ready"],
  };
  if (
    stage === "Cashbacks" ||
    stage === "Debit Note" ||
    stage === "Credit Note" ||
    stage === "Duplicate Orders" ||
    stage === "On Hold" ||
    stage === "Suggested Weight Freeze" ||
    stage === "Not Requested"
  )
    return false;
  if (stage === "Recharge History") return item.type === "credit";
  return !statuses[stage] || statuses[stage].includes(s);
}
export function DemoPageControls({
  path,
  state,
  view,
  setView,
  onReset,
  onRange,
  extra,
  beforeFilters,
  beforeTabs,
}: {
  path: string;
  state: any;
  view: ViewFilters;
  setView: (v: ViewFilters) => void;
  onReset: () => void;
  onRange: (v: [string, string]) => void;
  extra?: ReactNode;
  beforeFilters?: ReactNode;
  beforeTabs?: ReactNode;
}) {
  const orders = state.orders as any[];
  const [pending, setPending] = useState(view);
  const sum = (items: any[]) =>
    items.reduce((n, r) => n + Number(r.amount || 0), 0);
  const money = (n: number) =>
    `₹ ${n.toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;
  let tabs: string[] = [],
    metrics: [string, ReactNode][] = [],
    overview = false;
  if (path.startsWith("/orders"))
    tabs = [
      "New",
      "Ready To Ship",
      "Pickups & Manifests",
      "In Transit",
      "Delivered",
      "RTO",
      "All",
    ];
  else if (path.includes("/ndr")) {
    tabs = ["Unsuccessful Deliveries", "Delivered", "RTO"];
    metrics = [
      [
        "Revenue Lost due to RTO",
        money(sum(orders.filter((o) => o.status.startsWith("rto")))),
      ],
      [
        "Failed Deliveries Cost",
        money(orders.filter((o) => o.status === "ndr").length * 85),
      ],
      [
        "Preventable Revenue Loss",
        money(sum(orders.filter((o) => o.status === "ndr"))),
      ],
    ];
  } else if (path.includes("discrepanc")) {
    overview = true;
    tabs = [
      "New Discrepancies",
      "Discrepancies Auto Accepted",
      "All Discrepancies",
      "Product Level Weight Intelligence",
    ];
    metrics = [
      [
        "New Weight Discrepancies",
        state.discrepancies.filter((d: any) => d.status === "open").length,
      ],
      [
        "Discrepancies Accepted",
        state.discrepancies.filter((d: any) => d.status === "accepted").length,
      ],
      ["Disputes Accepted by Courier", 0],
      ["Disputes Rejected by Courier", 0],
      [
        "Disputes Pending Resolution",
        state.discrepancies.filter((d: any) => d.status === "under_review")
          .length,
      ],
    ];
  } else if (path.includes("freeze")) {
    overview = true;
    tabs = [
      "Suggested Weight Freeze",
      "Not Requested",
      "Request Raised",
      "Request Accepted",
      "Request Rejected",
      "Weight Defreeze",
      "All",
    ];
    metrics = tabs
      .slice(0, 6)
      .map((t) => [
        t,
        state.freezes.filter((f: any) => stageMatches(t, f)).length,
      ]);
  } else if (path === "/wallet") {
    tabs = ["Recharge History", "Cashbacks", "Passbook", "Ledger"];
    metrics = [
      ["Current Usable Balance", money(state.balance)],
      ["Balance On Hold", money(0)],
      [
        "Last Successful Recharge",
        money(
          state.transactions.find((t: any) => t.type === "credit")?.amount || 0,
        ),
      ],
      [
        "Total Recharge Amount",
        money(sum(state.transactions.filter((t: any) => t.type === "credit"))),
      ],
      ["Total Cashback Credit", money(0)],
      [
        "Amount Debited",
        money(-sum(state.transactions.filter((t: any) => t.type === "debit"))),
      ],
    ];
  } else if (path === "/cod-remittance") {
    tabs = ["COD Remitted", "Upcoming COD"];
    metrics = [
      [
        "Last COD Remitted",
        money(
          state.remittances.find((r: any) => r.status === "remitted")?.amount ||
            0,
        ),
      ],
      ["Remittance Initiated", money(0)],
      [
        "COD to be Remitted",
        money(
          sum(state.remittances.filter((r: any) => r.status === "pending")),
        ),
      ],
      [
        "Total COD Remitted",
        money(
          sum(state.remittances.filter((r: any) => r.status === "remitted")),
        ),
      ],
      ["Total Deductions from COD", money(0)],
      ["Pending RTO Adjustment", money(0)],
    ];
  } else if (path === "/billings") {
    tabs = ["Invoices", "Debit Note", "Credit Note"];
    metrics = [
      ["Invoice Amount Generated", money(sum(state.invoices))],
      [
        "Invoice Amount Paid",
        money(sum(state.invoices.filter((r: any) => r.status === "paid"))),
      ],
      [
        "Invoice Amount Due",
        money(sum(state.invoices.filter((r: any) => r.status === "unpaid"))),
      ],
      ["Credit Note Generated", money(0)],
      ["Unbilled Credit Note", money(0)],
      ["Debit Note Generated", money(0)],
    ];
  } else if (path.startsWith("/support")) {
    overview = true;
    tabs = ["Open", "Awaiting Response", "Closed"];
    metrics = [
      [
        "Open Ticket",
        state.tickets.filter((t: any) => t.status === "open").length,
      ],
      [
        "Work in Progress Ticket",
        state.tickets.filter((t: any) => t.status === "in_progress").length,
      ],
      [
        "Tickets on response awaited from you",
        state.tickets.filter((t: any) => t.status === "waiting").length,
      ],
      [
        "Ticket resolved within SLA",
        state.tickets.filter((t: any) => t.status === "resolved").length,
      ],
      ["Overdue Ticket", 0],
      ["Tickets due to be resolved today", 0],
      ["Avg Resolution time", "0h 0m"],
    ];
  } else if (path === "/reports")
    tabs = ["Download Reports", "Scheduled Reports"];
  else return null;
  return (
    <>
      {metrics.length > 0 &&
        (overview ? (
          <section className="seller-page-overview">
            <div className="seller-overview-header">
              <h2>
                {path.startsWith("/support")
                  ? "Overview (Last 30 Days)"
                  : "Overview"}
              </h2>
              {path.includes("discrepanc") && (
                <SellerDate
                  value={view.period}
                  onChange={(period) => setView({ ...view, period })}
                  onRange={onRange}
                />
              )}
            </div>
            <MetricStrip items={metrics} />
          </section>
        ) : (
          <MetricStrip items={metrics} />
        ))}
      {beforeTabs}
      <SellerTabs
        tabs={tabs}
        value={view.stage}
        onChange={(stage) => setView({ ...view, stage })}
      />
      {beforeFilters}
      <div className="seller-filter-row seller-operational-tabs">
        {path.includes("discrepanc") && (
          <SellerSelect
            label="Shipment type"
            value={view.shipmentType || "Domestic"}
            options={["Domestic", "International"]}
            onChange={(shipmentType) => setView({ ...view, shipmentType })}
          />
        )}
        <SellerDate
          value={view.period}
          onChange={(period) => setView({ ...view, period })}
          onRange={onRange}
        />
        {path.includes("/ndr") && (
          <>
            <SellerCheckFilter
              label="Select Reasons"
              value={view.reasons || []}
              onChange={(reasons) => setView({ ...view, reasons })}
              options={[
                "Auto Reattempt",
                "COD Not Ready",
                "Consignee Uncontactable",
                "Customer Asked For Future Delivery",
                "Customer Asked For Self Collect",
                "Customer did not show ID card",
                "Customer Not Available",
                "Customer Refused",
                "Customer Requested Open Delivery",
                "Entry Restricted Area",
                "Office/Residence Closed",
                "Out of Delivery Area",
                "Others",
                "Payment/Qty/Bill Dispute",
                "Reattempt Next Day",
                "Wrong Address",
                "COVID - Access Restricted",
                "Customer Refused - OTP Verified",
                "Customer Refused - IVR Verified",
                "Delivery Not Attempted",
                "Doubtful order",
              ]}
            />
            <SellerSelect
              label="Select Input Required"
              value={view.inputRequired || "Select Input Required"}
              options={["Select Input Required", "Yes", "No"]}
              onChange={(inputRequired) => setView({ ...view, inputRequired })}
            />
            <SellerSelect
              label="Select Critical Action Required"
              value={view.criticalRequired || "Select Critical Action Required"}
              options={["Select Critical Action Required", "Yes", "No"]}
              onChange={(criticalRequired) =>
                setView({ ...view, criticalRequired })
              }
            />
          </>
        )}
        {path.includes("discrepanc") && (
          <SellerSelect
            label="Discrepancy status"
            value={view.status}
            options={[
              { label: "All Statuses", value: "All Statuses" },
              { label: "New Discrepancy", value: "open" },
              { label: "Discrepancy Accepted", value: "accepted" },
              { label: "Dispute Raised", value: "under_review" },
            ]}
            onChange={(status) => setView({ ...view, status })}
          />
        )}
        {path.includes("freeze") && (
          <>
            <SellerSelect
              label="Sort by"
              value={view.sort || "Oldest First"}
              options={["Oldest First", "Newest First"]}
              onChange={(sort) => setView({ ...view, sort })}
            />
            <SellerSelect
              label="Channel"
              value={view.channel || "All Channels"}
              options={["All Channels", "Custom"]}
              onChange={(channel) => setView({ ...view, channel })}
            />
          </>
        )}
        {path.startsWith("/support") && (
          <>
            <SellerSelect
              label="Choose Subcategory"
              value={view.subcategory || "Choose Subcategory"}
              options={[
                "Choose Subcategory",
                ...new Set(Object.values(supportCategories).flat()),
                "Pickup",
              ]}
              onChange={(subcategory) => setView({ ...view, subcategory })}
            />
            <SellerSelect
              label="Select Status"
              value={
                view.status === "All Statuses" ? "Select Status" : view.status
              }
              options={[
                { label: "Select Status", value: "All Statuses" },
                { label: "Open", value: "open" },
                { label: "Work In Progress", value: "in_progress" },
              ]}
              onChange={(status) => setView({ ...view, status })}
            />
            <SellerSelect
              label="Raised By"
              value={view.raisedBy || "Raised By"}
              options={["Raised By", "All", "Buyer", "Seller"]}
              onChange={(raisedBy) => setView({ ...view, raisedBy })}
            />
            <SellerSelect
              label="Sort By"
              value={view.sort || "Most Recently Created"}
              options={["Most Recently Updated", "Most Recently Created"]}
              onChange={(sort) => setView({ ...view, sort })}
            />
          </>
        )}
        {(path === "/wallet" ||
          path === "/billings" ||
          path === "/cod-remittance") && (
          <SellerSelect
            label="Status"
            value={view.status}
            options={
              path === "/wallet"
                ? [
                    { label: "Status", value: "All Statuses" },
                    { label: "Failed", value: "failed" },
                    { label: "Successful", value: "successful" },
                  ]
                : [
                    "All Statuses",
                    ...(path === "/billings"
                      ? ["paid", "unpaid"]
                      : ["remitted", "pending"]),
                  ]
            }
            onChange={(status) => setView({ ...view, status })}
          />
        )}
        {(path.startsWith("/orders") ||
          path.includes("/ndr") ||
          path.includes("discrepanc") ||
          path.includes("freeze")) && (
          <SellerFilters
            onOpen={() => setPending(view)}
            onApply={() =>
              setView({
                ...view,
                courier: pending.courier,
                payment: pending.payment,
                status: pending.status,
              })
            }
            count={
              Number(view.courier !== "All Couriers") +
              Number(view.payment !== "Payment Mode")
            }
            onReset={() => {
              setPending({ ...initialView, stage: view.stage });
              onReset();
            }}
          >
            <label>
              Couriers
              <SellerSelect
                label="Couriers"
                value={pending.courier}
                options={["All Couriers", "Delhivery", "DTDC", "Blue Dart"]}
                onChange={(courier) => setPending({ ...pending, courier })}
              />
            </label>
            <label>
              Payment Mode
              <SellerSelect
                label="Payment Mode"
                value={pending.payment}
                options={["Payment Mode", "Prepaid", "COD"]}
                onChange={(payment) => setPending({ ...pending, payment })}
              />
            </label>
            {path.startsWith("/orders") && (
              <label>
                Status
                <SellerSelect
                  label="Order Status"
                  value={pending.status}
                  options={[
                    "All Statuses",
                    "draft",
                    "ready",
                    "picked_up",
                    "in_transit",
                    "out_for_delivery",
                    "delivered",
                    "ndr",
                    "cancelled",
                  ]}
                  onChange={(status) => setPending({ ...pending, status })}
                />
              </label>
            )}
          </SellerFilters>
        )}
        {path === "/wallet" && (
          <SellerSelect
            label="Transaction payment mode"
            value={view.payment}
            options={["Payment Mode", "Sample Credits"]}
            onChange={(payment) => setView({ ...view, payment })}
          />
        )}
        <div className="right">{extra}</div>
      </div>
    </>
  );
}
