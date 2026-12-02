import type { Request, Response } from "express";
import XLSX from "xlsx";
import {
  addEvidence,
  saveEvidencePackage,
  assertEvidenceAccess,
  createWeightDiscrepancy,
  createWeightFreeze,
  getWeightDiscrepancy,
  listWeightDiscrepancies,
  listWeightFreezes,
  takeWeightDiscrepancyAction,
  takeWeightFreezeAction,
} from "../services/weightManagement.js";
import { downloadDocument } from "../services/storage.js";
import { AppError } from "../utils/AppError.js";
import { formatIstDateTime } from "../utils/istDate.js";
import { isEmptyWeightDiscrepancyImportRow, parseWeightDiscrepancyImportRow } from "../services/weightDiscrepancyImport.js";

function query(req: Request) {
  return {
    status: req.query.status as string | undefined,
    search: req.query.search as string | undefined,
    dateFrom: req.query.dateFrom as string | undefined,
    dateTo: req.query.dateTo as string | undefined,
    channel: req.query.channel as string | undefined,
    page: req.query.page ? Number(req.query.page) : undefined,
    limit: req.query.limit ? Number(req.query.limit) : undefined,
  };
}

function csvValue(value: unknown): string {
  const text = value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export async function handleListSellerDiscrepancies(req: Request, res: Response) {
  res.json(await listWeightDiscrepancies({ ...query(req), userId: req.userId }));
}

export async function handleSellerDiscrepancyDetail(req: Request, res: Response) {
  res.json(await getWeightDiscrepancy(req.params.id, req.userId));
}

export async function handleSellerDiscrepancyAction(req: Request, res: Response) {
  if (req.body.action !== "accept" && req.body.action !== "dispute") {
    res.status(403).json({ error: "Sellers can only accept or dispute a weight discrepancy" });
    return;
  }
  res.json(await takeWeightDiscrepancyAction(req.params.id, req.body.action, req.userId!, req.userId, req.body.remarks, req.body.reason));
}

export async function handleSellerDiscrepancyEvidence(req: Request, res: Response) {
  if (!req.file) { res.status(400).json({ error: "An evidence image is required" }); return; }
  res.json({ discrepancy: await addEvidence("discrepancy", req.params.id, req.userId, req.file, "evidence", req.actorId ?? req.userId) });
}

export async function handleListSellerFreezes(req: Request, res: Response) {
  res.json(await listWeightFreezes({ ...query(req), userId: req.userId }));
}

export async function handleSellerFreezeAction(req: Request, res: Response) {
  res.json({ freeze: await takeWeightFreezeAction(req.params.id, req.body.action, req.userId!, req.userId, req.body.details) });
}

export async function handleSellerFreezeEvidence(req: Request, res: Response) {
  if (!req.file) { res.status(400).json({ error: "An evidence image is required" }); return; }
  res.json({ freeze: await addEvidence("freeze", req.params.id, req.userId, req.file, String(req.body.category ?? "evidence"), req.actorId ?? req.userId) });
}

export async function handleAdminDiscrepancies(req: Request, res: Response) {
  res.json(await listWeightDiscrepancies(query(req)));
}

export async function handleAdminCreateDiscrepancy(req: Request, res: Response) {
  res.status(201).json({ discrepancy: await createWeightDiscrepancy(req.body, req.userId, undefined, req.adminScope?.assertCanAccessSeller) });
}

export async function handleAdminDiscrepancyDetail(req: Request, res: Response) {
  res.json(await getWeightDiscrepancy(req.params.id, undefined, req.adminScope?.assertCanAccessSeller));
}

export async function handleAdminDiscrepancyAction(req: Request, res: Response) {
  res.json(await takeWeightDiscrepancyAction(req.params.id, req.body.action, req.userId!, undefined, req.body.remarks, req.body.reason, req.adminScope?.assertCanAccessSeller));
}

export async function handleAdminDiscrepancyEvidence(req: Request, res: Response) {
  if (!req.file) { res.status(400).json({ error: "An evidence image is required" }); return; }
  res.json({ discrepancy: await addEvidence("discrepancy", req.params.id, undefined, req.file, "evidence", req.actorId ?? req.userId) });
}

export async function handleAdminFreezeList(req: Request, res: Response) {
  res.json(await listWeightFreezes(query(req)));
}

export async function handleAdminCreateFreeze(req: Request, res: Response) {
  res.status(201).json({ freeze: await createWeightFreeze(req.body, req.userId) });
}

export async function handleAdminFreezeAction(req: Request, res: Response) {
  res.json({ freeze: await takeWeightFreezeAction(req.params.id, req.body.action, req.userId!, undefined, req.body.details) });
}

export async function handleAdminFreezeEvidence(req: Request, res: Response) {
  if (!req.file) { res.status(400).json({ error: "An evidence image is required" }); return; }
  res.json({ freeze: await addEvidence("freeze", req.params.id, undefined, req.file, String(req.body.category ?? "evidence"), req.actorId ?? req.userId) });
}

export async function handleWeightEvidence(req: Request, res: Response) {
  const key = String(req.query.key ?? "");
  await assertEvidenceAccess(key, req.baseUrl.includes("/admin/") ? undefined : req.userId, req.adminScope?.assertCanAccessSeller);
  const { buffer, contentType } = await downloadDocument(key);
  res.set("Content-Type", contentType);
  res.set("Cache-Control", "private, max-age=300");
  res.send(buffer);
}

export function handleEvidencePackage(kind: "discrepancy" | "freeze", admin = false) {
  return async (req: Request, res: Response) => {
    let details: Record<string, unknown>;
    try { details = JSON.parse(String(req.body.details ?? "{}")); }
    catch { throw new AppError(400, "Invalid evidence details"); }
    if (!details || typeof details !== "object" || Array.isArray(details)) throw new AppError(400, "Invalid evidence details");
    const files = Object.values(req.files ?? {}).flat() as Express.Multer.File[];
    const record = await saveEvidencePackage(kind, req.params.id, req.actorId ?? req.userId!, admin ? undefined : req.userId!, String(req.body.submissionId ?? ""), details, files, admin ? req.adminScope?.assertCanAccessSeller : undefined);
    res.json({ record });
  };
}

export async function handleAdminDiscrepancyCsv(req: Request, res: Response) {
  if (!req.file) { res.status(400).json({ error: "CSV file is required" }); return; }
  const workbook = XLSX.read(req.file.buffer, { type: "buffer" });
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[workbook.SheetNames[0]] ?? {}, { defval: "" });
  const created: unknown[] = [];
  const errors: Array<{ row: number; error: string }> = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (isEmptyWeightDiscrepancyImportRow(row)) continue;
    try {
      const imported = parseWeightDiscrepancyImportRow(row);
      created.push(await createWeightDiscrepancy(imported.input, req.userId, {
        reportedExcessCharge: imported.reportedExcessCharge,
      }, req.adminScope?.assertCanAccessSeller));
    } catch (error) {
      errors.push({ row: index + 2, error: error instanceof Error ? error.message : "Invalid row" });
    }
  }
  res.status(errors.length && !created.length ? 400 : 201).json({ created: created.length, errors });
}

export async function handleExportDiscrepancies(req: Request, res: Response) {
  const { discrepancies } = await listWeightDiscrepancies(query(req));
  const headers = ["AWB", "Order Number", "Courier", "Applied Weight", "Courier Weight", "Excess Weight", "Excess Charge", "Status", "Auto Submit At", "Updated At"];
  const rows = discrepancies.map((d) => [d.awb, d.orderNumber, d.courierPartner, d.appliedWeight, d.courierChargedWeight, d.excessWeight, d.excessCharge, d.status, formatIstDateTime(d.autoSubmitAt), formatIstDateTime(d.updatedAt)]);
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", "attachment; filename=weight-discrepancies.csv");
  res.send([headers, ...rows].map((row) => row.map(csvValue).join(",")).join("\n"));
}
