import { createHash } from "node:crypto";

export interface DownloadHistoryEvidence { firstAt: string; lastAt: string; kind: string; evidenceId: string }
export function parseLabelTransfer(line: string, appUrl = process.env.CLIENT_URL || ""): { id?: string; at: string; bulk: boolean; evidenceId: string } | null {
  const match = line.match(/^\S+\s+\S+\s+\S+\s+\[([^\]]+)\]\s+"(GET|POST) ([^ ]+) HTTP\/[0-9.]+"\s+200\s+(\d+)\s+"([^"]*)"/);
  if (!match || Number(match[4]) <= 100) return null;
  let request: URL, referer: URL;
  try { request = new URL(match[3], appUrl); referer = new URL(match[5]); } catch { return null; }
  const trusted = (url: URL) => url.origin === new URL(appUrl).origin && url.protocol === "https:";
  if (!trusted(request) || !trusted(referer)) return null;
  const date = match[1].match(/^(\d{2})\/([A-Z][a-z]{2})\/(\d{4}):(\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/);
  if (!date) return null;
  const month = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"].indexOf(date[2]);
  const wall = new Date(Date.UTC(+date[3], month, +date[1], +date[4], +date[5], +date[6]));
  if (month < 0 || wall.getUTCMonth() !== month || wall.getUTCDate() !== +date[1] || +date[4] > 23 || +date[5] > 59 || +date[6] > 59 || +date[8] > 23 || +date[9] > 59) return null;
  const at = new Date(wall.getTime() - (date[7] === "+" ? 1 : -1) * (+date[8] * 60 + +date[9]) * 60_000).toISOString();
  const evidenceId = createHash("sha256").update(line).digest("hex");
  const id = request.pathname.match(/^\/api\/orders\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\/label$/i)?.[1];
  if (match[2] === "GET" && id) return { id: id.toLowerCase(), at, bulk: false, evidenceId };
  if (match[2] === "POST" && request.pathname === "/api/orders/labels") return { at, bulk: true, evidenceId };
  return null;
}

export function labelHistoryPatch(metadata: unknown, evidence: DownloadHistoryEvidence): Record<string, unknown> | null {
  const meta = (metadata ?? {}) as Record<string, unknown>;
  const valid = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
  const first = valid(meta.labelDownloadedAt), last = valid(meta.labelLastDownloadedAt);
  const patch: Record<string, unknown> = {};
  if (!first || evidence.firstAt < first) {
    patch.labelDownloadedAt = evidence.firstAt;
    patch.labelDownloadEvidence = { kind: evidence.kind, evidenceId: evidence.evidenceId };
  }
  if (!last || evidence.lastAt > last) patch.labelLastDownloadedAt = evidence.lastAt;
  return Object.keys(patch).length ? patch : null;
}
