import type { Request, Response } from "express";
import {
  csvWorkbook,
  csvRows,
  renderReportPdf,
} from "../services/reportFormats.js";
import {
  businessReportQuery,
  isBusinessReport,
} from "../services/businessReports.js";
import { db } from "../config/db.js";
import { sql } from "drizzle-orm";
import { AppError } from "../utils/AppError.js";
import { previewAdminReportRows } from '../services/reports.service.js';
import {
  ALL_FIELDS,
  countAdminReportRows,
  getAdminReportDefinitions,
  streamAdminReportAsCsv,
  type ReportFilters,
} from "../services/reports.service.js";

/** GET /admin/reports/fields — Return available field definitions */
export async function handleAdminGetReportFields(_req: Request, res: Response) {
  const fields = ALL_FIELDS.map((f) => ({ key: f.key, label: f.label }));
  const reports = await getAdminReportDefinitions();
  res.json({ fields, reports });
}

/** POST /admin/reports/generate — Stream a CSV report (global, optional userId filter) */
export async function handleAdminGenerateReport(req: Request, res: Response) {
  const {
    reportType = "orders",
    fields,
    filters: extraFilters,
    from,
    to,
  } = req.body as {
    reportType?: string;
    fields: string[];
    from?: string;
    to?: string;
    filters?: Omit<ReportFilters, "from" | "to">;
  };

  const filters: ReportFilters = {
    ...(extraFilters ?? {}),
    from,
    to,
    scopedSellerIds: req.adminScope!.scopeIds(),
  };

  const format = req.body.format ?? "csv";
  if (format !== "csv") {
    const count = await countAdminReportRows(reportType, filters);
    if (format === "pdf" && (count > 1000 || fields.length > 16))
      throw new AppError(
        400,
        "PDF supports up to 16 fields and 1,000 rows. Use Excel or CSV for the full report.",
      );
    let csv = "";
    const bufferResponse = {
      setHeader() {},
      write(chunk: string) {
        csv += chunk;
        if (Buffer.byteLength(csv) > 30 * 1024 * 1024)
          throw new AppError(
            413,
            "This report is too large for Excel/PDF. Use CSV.",
          );
        return true;
      },
      end() {},
    } as unknown as Response;
    await streamAdminReportAsCsv({
      reportType,
      fieldKeys: fields,
      filters,
      res: bufferResponse,
    });
    if (format === "xlsx") {
      res
        .type(
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        .attachment(`WOW-${reportType.replace(/[^a-z_]/g, "")}.xlsx`)
        .send(await csvWorkbook(csv));
      return;
    }
    const data = await csvRows(csv);
    // CSV exports with a letterhead have one blank row before the field header.
    const catalog = await getAdminReportDefinitions(),
      definition = catalog.find((r) => r.id === reportType);
    const all = definition?.fieldCategories.flatMap((c) => c.fields) ?? [];
    const headers = fields.map(
      (key) => all.find((f) => f.key === key)?.label ?? key,
    );
    const headerIndex = data.findIndex((row) =>
      headers.every((label, i) => String(row[i] ?? "") === label),
    );
    if (headerIndex < 0)
      throw new AppError(500, "Unable to format this report");
    res
      .type("application/pdf")
      .attachment(`WOW-${reportType.replace(/[^a-z_]/g, "")}.pdf`)
      .send(
        await renderReportPdf(
          definition?.label ?? "Report",
          headers,
          data.slice(headerIndex + 1),
        ),
      );
    return;
  }

  await streamAdminReportAsCsv({
    reportType,
    fieldKeys: fields,
    filters,
    res,
  });
}

/** GET /admin/reports/preview — Return count of orders matching filters */
export async function handleAdminGetReportPreview(req: Request, res: Response) {
  const {
    reportType = "orders",
    from,
    to,
    dateField,
    status,
    search,
    paymentType,
    orderType,
    courier,
    courierName,
    userId,
  } = req.query;

  const filters: ReportFilters = {
    from: from as string,
    to: to as string,
    dateField: dateField === "awbAssignedAt" ? "awbAssignedAt" : "createdAt",
    status: status ? (status as string).split(",") : undefined,
    search: search as string | undefined,
    paymentType: paymentType ? (paymentType as string).split(",") : undefined,
    orderType: orderType as string | undefined,
    courier: courier ? (courier as string).split(",") : undefined,
    courierName: courierName ? (courierName as string).split(",") : undefined,
    userId: userId as string | undefined,
    scopedSellerIds: req.adminScope!.scopeIds(),
  };

  const count = await countAdminReportRows(reportType as string, filters);
  if (
    req.query.includeRows === "true"
  ) {
    const page = Math.max(
      1,
      Math.min(2000, Math.trunc(Number(req.query.page)) || 1),
    );
    const rows = await previewAdminReportRows(String(reportType), filters, page, Math.max(1,Math.min(100,Math.trunc(Number(req.query.limit))||25)));
    res.json({ count, rows, page });
    return;
  }
  res.json({ count });
}
