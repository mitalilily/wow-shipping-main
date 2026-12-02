/** Historical label URLs are generation evidence; mere AWB assignment is not. */
export function orderLabelGenerated(row: { labelUrl?: string | null; metadata?: unknown }) {
  const meta = (row.metadata ?? {}) as Record<string, unknown>;
  return !!(row.labelUrl || meta.labelGeneratedAt || meta.labelGenerated === true);
}

export function orderLabelDownloaded(row: { metadata?: unknown }) {
  const meta = (row.metadata ?? {}) as Record<string, unknown>;
  return typeof meta.labelDownloadedAt === "string" && Number.isFinite(Date.parse(meta.labelDownloadedAt));
}
