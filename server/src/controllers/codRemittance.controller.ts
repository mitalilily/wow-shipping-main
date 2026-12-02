import type { Request, Response } from "express";
import {
  getSellerStats,
  listRemittances,
  listUserGroupedRemittances,
  getRemittancesForExport,
} from "../services/codRemittance.js";
import { parseSortParams } from "../utils/parseQuery.js";
import { buildCodRemittanceBatchReport, getCodRemittanceBatchSummary } from "../services/codRemittanceBatches.js";
import { formatIstDateTime } from "../utils/istDate.js";

const REMITTANCE_SORT_FIELDS = ["createdAt", "codAmount", "remittableAmount", "collectedAt", "creditedAt"];

// ── Seller: get stats ──

export async function handleGetMyStats(req: Request, res: Response) {
  const stats = await getSellerStats(req.userId!);
  res.json(stats);
}

export async function handleGetMyRemittanceBatches(req: Request, res: Response) {
  const batches = await getCodRemittanceBatchSummary(req.userId!);
  res.json({ batches });
}

export async function handleDownloadMyRemittanceBatch(req: Request, res: Response) {
  const report = await buildCodRemittanceBatchReport(req.params.id, req.userId!);
  res.setHeader("Content-Type", "application/vnd.ms-excel; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${report.filename}"`);
  res.send(report.content);
}

// ── Seller: list remittances ──

export async function handleGetMyRemittances(req: Request, res: Response) {
  const sort = parseSortParams(req, REMITTANCE_SORT_FIELDS);
  if (req.query.groupBy === "user") {
    const result = await listUserGroupedRemittances({
      userId: req.userId!,
      status: req.query.status as string | undefined,
      dateFrom: req.query.dateFrom as string | undefined,
      dateTo: req.query.dateTo as string | undefined,
      page: req.query.page ? Number(req.query.page) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      sort,
    });
    res.json(result);
    return;
  }

  const result = await listRemittances({
    userId: req.userId!,
    status: req.query.status as string | undefined,
    dateFrom: req.query.dateFrom as string | undefined,
    dateTo: req.query.dateTo as string | undefined,
    page: req.query.page ? Number(req.query.page) : undefined,
    limit: req.query.limit ? Number(req.query.limit) : undefined,
    sort,
  });
  res.json(result);
}

// ── Seller: export remittances ──

export async function handleExportMyRemittances(req: Request, res: Response) {
  const remittances = await getRemittancesForExport({
    userId: req.userId!,
    status: req.query.status as string | undefined,
    dateFrom: req.query.dateFrom as string | undefined,
    dateTo: req.query.dateTo as string | undefined,
  });

  const csvRows = [
    ["AWB Number", "Assigned Date", "Delivered Date", "Courier Name", "Order Amount", "COD Amount", "(COD Order to be Remitted = Order Amount - Early COD charges. Note: Freight Charges and RTO Reversal Amount (if applicable) will be deducted from the COD amount at the time of generating the CRF ID."],
    ...remittances.map((r) => [
      r.awbNumber,
      formatIstDateTime(r.createdAt),
      formatIstDateTime(r.collectedAt),
      r.courierPartner,
      r.codAmount != null ? Number(r.codAmount).toString() : "0",
      r.remittableAmount != null ? Number(r.remittableAmount).toFixed(2) : "0.00",
      "",
    ]),
  ];

  const csv = csvRows.map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(",")).join("\n");

  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Content-Disposition", "attachment; filename=cod-remittances.csv");
  res.send(csv);
}

// ── Seller: export single remittance receipt ──

export async function handleExportSingleRemittance(req: Request, res: Response) {

  const result = await listRemittances({
    userId: req.userId!,
  });

  const remittance = result.remittances.find(
    (r) => r.id === req.params.id,
  );

  if (!remittance) {
    res.status(404).json({ error: "Remittance not found" });
    return;
  }

  const receipt = {
    orderNumber: remittance.orderNumber,
    awbNumber: remittance.awbNumber,
    courierPartner: remittance.courierPartner,
    codAmount: remittance.codAmount,
    remittableAmount: remittance.remittableAmount,
    status: remittance.status,
    collectedAt: remittance.collectedAt,
    creditedAt: remittance.creditedAt,
    walletTransactionId: remittance.walletTransactionId?.toString(),
    utrNumber: remittance.utrNumber,
  };

  res.json(receipt);
}
