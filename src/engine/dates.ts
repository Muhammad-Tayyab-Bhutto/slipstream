/** Date helpers. All dates are calendar dates as `YYYY-MM-DD` strings. No clocks, no time zones. */

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})/;

function toDayNumber(date: string): number {
  const m = DATE_RE.exec(date);
  if (!m) return NaN;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000;
}

/**
 * Normalise a Jira date or datetime to `YYYY-MM-DD`, or undefined if invalid.
 * A datetime keeps the calendar date as written (Jira writes sprint dates in the site's offset),
 * so no time zone conversion happens here.
 */
export function toDateOnly(input: string | null | undefined): string | undefined {
  if (!input) return undefined;
  const m = DATE_RE.exec(input);
  if (!m) return undefined;
  const day = toDayNumber(input);
  if (Number.isNaN(day)) return undefined;
  const normalised = new Date(day * 86_400_000).toISOString().slice(0, 10);
  const written = `${m[1]}-${m[2]}-${m[3]}`;
  return normalised === written ? written : undefined;
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: string, to: string): number {
  return toDayNumber(to) - toDayNumber(from);
}

export function addDays(date: string, days: number): string {
  return new Date((toDayNumber(date) + days) * 86_400_000).toISOString().slice(0, 10);
}

/** Negative if a is earlier, 0 if equal, positive if a is later. Inputs must be valid dates. */
export function compareDates(a: string, b: string): number {
  return toDayNumber(a) - toDayNumber(b);
}

export function laterOf(a: string, b: string): string {
  return compareDates(a, b) >= 0 ? a : b;
}
