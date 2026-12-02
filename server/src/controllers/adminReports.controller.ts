import type { Request, Response } from "express";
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
  const { reportType = "orders", fields, filters: extraFilters, from, to } = req.body as {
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
  };

  await streamAdminReportAsCsv({
    reportType,
    fieldKeys: fields,
    filters,
    res,
  });
}

/** GET /admin/reports/preview — Return count of orders matching filters */
export async function handleAdminGetReportPreview(req: Request, res: Response) {
  const { reportType = "orders", from, to, dateField, status, search, paymentType, orderType, courier, courierName, userId } = req.query;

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
  };

  const count = await countAdminReportRows(reportType as string, filters);
  res.json({ count });
}
