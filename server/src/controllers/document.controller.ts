import type { Request, Response } from "express";
import { and, eq } from "drizzle-orm";
import { db } from "../config/db.js";
import { orders } from "../db/schema.js";
import { createLabelDownloadReceipt } from "../services/labelDownloads.js";
import { PDFDocument } from "pdf-lib";
import { AppError } from "../utils/AppError.js";
import {
  getOrderLabel,
  getOrderInvoice,
  generateManifest,
  generateBulkLabels,
} from "../services/documents/index.js";

/**
 * GET /orders/:id/label — Download the shipping label for an order
 */
export async function handleGetLabel(req: Request, res: Response) {
  const order = await db.query.orders.findFirst({
    where: and(eq(orders.id, req.params.id), eq(orders.userId, req.userId!)),
  });
  if (!order) {
    res.status(404).json({ success: false, error: "Order not found" });
    return;
  }

  // ?force=1 bypasses cached label and regenerates fresh
  const orderForDocs = req.query.force === "1" && order.labelUrl
    ? { ...order, labelUrl: null }
    : order;

  const { buffer, contentType } = await getOrderLabel(orderForDocs as never);
  try {
    if ((await PDFDocument.load(buffer)).getPageCount() === 0) throw new Error("Empty PDF");
  } catch { throw new AppError(502, "The shipping label could not be read. Please retry."); }
  const receipt = await createLabelDownloadReceipt(req.userId!, [order.id], "single", req.actorId);

  res.set({
    "Content-Type": contentType,
    "Content-Disposition": `inline; filename="label-${order.awb}.pdf"`,
    "Content-Length": String(buffer.length),
    "X-Label-Download-Receipt": receipt,
    "Access-Control-Expose-Headers": "X-Label-Download-Receipt",
    "Cache-Control": "no-store",
  });
  res.send(buffer);
}

/**
 * GET /orders/:id/invoice — Download the invoice for an order
 *
 * NOTE: the Drizzle `orders` schema does not currently have an `invoiceUrl`
 * column (only `labelUrl` and `manifestUrl`). We pass the order through to
 * the document service which generates the invoice on the fly.
 */
export async function handleGetInvoice(req: Request, res: Response) {
  const order = await db.query.orders.findFirst({
    where: and(eq(orders.id, req.params.id), eq(orders.userId, req.userId!)),
  });
  if (!order) {
    res.status(404).json({ success: false, error: "Order not found" });
    return;
  }

  // ?force=1 bypasses the cached invoice (stashed under metadata.invoiceUrl) and regenerates fresh
  let orderForDocs = order;
  if (req.query.force === "1") {
    const { invoiceUrl: _omit, ...restMeta } = (order.metadata as Record<string, unknown> | null) ?? {};
    orderForDocs = { ...order, metadata: restMeta };
  }

  const { buffer, contentType } = await getOrderInvoice(orderForDocs as never);

  res.set({
    "Content-Type": contentType,
    "Content-Disposition": `inline; filename="invoice-${order.orderId}.pdf"`,
    "Content-Length": String(buffer.length),
  });
  res.send(buffer);
}

/**
 * POST /orders/labels — Download one PDF holding every selected order's label.
 * Body: { orderIds: string[] }
 *
 * Orders that could not be printed (no AWB, or label generation failed) are
 * listed in the `X-Skipped-Orders` header so the client can tell the seller
 * exactly which shipments are missing from the stack — the body is the PDF, so
 * there is nowhere else to put it.
 */
export async function handleBulkLabels(req: Request, res: Response) {
  const { orderIds } = req.body;

  if (!Array.isArray(orderIds) || orderIds.length === 0) {
    res.status(400).json({ success: false, error: "orderIds array is required" });
    return;
  }

  const { buffer, contentType, count, skipped, includedOrderIds } = await generateBulkLabels(orderIds, req.userId!);
  const receipt = await createLabelDownloadReceipt(req.userId!, includedOrderIds, "bulk", req.actorId);

  const stamp = new Date().toISOString().slice(0, 10);
  res.set({
    "Content-Type": contentType,
    "Content-Disposition": `attachment; filename="labels-${stamp}.pdf"`,
    "Content-Length": String(buffer.length),
    "X-Label-Count": String(count),
    "X-Skipped-Orders": skipped.join(","),
    "X-Label-Download-Receipt": receipt,
    "Cache-Control": "no-store",
    // Custom headers are invisible to browser JS on cross-origin responses
    // unless they are explicitly exposed.
    "Access-Control-Expose-Headers": "X-Label-Count, X-Skipped-Orders, X-Label-Download-Receipt",
  });
  res.send(buffer);
}

/**
 * POST /orders/manifest — Download a manifest PDF for a batch of orders
 * Body: { orderIds: string[] }
 *
 * The PDF is split brand-wise (one numbered section per courier brand, each on
 * its own page), so a mixed-courier selection is a perfectly valid request.
 * Downloading does NOT mark the orders as manifested — that is the separate
 * POST /orders/manifest-orders action.
 */
export async function handleGenerateManifest(req: Request, res: Response) {
  const { orderIds } = req.body;

  if (!Array.isArray(orderIds) || orderIds.length === 0) {
    res.status(400).json({ success: false, error: "orderIds array is required" });
    return;
  }

  const { buffer, contentType } = await generateManifest(orderIds, req.userId!);

  const stamp = new Date().toISOString().slice(0, 10);
  res.set({
    "Content-Type": contentType,
    "Content-Disposition": `attachment; filename="manifest-${stamp}.pdf"`,
    "Content-Length": String(buffer.length),
  });
  res.send(buffer);
}
