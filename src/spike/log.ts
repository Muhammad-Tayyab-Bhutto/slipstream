/** Spike-only logging helpers. Redacts personal fields and truncates, so logs stay small. */
const REDACT = new Set([
  'avatarUrls',
  'emailAddress',
  'displayName',
  'accountId',
  'self',
  'avatarUrl',
]);

export function sample(value: unknown, depth = 6): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return value.length > 1500 ? `${value.slice(0, 1500)}…` : value;
  if (typeof value !== 'object') return value;
  if (depth <= 0) return '…';
  if (Array.isArray(value)) {
    const items = value.slice(0, 2).map((v) => sample(v, depth - 1));
    return value.length > 2
      ? [...items, `(+${value.length - 2} more, length ${value.length})`]
      : items;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = REDACT.has(k) && typeof v === 'string' ? '<redacted>' : sample(v, depth - 1);
  }
  return out;
}

export function log(tag: string, data: unknown): void {
  const line = JSON.stringify({ tag, data: sample(data) });
  console.log(line.length > 12000 ? `${line.slice(0, 12000)}…[cut]` : line);
}
