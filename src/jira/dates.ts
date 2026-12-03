/**
 * Date helpers for turning Jira timestamps into the calendar dates the engine compares.
 * Verified on a live site: sprint start/end dates are UTC instants ("2024-04-30T00:00:00.000Z"),
 * issue `updated` is "2026-12-02T11:44:05.494-0500" (offset without a colon), and
 * `GET /rest/api/3/serverInfo` reports the site's `serverTimeZone` ("Etc/UTC" on the test site).
 */

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Accept "-0500" as well as "-05:00" offsets so every runtime parses the string. */
export function normalizeOffset(input: string): string {
  return input.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
}

/** ISO string in UTC, or the fallback when the input cannot be parsed. */
export function normalizeTimestamp(input: unknown, fallbackIso: string): string {
  if (typeof input !== 'string') return fallbackIso;
  const ms = Date.parse(normalizeOffset(input));
  return Number.isNaN(ms) ? fallbackIso : new Date(ms).toISOString();
}

function validDateOnly(input: string): string | undefined {
  const m = DATE_ONLY.exec(input);
  if (!m) return undefined;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(ms).toISOString().slice(0, 10) === input ? input : undefined;
}

/**
 * Calendar date (`YYYY-MM-DD`) of a Jira date or instant in the given IANA time zone.
 * Date-only strings are returned as they are. Invalid input gives undefined; an unknown time zone
 * falls back to UTC.
 */
export function toSiteDate(input: unknown, timeZone = 'UTC'): string | undefined {
  if (typeof input !== 'string' || input.trim() === '') return undefined;
  const dateOnly = validDateOnly(input);
  if (dateOnly) return dateOnly;
  const ms = Date.parse(normalizeOffset(input));
  if (Number.isNaN(ms)) return undefined;
  return formatDate(ms, timeZone);
}

function formatDate(ms: number, timeZone: string): string {
  const make = (tz: string) =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = make(timeZone).formatToParts(ms);
  } catch {
    parts = make('UTC').formatToParts(ms);
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
