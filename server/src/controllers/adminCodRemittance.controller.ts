import type { Request, Response } from "express";
import { eq } from "drizzle-orm";
import { db } from "../config/db.js";
import { codRemittances } from "../db/schema.js";
import {
  getAdminStats,
  listRemittancesWithUsers,
  listUserGroupedRemittances,
  listRemittances,
  getRemittancesForExport,
  markCodRemittanceSettledOffline,
  autoCreditPendingRemittances,
  updateRemittanceNotes,
  previewSettlementCsv,
  confirmSettlement,
} from "../services/codRemittance.js";
import { parseSortParams } from "../utils/parseQuery.js";
import { buildCodRemittanceBatchReport, getCodRemittanceBatchSummary } from "../services/codRemittanceBatches.js";
import { formatIstDateTime } from "../utils/istDate.js";

const REMITTANCE_SORT_FIELDS = ["createdAt", "codAmount", "remittableAmount", "collectedAt", "creditedAt"];

// ── Stats ──

export async function handleGetStats(_req: Request, res: Response) {
  const stats = await getAdminStats();
  res.json(stats);
}

export async function handleListRemittanceBatches(req: Request, res: Response) {
  const batches = await getCodRemittanceBatchSummary();
  res.json({ batches });
}

export async function handleDownloadRemittanceBatch(req: Request, res: Response) {
  const report = await buildCodRemittanceBatchReport(req.params.id);
  res.setHeader("Content-Type", "application/vnd.ms-excel; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${report.filename}"`);
  res.send(report.content);
}

// ── List all remittances ──

export async function handleListRemittances(req: Request, res: Response) {
  const sort = parseSortParams(req, REMITTANCE_SORT_FIELDS);
  if (req.query.groupBy === "user") {
    const result = await listUserGroupedRemittances({
      status: req.query.status as string | undefined,
      search: req.query.search as string | undefined,
      dateFrom: req.query.dateFrom as string | undefined,
      dateTo: req.query.dateTo as string | undefined,
      page: req.query.page ? Number(req.query.page) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      sort,
    });
    res.json(result);
    return;
  }

  const result = await listRemittancesWithUsers({
    status: req.query.status as string | undefined,
    search: req.query.search as string | undefined,
    dateFrom: req.query.dateFrom as string | undefined,
    dateTo: req.query.dateTo as string | undefined,
    page: req.query.page ? Number(req.query.page) : undefined,
    limit: req.query.limit ? Number(req.query.limit) : undefined,
    sort,
  });
  res.json(result);
}

// ── Get remittances for specific user ──

export async function handleGetUserRemittances(req: Request, res: Response) {
  const sort = parseSortParams(req, REMITTANCE_SORT_FIELDS);
  const result = await listRemittances({
    userId: req.params.userId,
    status: req.query.status as string | undefined,
    search: req.query.search as string | undefined,
    dateFrom: req.query.dateFrom as string | undefined,
    dateTo: req.query.dateTo as string | undefined,
    page: req.query.page ? Number(req.query.page) : undefined,
    limit: req.query.limit ? Number(req.query.limit) : undefined,
    sort,
  });
  res.json(result);
}

// ── Manual credit ──

export async function handleCreditRemittance(req: Request, res: Response) {
  const existing = await db.query.codRemittances.findFirst({
    where: eq(codRemittances.id, req.params.id),
    columns: { userId: true },
  });
  if (!existing) {
    res.status(404).json({ error: "Remittance not found" });
    return;
  }

  const remittance = await markCodRemittanceSettledOffline({
    remittanceId: req.params.id,
    adminId: req.userId!,
    utrNumber: req.body.utrNumber,
    creditDate: req.body.creditDate,
    amount: req.body.amount ? Number(req.body.amount) : undefined,
    notes: req.body.notes,
  });

  res.json({ message: "Offline COD payout recorded", remittance });
}

// ── Auto-settle pending remittances older than N days ──

export async function handleAutoCredit(req: Request, res: Response) {
  const daysOld = req.body.daysOld != null ? Number(req.body.daysOld) : 30;

  const result = await autoCreditPendingRemittances(daysOld, req.userId!);

  res.json({
    message: `Auto-settled ${result.credited} remittance${result.credited === 1 ? "" : "s"} older than ${daysOld} day${daysOld === 1 ? "" : "s"}, ${result.failed} failed`,
    ...result,
  });
}

// ── Update notes ──

export async function handleUpdateNotes(req: Request, res: Response) {
  const existing = await db.query.codRemittances.findFirst({
    where: eq(codRemittances.id, req.params.id),
    columns: { userId: true },
  });
  if (!existing) {
    res.status(404).json({ error: "Remittance not found" });
    return;
  }

  const remittance = await updateRemittanceNotes(req.params.id, req.body.notes);
  res.json({ message: "Notes updated", remittance });
}

// ── Preview settlement CSV ──

export async function handlePreviewSettlementCsv(req: Request, res: Response) {
  const rows = req.body.rows as Array<{ awbNumber: string; amount: number }>;
  if (!rows || !Array.isArray(rows)) {
    res.status(400).json({ error: "rows array is required" });
    return;
  }

  const result = await previewSettlementCsv(rows);
  res.json(result);
}

// ── Confirm settlement ──

export async function handleConfirmSettlement(req: Request, res: Response) {
  const { remittanceIds, utrNumber } = req.body;
  if (!remittanceIds || !Array.isArray(remittanceIds) || !utrNumber) {
    res.status(400).json({ error: "remittanceIds array and utrNumber are required" });
    return;
  }

  const result = await confirmSettlement(remittanceIds, utrNumber, req.userId!);
  res.json({
    message: `Settled ${result.credited} remittances, ${result.failed} failed`,
    ...result,
  });
}

// ── CSV Template ──

export async function handleGetCsvTemplate(_req: Request, res: Response) {
  const headers = ["AWB Number", "COD Amount"];
  const sampleRows = [
    ["DEL1234567890", "1000.00"],
    ["DEL9876543210", "750.50"],
    ["XB1122334455", "1250.00"],
  ];

  // Both columns are required, and the file is what the person filling it in is
  // actually looking at — so the requirement travels with it rather than living
  // only in the upload dialog. Comment lines are prefixed with '#'; the parser
  // reads the header row by name and ignores anything it can't match.
  const notes = [
    "# Settlement CSV template — BOTH columns below are REQUIRED on every row.",
    "# AWB Number: the courier's AWB exactly as printed on the shipment.",
    "# COD Amount: amount actually remitted, in rupees (e.g. 1000.00). No currency symbol, no commas.",
    "# Delete these '#' lines and the sample rows before uploading.",
  ];

  const csv = [...notes, ...[headers, ...sampleRows].map((row) => row.join(","))].join("\n");

  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Content-Disposition", "attachment; filename=settlement-csv-template.csv");
  res.send(csv);
}

// ── Export CSV ──

export async function handleExportRemittances(req: Request, res: Response) {
  const remittances = await getRemittancesForExport({
    status: req.query.status as string | undefined,
    search: req.query.search as string | undefined,
    dateFrom: req.query.dateFrom as string | undefined,
    dateTo: req.query.dateTo as string | undefined,
  });

  // Keep the downloaded report compatible with Shiprocket's COD report so it
  // can be reconciled in the same spreadsheet/import workflow.
  const csvRows = [
    ["AWB Number", "Assigned Date", "Delivered Date", "Courier Name", "Order Amount", "COD Amount", "(COD Order to be Remitted = Order Amount - Early COD charges. Note: Freight Charges and RTO Reversal Amount (if applicable) will be deducted from the COD amount at the time of generating the CRF ID."],
    ...remittances.map((r) => [
      r.awbNumber ?? "",
      formatIstDateTime(r.createdAt),
      formatIstDateTime(r.collectedAt),
      r.courierPartner ?? "",
      Number(r.codAmount ?? 0).toString(),
      Number(r.remittableAmount ?? 0).toFixed(2),
      "",
    ]),
  ];

  const csv = csvRows.map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(",")).join("\n");

  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Content-Disposition", "attachment; filename=cod-remittances-admin.csv");
  res.send(csv);
}
