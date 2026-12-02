export type CodRemittanceCycleType = "dplus" | "weekly";

export interface CodRemittanceCycle {
  type: CodRemittanceCycleType;
  cycleDays: number;
  weekday: number;
  holdDays: number;
}

export interface StoredCodRemittanceCycle {
  codRemittanceCycleType?: string | null;
  codRemittanceCycleDays?: number | null;
  codRemittanceCycleWeekday?: number | null;
  codRemittanceCycleHoldDays?: number | null;
}

const IST_OFFSET_MS = 330 * 60 * 1000;

function boundedInteger(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

export function readCodRemittanceCycle(value: StoredCodRemittanceCycle): CodRemittanceCycle {
  return {
    type: value.codRemittanceCycleType === "weekly" ? "weekly" : "dplus",
    cycleDays: boundedInteger(value.codRemittanceCycleDays, 7, 0, 365),
    weekday: boundedInteger(value.codRemittanceCycleWeekday, 5, 0, 6),
    holdDays: boundedInteger(value.codRemittanceCycleHoldDays, 7, 0, 30),
  };
}

function istCalendarDate(value: Date | string): Date | null {
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) return null;
  const shifted = new Date(instant.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
    shifted.getUTCDate(),
  ));
}

export function expectedRemittanceDate(
  collectedAt: Date | string | null | undefined,
  cycle: CodRemittanceCycle,
): Date | null {
  if (!collectedAt) return null;
  const result = istCalendarDate(collectedAt);
  if (!result) return null;

  if (cycle.type === "dplus") {
    result.setUTCDate(result.getUTCDate() + cycle.cycleDays);
    return result;
  }

  result.setUTCDate(result.getUTCDate() + cycle.holdDays);
  const daysUntilPayout = (cycle.weekday - result.getUTCDay() + 7) % 7;
  result.setUTCDate(result.getUTCDate() + daysUntilPayout);
  return result;
}

