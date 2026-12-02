type RateSnapshot = Record<string, unknown>;

const MONEY_KEYS_TO_ZERO_ON_CANCEL = [
  "forward",
  "freightCharge",
  "totalCharge",
  "total",
  "baseFreight",
  "codCharges",
  "otherCharges",
] as const;

export function zeroCancelledRateSnapshot(rateSnapshot: unknown): unknown {
  if (!rateSnapshot || typeof rateSnapshot !== "object" || Array.isArray(rateSnapshot)) {
    return rateSnapshot ?? null;
  }

  const rate = { ...(rateSnapshot as RateSnapshot) };
  for (const key of MONEY_KEYS_TO_ZERO_ON_CANCEL) {
    if (key in rate) rate[key] = 0;
  }
  return rate;
}

export function normalizeRateSnapshotForStatus(status: string, rateSnapshot: unknown): unknown {
  return status === "cancelled" ? zeroCancelledRateSnapshot(rateSnapshot) : (rateSnapshot ?? null);
}

export function preserveOriginalRateInMetadata(
  metadata: unknown,
  originalRateSnapshot: unknown,
): Record<string, unknown> {
  const meta = metadata && typeof metadata === "object" && !Array.isArray(metadata)
    ? { ...(metadata as Record<string, unknown>) }
    : {};

  if (!("cancelledOriginalRateSnapshot" in meta)) {
    meta.cancelledOriginalRateSnapshot = originalRateSnapshot ?? null;
  }
  return meta;
}
