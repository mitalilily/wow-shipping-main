import { useState, type ChangeEvent } from "react";
import {
  Check,
  Download,
  Eye,
  FileImage,
  Filter,
  LockKeyhole,
  Search,
  ShieldAlert,
  X,
} from "lucide-react";
import {
  weightManagementApi,
  type WeightDiscrepancy,
  type WeightFreeze,
} from "@/lib/weightManagementApi";
import { formatCurrency, formatDate } from "@/lib/utils";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import WeightEvidenceModal, { type EvidenceRecord } from "../../../shared/WeightEvidenceModal";
import WeightDiscrepancyDetails from "../../../shared/WeightDiscrepancyDetails";

const discrepancyTabs = ["new", "dispute_raised", "accepted", "all"];
const freezeTabs = [
  "not_requested",
  "request_raised",
  "request_accepted",
  "request_rejected",
  "all",
];
const label = (value: string) =>
  value === "new"
    ? "New Discrepancies"
    : value === "dispute_raised"
      ? "Disputes Raised"
      : value === "accepted"
        ? "Accepted"
        : value === "request_raised"
          ? "Request Raised"
          : value === "request_accepted"
            ? "Request Accepted"
            : value === "request_rejected"
              ? "Request Rejected"
              : value === "not_requested"
                ? "Not Requested"
                : value === "defreeze"
                  ? "Weight Defreeze"
                    : value === "defreeze_accepted"
                      ? "Defreeze Confirmed"
                  : "All";
function dateRange(preset: string, from: string, to: string) {
  if (preset === "custom") return { dateFrom: from || undefined, dateTo: to || undefined };
  if (preset === "all") return {};
  const end = new Date(); end.setHours(23, 59, 59, 999);
  const start = new Date(); start.setHours(0, 0, 0, 0);
  if (preset === "yesterday") { start.setDate(start.getDate() - 1); end.setDate(end.getDate() - 1); }
  else if (preset.startsWith("last")) start.setDate(start.getDate() - Number(preset.replace("last", "")) + 1);
  return { dateFrom: start.toISOString(), dateTo: end.toISOString() };
}

function EvidenceButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border-light px-2 py-1 text-xs text-muted hover:bg-surface-muted">
      <FileImage className="h-3.5 w-3.5" /> Evidence
    </button>
  );
}

function ViewEvidenceButton({ keys, onClick }: { keys?: string[]; onClick: () => void }) {
  if (!keys?.length) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded-lg border border-border-light px-2 py-1 text-xs text-muted hover:bg-surface-muted"
    >
      <Eye className="h-3.5 w-3.5" /> View Evidence
    </button>
  );
}

function FreezeRequestModal({
  row,
  onClose,
  onSubmit,
}: {
  row: WeightFreeze | null;
  onClose: () => void;
  onSubmit: (
    details: Record<string, unknown>,
    files: Array<{ category: string; file: File }>,
  ) => Promise<void>;
}) {
  const [category, setCategory] = useState("");
  const [url, setUrl] = useState("");
  const [length, setLength] = useState("");
  const [width, setWidth] = useState("");
  const [height, setHeight] = useState("");
  const [actualWeight, setActualWeight] = useState("");
  const [files, setFiles] = useState<Array<{ category: string; file: File }>>(
    [],
  );
  if (!row) return null;
  const chargeable = Math.max(
    Number(actualWeight) || 0,
    (Number(length) * Number(width) * Number(height)) / 5000 || 0,
  );
  const addFile = (name: string, event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file)
      setFiles((current) => [
        ...current.filter((item) => item.category !== name),
        { category: name, file },
      ]);
  };
  const submit = async () => {
    await onSubmit(
      {
        productCategory: category,
        productUrl: url,
        dimensions: {
          length: Number(length) || 0,
          width: Number(width) || 0,
          height: Number(height) || 0,
        },
        actualWeight: Number(actualWeight) || 0,
        chargeableWeight: Number(chargeable.toFixed(3)),
      },
      files,
    );
    setFiles([]);
  };
  const UploadBox = ({ name, label }: { name: string; label: string }) => (
    <label className="flex h-24 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-primary/60 text-center text-xs text-primary">
      <FileImage className="mb-1 h-4 w-4" />
      {files.some((item) => item.category === name)
        ? "Image selected"
        : "Upload image"}
      <span className="mt-1 text-muted">{label}</span>
      <input
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => addFile(name, event)}
      />
    </label>
  );
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="max-h-[92vh] w-full max-w-5xl overflow-y-auto rounded-xl bg-background p-6 shadow-xl">
        <div className="flex items-center justify-between border-b border-border-light pb-4">
          <h2 className="text-lg font-bold">
            Add Product &amp; Package Details For Order ID:{" "}
            <span className="font-mono text-muted">{row.productId}</span>
          </h2>
          <button onClick={onClose} className="text-2xl text-muted">
            ×
          </button>
        </div>
        <h3 className="mt-6 font-semibold">Add Product Details</h3>
        <div className="mt-3 grid gap-4 rounded-xl bg-surface-muted p-5 md:grid-cols-3">
          <label className="text-sm">
            Product Name
            <input
              value={row.productName || ""}
              readOnly
              className="mt-2 w-full rounded-lg border border-border-light bg-background px-3 py-2"
            />
          </label>
          <label className="text-sm">
            Product Category <span className="text-muted">(Optional)</span>
            <input
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Enter Product Category"
              className="mt-2 w-full rounded-lg border border-border-light bg-background px-3 py-2"
            />
          </label>
          <label className="text-sm">
            Product URL <span className="text-muted">(Optional)</span>
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="Enter Product URL"
              className="mt-2 w-full rounded-lg border border-border-light bg-background px-3 py-2"
            />
          </label>
          <div className="md:col-span-3">
            <p className="mb-2 text-sm">Product Images</p>
            <div className="grid max-w-md grid-cols-2 gap-4">
              <UploadBox
                name="product_front"
                label="Product Image From Front"
              />
              <UploadBox name="product_back" label="Product Image From Back" />
            </div>
          </div>
        </div>
        <h3 className="mt-6 font-semibold">Package Details</h3>
        <div className="mt-3 rounded-xl bg-surface-muted p-5">
          <div className="grid gap-4 md:grid-cols-5">
            <label className="text-sm">
              Length (cm)
              <input
                type="number"
                min="0"
                value={length}
                onChange={(e) => setLength(e.target.value)}
                className="mt-2 w-full rounded-lg border border-border-light bg-background px-3 py-2"
              />
            </label>
            <label className="text-sm">
              Width (cm)
              <input
                type="number"
                min="0"
                value={width}
                onChange={(e) => setWidth(e.target.value)}
                className="mt-2 w-full rounded-lg border border-border-light bg-background px-3 py-2"
              />
            </label>
            <label className="text-sm">
              Height (cm)
              <input
                type="number"
                min="0"
                value={height}
                onChange={(e) => setHeight(e.target.value)}
                className="mt-2 w-full rounded-lg border border-border-light bg-background px-3 py-2"
              />
            </label>
            <label className="text-sm">
              Actual Weight (kg)
              <input
                type="number"
                min="0"
                step="0.001"
                value={actualWeight}
                onChange={(e) => setActualWeight(e.target.value)}
                className="mt-2 w-full rounded-lg border border-border-light bg-background px-3 py-2"
              />
            </label>
            <label className="text-sm">
              Chargeable Weight (kg)
              <input
                value={chargeable.toFixed(3)}
                readOnly
                className="mt-2 w-full rounded-lg border border-border-light bg-background px-3 py-2"
              />
            </label>
          </div>
          <p className="mt-4 text-xs text-muted">
            Chargeable weight is the higher of actual and volumetric weight.
          </p>
          <div className="mt-5">
            <p className="mb-2 text-sm">Upload Sample Package Images</p>
            <div className="grid gap-3 md:grid-cols-5">
              <UploadBox name="package_length" label="Package Length Image" />
              <UploadBox name="package_width" label="Package Width Image" />
              <UploadBox name="package_height" label="Package Height Image" />
              <UploadBox name="scale" label="Shipment on weighing Scale" />
              <UploadBox name="package_label" label="Package with label" />
            </div>
          </div>
        </div>
        <div className="mt-5 rounded-lg bg-amber-50 p-3 text-xs text-foreground">
          Volumetric weight is calculated from the package dimensions. The
          seller can request the freeze after completing these details.
        </div>
        <div className="mt-5 flex justify-end gap-3">
          <button
            onClick={onClose}
            className="rounded-lg border border-border-light px-5 py-2 font-semibold"
          >
            Cancel
          </button>
          <button
            onClick={submit}
            className="rounded-lg bg-primary px-5 py-2 font-semibold text-white"
          >
            Request Weight Freeze
          </button>
        </div>
      </div>
    </div>
  );
}

export default function WeightManagementPage({
  mode,
}: {
  mode?: "discrepancies" | "freezes";
}) {
  const [section, setSection] = useState<"discrepancies" | "freezes">(
    mode ?? "discrepancies",
  );
  const [status, setStatus] = useState(mode === "freezes" ? "not_requested" : "new");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [datePreset, setDatePreset] = useState("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [freezeRequest, setFreezeRequest] = useState<WeightFreeze | null>(null);
  const [evidenceRecord, setEvidenceRecord] = useState<{ kind: "discrepancies" | "freezes"; row: EvidenceRecord } | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const queryClient = useQueryClient();
  const range = dateRange(datePreset, customFrom, customTo);
  const discrepancies = useQuery({
    queryKey: ["weight-discrepancies", status, search, page, range],
    queryFn: () =>
      weightManagementApi.listDiscrepancies({
        status,
        search,
        page,
        limit: 20, ...range,
      }),
    enabled: section === "discrepancies",
  });
  const freezes = useQuery({
    queryKey: ["weight-freezes", status, search, page, range],
    queryFn: () =>
      weightManagementApi.listFreezes({ status, search, page, limit: 20, ...range }),
    enabled: section === "freezes",
  });
  const rows = discrepancies.data?.discrepancies ?? [];
  const freezeRows = freezes.data?.freezes ?? [];
  const tabs = section === "discrepancies" ? discrepancyTabs : freezeTabs;
  const reload = () =>
    queryClient.invalidateQueries({
      queryKey:
        section === "discrepancies"
          ? ["weight-discrepancies"]
          : ["weight-freezes"],
    });

  const takeAction = async (id: string, action: string, reason?: string) => {
    try {
      setActionError("");
      await (section === "discrepancies"
        ? weightManagementApi.discrepancyAction(id, { action, ...(reason ? { reason } : {}) })
        : weightManagementApi.freezeAction(id, action));
      reload();
    } catch (error) {
      const message = typeof error === "object" && error && "response" in error
        ? String((error as { response?: { data?: { error?: string } } }).response?.data?.error ?? "The action could not be completed.")
        : "The action could not be completed.";
      setActionError(message);
    }
  };
  const submitFreezeRequest = async (
    details: Record<string, unknown>,
    files: Array<{ category: string; file: File }>,
  ) => {
    if (!freezeRequest) return;
    await weightManagementApi.freezeAction(
      freezeRequest.id,
      "request",
      details,
    );
    for (const item of files)
      await weightManagementApi.addFreezeEvidence(
        freezeRequest.id,
        item.file,
        item.category,
      );
    setFreezeRequest(null);
    reload();
  };
  const exportReport = async () => {
    const blob = await weightManagementApi.exportDiscrepancies({ status, search, ...range });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "weight-discrepancies.csv";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-foreground">
            Weight Management
          </h1>
          <p className="mt-1 text-sm text-muted">
            Review courier weight updates and protect your shipping charges.
          </p>
        </div>
        <button
          className="inline-flex items-center gap-2 rounded-lg border border-border-light px-3 py-2 text-sm font-semibold text-foreground hover:bg-surface-muted"
          onClick={exportReport}
        >
          <Download className="h-4 w-4" /> Export report
        </button>
      </div>
      {actionError && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {actionError}
        </div>
      )}
      {!mode && (
        <div className="flex gap-2 border-b border-border-light">
          <button
            onClick={() => {
              setSection("discrepancies");
              setStatus("new");
              setPage(1);
            }}
            className={`border-b-2 px-3 py-2 text-sm font-semibold ${section === "discrepancies" ? "border-primary text-primary" : "border-transparent text-muted"}`}
          >
            <ShieldAlert className="mr-1 inline h-4 w-4" /> Weight Discrepancy
          </button>
          <button
            onClick={() => {
              setSection("freezes");
              setStatus("not_requested");
              setPage(1);
            }}
            className={`border-b-2 px-3 py-2 text-sm font-semibold ${section === "freezes" ? "border-primary text-primary" : "border-transparent text-muted"}`}
          >
            <LockKeyhole className="mr-1 inline h-4 w-4" /> Weight Freeze
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-sm">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={
              section === "discrepancies"
                ? "Search AWB, order, product..."
                : "Search product, SKU, channel..."
            }
            className="w-full rounded-lg border border-border-light bg-background px-9 py-2 text-sm outline-none focus:border-primary"
          />
        </div>
        <Filter className="h-4 w-4 text-muted" />
        <select value={datePreset} onChange={(e) => { setDatePreset(e.target.value); setPage(1); }} className="rounded-lg border border-border-light bg-background px-3 py-2 text-sm"><option value="all">All Dates</option><option value="today">Today</option><option value="yesterday">Yesterday</option><option value="last7">Last 7 days</option><option value="last30">Last 30 days</option><option value="last90">Last 90 days</option><option value="custom">Custom Date</option></select>
        {datePreset === "custom" && <><input type="date" value={customFrom} onChange={(e) => { setCustomFrom(e.target.value); setPage(1); }} className="rounded-lg border border-border-light px-2 py-2 text-sm" /><input type="date" value={customTo} onChange={(e) => { setCustomTo(e.target.value); setPage(1); }} className="rounded-lg border border-border-light px-2 py-2 text-sm" /></>}
        {tabs.map((tab) => (
          <button
            key={tab}
            onClick={() => {
              setStatus(tab);
              setPage(1);
            }}
            className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${status === tab ? "border-primary bg-primary text-white" : "border-border-light text-muted hover:bg-surface-muted"}`}
          >
            {label(tab)}
          </button>
        ))}
      </div>
      {section === "discrepancies" ? (
        <div className="overflow-x-auto rounded-xl border border-border-light bg-background-elevated">
          <table className="w-full min-w-[1050px] text-left text-xs">
            <thead className="bg-surface-muted text-muted">
              <tr>
                {[
                  "Discrepancy",
                  "Product",
                  "Applied",
                  "Courier",
                  "Adjustment",
                  "Status",
                  "Updated",
                  "Actions",
                ].map((h) => (
                  <th key={h} className="px-4 py-3 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row: WeightDiscrepancy) => (
                <tr key={row.id} className="cursor-pointer border-t border-border-light hover:bg-surface-muted" tabIndex={0} aria-label={`View shipment details for ${row.awb}`} onClick={() => setDetailId(row.id)} onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setDetailId(row.id); } }}>
                  <td className="px-4 py-3">
                    <div className="font-mono font-semibold">{row.awb}</div>
                    <div className="text-muted">
                      {row.orderNumber || "Order not linked"}
                    </div>
                    {row.courierPartner && !/^ship[\s_-]*rocket$/i.test(row.courierPartner.trim()) && <div className="text-muted">
                      {row.courierPartner}
                    </div>}
                  </td>
                  <td className="px-4 py-3">
                    <div>{row.productName || "-"}</div>
                    <div className="text-muted">
                      {row.sku || "No SKU"} · Qty {row.quantity}
                    </div>
                    <div className="text-muted">
                      {row.dimensions
                        ? `${row.dimensions.length ?? "-"} × ${row.dimensions.breadth ?? "-"} × ${row.dimensions.height ?? "-"} cm`
                        : "No dimensions"}
                    </div>
                  </td>
                  <td className="px-4 py-3">{row.appliedWeight ?? "-"} kg</td>
                  <td className="px-4 py-3">
                    {row.courierChargedWeight ?? "-"} kg
                  </td>
                  <td className="px-4 py-3">
                    <div className={`font-semibold ${Number(row.excessWeight) < 0 ? "text-green-600" : "text-red-600"}`}>
                      {row.excessWeight ?? "-"} kg
                    </div>
                    <div>{(row.metadata?.pricingCalculation as { status?: string } | undefined)?.status === "review_required" ? "Pricing review required" : `${formatCurrency(Math.abs(Number(row.excessCharge || 0)))} ${Number(row.excessCharge) < 0 ? "credit" : Number(row.excessCharge) > 0 ? "debit" : ""}`}</div>
                  </td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-orange-50 px-2 py-1 font-semibold text-orange-700">
                      {label(row.status)}
                    </span>
                  </td>
                  <td className="px-4 py-3">{formatDate(row.updatedAt)}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1.5" onClick={(e) => e.stopPropagation()}>
                      {row.status === "new" && (
                        <>
                          <button
                            onClick={() => setDetailId(row.id)}
                            className="rounded-lg bg-primary px-2 py-1 text-xs font-semibold text-white"
                          >
                            <Check className="mr-1 inline h-3 w-3" />
                            Accept
                          </button>
                          <button
                            onClick={() => {
                              const reason = window.prompt("Why are you disputing this courier weight charge?");
                              if (reason?.trim()) void takeAction(row.id, "dispute", reason.trim());
                            }}
                            className="rounded-lg border border-red-200 px-2 py-1 text-xs font-semibold text-red-600"
                          >
                            Raise Dispute
                          </button>
                        </>
                      )}
                      <EvidenceButton
                        onClick={() => setEvidenceRecord({ kind: "discrepancies", row })}
                      />
                    </div>
                  </td>
                </tr>
              ))}
              {!rows.length && (
                <tr>
                  <td
                    colSpan={8}
                    className="px-4 py-12 text-center text-sm text-muted"
                  >
                    No weight discrepancies found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border-light bg-background-elevated">
          <table className="w-full min-w-[900px] text-left text-xs">
            <thead className="bg-surface-muted text-muted">
              <tr>
                {[
                  "Order ID",
                  "Product",
                  "Channel",
                  "Orders",
                  "Weight",
                  "Status",
                  "Updated",
                  "Actions",
                ].map((h) => (
                  <th key={h} className="px-4 py-3 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {freezeRows.map((row: WeightFreeze) => (
                <tr key={row.id} className="border-t border-border-light">
                  <td className="px-4 py-3 font-mono">
                    {row.productId || "-"}
                  </td>
                  <td className="px-4 py-3">
                    <div>{row.productName || "-"}</div>
                    <div className="text-muted">{row.sku || "No SKU"}</div>
                  </td>
                  <td className="px-4 py-3">{row.channel || "-"}</td>
                  <td className="px-4 py-3">{row.orderCount}</td>
                  <td className="px-4 py-3">{row.currentWeight ?? "-"} kg</td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-blue-50 px-2 py-1 font-semibold text-blue-700">
                      {label(row.status)}
                    </span>
                  </td>
                  <td className="px-4 py-3">{formatDate(row.updatedAt)}</td>
                  <td className="px-4 py-3">
                    <div className="flex gap-1.5">
                      {row.status === "request_raised" && (
                        <button
                          onClick={() => takeAction(row.id, "cancel_request")}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2 py-1 text-xs font-semibold text-red-600"
                        >
                          <X className="h-3 w-3" /> Cancel Request
                        </button>
                      )}
                      {row.status === "not_requested" || row.status === "request_rejected" ? (
                        <button
                          onClick={() => setFreezeRequest(row)}
                          className="rounded-lg bg-primary px-2 py-1 text-xs font-semibold text-white"
                        >
                          {row.status === "request_rejected" ? "Re-raise Freeze" : "Request Freeze"}
                        </button>
                      ) : row.status === "defreeze" ? (
                        <button onClick={() => takeAction(row.id, "accept")} className="rounded-lg bg-primary px-2 py-1 text-xs font-semibold text-white">Confirm Defreeze</button>
                      ) : row.status === "request_accepted" ? (
                        <button
                          onClick={() => takeAction(row.id, "defreeze")}
                          className="rounded-lg border border-orange-200 px-2 py-1 text-xs font-semibold text-orange-700"
                        >
                          Defreeze
                        </button>
                      ) : null}
                      <ViewEvidenceButton keys={row.evidenceKeys} onClick={() => setEvidenceRecord({ kind: "freezes", row })} />
                      <EvidenceButton onClick={() => setEvidenceRecord({ kind: "freezes", row })} />
                    </div>
                  </td>
                </tr>
              ))}
              {!freezeRows.length && (
                <tr>
                  <td
                    colSpan={8}
                    className="px-12 py-12 text-center text-sm text-muted"
                  >
                    No weight freeze records found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex justify-end gap-2">
        <button
          disabled={page <= 1}
          onClick={() => setPage(page - 1)}
          className="rounded-lg border border-border-light px-3 py-1.5 text-xs disabled:opacity-40"
        >
          Previous
        </button>
        <span className="px-2 py-1.5 text-xs text-muted">Page {page}</span>
        <button
          disabled={
            section === "discrepancies"
              ? page >= (discrepancies.data?.pagination.pages ?? 1)
              : page >= (freezes.data?.pagination.pages ?? 1)
          }
          onClick={() => setPage(page + 1)}
          className="rounded-lg border border-border-light px-3 py-1.5 text-xs disabled:opacity-40"
        >
          Next
        </button>
      </div>
      {detailId && <WeightDiscrepancyDetails key={detailId} id={detailId} loadDetail={weightManagementApi.detail} onClose={() => setDetailId(null)} onAccept={async (id) => { await weightManagementApi.discrepancyAction(id, { action: "accept" }); await reload(); }} />}
      <FreezeRequestModal
        row={freezeRequest}
        onClose={() => setFreezeRequest(null)}
        onSubmit={submitFreezeRequest}
      />
      {evidenceRecord && <WeightEvidenceModal key={`${evidenceRecord.kind}-${evidenceRecord.row.id}`} record={evidenceRecord.row} onClose={() => setEvidenceRecord(null)} loadImage={weightManagementApi.loadEvidenceImage} onSave={async (payload) => {
        await weightManagementApi.saveEvidencePackage(evidenceRecord.kind, evidenceRecord.row.id, payload);
        reload();
      }} />}
    </div>
  );
}
