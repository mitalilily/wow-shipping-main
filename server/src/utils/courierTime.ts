/**
 * Courier scan-timestamp parser.
 *
 * Every courier and aggregator stamps its scans in *Indian* wall-clock time,
 * and almost none of them says so:
 *
 *   Delhivery    "2026-08-22T14:31:07.000"      ISO shape, no `Z`, no offset
 *   Shiprocket   "2026-08-22 14:31:00"          space separator, no offset
 *   Xpressbees   "22-08-2026 14:31:07"          day-first, no offset
 *   Ekart        1755859267 / 1755859267000     epoch seconds *or* millis
 *
 * `new Date(s)` resolves an offset-less string against the *server's* zone.
 * Render runs UTC, so a 14:31 IST scan was being stored as 14:31Z — 19:31 IST —
 * and the timeline showed every event 5h30m ahead of when it happened, out of
 * order against the ones we stamped ourselves (cancel, manifest) which are real
 * instants. That is the "timing mismatch": two different clocks in one column.
 *
 * So: offset-bearing values are instants and pass through untouched; everything
 * else is read as a wall clock in IST. Epoch numbers are disambiguated by
 * magnitude. Anything that lands outside a plausible window is rejected
 * (`null`) rather than guessed at — the caller then falls back to `createdAt`,
 * which is at least honest about being our receipt time.
 */

/** +05:30 in minutes. India has no DST, so a fixed offset is exact. */
const IST_OFFSET_MINUTES = 330;

/** Scans older than this are a parse artefact (epoch 0, a 1970 default, …). */
const MIN_PLAUSIBLE_MS = Date.UTC(2015, 0, 1);

/**
 * Couriers occasionally send an EDD where a scan time belongs, and a mis-parsed
 * day-first date can land years out. A week of slack absorbs clock skew between
 * their servers and ours without letting a bogus value sort to the top forever.
 */
const MAX_FUTURE_SKEW_MS = 7 * 24 * 60 * 60 * 1000;

/** `Z` or `±HH:MM` / `±HHMM` — the value already knows its own zone. */
const HAS_OFFSET = /(z|[+-]\d{2}:?\d{2})$/i;

/** `YYYY-MM-DD` optionally followed by a time, with `T` or a space. */
const ISO_LOCAL = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?$/;

/**
 * `DD-MM-YYYY`, `DD/MM/YYYY`, `DD.MM.YYYY` and the space-separated
 * `DD MM YYYY` some Shiprocket accounts emit — all day-first, the Indian
 * convention, and all followed by an optional time.
 *
 * The space form is why this branch matters. `new Date("09 08 2026 17:57:25")`
 * reads month-first and returns 8 September; the scan was 9 August. Those rows
 * were landing a month in the *future* and pinning themselves to the top of
 * every timeline, which is the most visible half of the reported mismatch.
 */
const DMY_LOCAL = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4})(?:[T ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

function plausible(ms: number): Date | null {
  if (!Number.isFinite(ms)) return null;
  if (ms < MIN_PLAUSIBLE_MS) return null;
  if (ms > Date.now() + MAX_FUTURE_SKEW_MS) return null;
  return new Date(ms);
}

/** Build an instant from an IST wall-clock reading. */
function fromIstWallClock(
  y: number,
  mo: number,
  d: number,
  h: number,
  mi: number,
  s: number,
): Date | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, s);
  // Round-trip guard: Date.UTC happily rolls 31 Feb into March.
  const check = new Date(asUtc);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    return null;
  }
  return plausible(asUtc - IST_OFFSET_MINUTES * 60_000);
}

/**
 * Parse a courier-supplied timestamp into a real instant, or `null` when the
 * value is missing/unusable. Accepts strings, `Date`s and epoch numbers.
 */
export function parseCourierTimestamp(input: unknown): Date | null {
  if (input == null) return null;

  if (input instanceof Date) return plausible(input.getTime());

  if (typeof input === "number") return fromEpoch(input);

  if (typeof input !== "string") return null;

  const s = input.trim();
  if (!s) return null;

  // Bare digits → epoch. Seconds and millis are told apart by magnitude.
  if (/^\d{9,14}$/.test(s)) return fromEpoch(Number(s));

  // Already carries a zone → it is an instant; trust it verbatim.
  if (HAS_OFFSET.test(s)) return plausible(new Date(s).getTime());

  let m = s.match(ISO_LOCAL);
  if (m) {
    return fromIstWallClock(
      Number(m[1]), Number(m[2]), Number(m[3]),
      Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0),
    );
  }

  m = s.match(DMY_LOCAL);
  if (m) {
    let day = Number(m[1]);
    let month = Number(m[2]);
    // Day-first by policy (matches utils/normalizeDate.ts), flipped only when
    // field 2 cannot possibly be a month.
    if (month > 12 && day <= 12) [day, month] = [month, day];
    return fromIstWallClock(
      Number(m[3]), month, day,
      Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0),
    );
  }

  // Last resort — shapes like "Aug 22 2026 14:31". The engine reads these in
  // the server's zone, so shift the result onto IST to stay consistent with
  // every other wall-clock branch above.
  const loose = new Date(s);
  if (!Number.isNaN(loose.getTime())) {
    const serverOffsetMin = -loose.getTimezoneOffset();
    return plausible(loose.getTime() + (serverOffsetMin - IST_OFFSET_MINUTES) * 60_000);
  }

  return null;
}

function fromEpoch(n: number): Date | null {
  if (!Number.isFinite(n) || n <= 0) return null;
  // 1e11 seconds is year 5138; 1e11 millis is 1973. Anything below is seconds.
  return plausible(n < 1e11 ? n * 1000 : n);
}
