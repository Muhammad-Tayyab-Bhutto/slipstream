export interface CarryOver {
  lines: string[];
  /** Rows beyond the cap that are summarised as "and N more". */
  more: number;
}

/**
 * Build the "Also changed since last alert" list. Newest first, one line per recorded change,
 * capped (default 5). `excludeKeys` removes rows for the alert being posted right now.
 */
export function buildCarryOver(
  rows: { key: string; summary?: string; at: number }[],
  options: { max?: number; excludeKeys?: string[] } = {},
): CarryOver {
  const max = options.max ?? 5;
  const skip = new Set(options.excludeKeys ?? []);
  const usable = rows
    .filter((r) => !skip.has(r.key) && r.summary && r.summary.trim().length > 0)
    .sort((a, b) => b.at - a.at);
  return {
    lines: usable.slice(0, max).map((r) => (r.summary as string).trim()),
    more: Math.max(0, usable.length - max),
  };
}

/** Plain text form: bullet lines plus "and N more". Empty string when there is nothing to show. */
export function formatCarryOver(c: CarryOver): string {
  if (c.lines.length === 0) return '';
  const body = c.lines.map((l) => `- ${l}`);
  if (c.more > 0) body.push(`- and ${c.more} more`);
  return ['Also changed since last alert:', ...body].join('\n');
}
