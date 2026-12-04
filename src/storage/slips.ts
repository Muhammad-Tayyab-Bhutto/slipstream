import { severityRank } from '../engine';
import type { Severity, SlipEvent } from '../engine';
import { ALL_BUCKET, ENTITY } from './schema';
import { compact, toEpochSeconds } from './records';
import type { SlipRecord } from './records';
import { batchDeleteAll, queryAll } from './ports';
import type { QueryPage, StoragePort } from './ports';

export const slipKey = (
  issueId: string,
  toEta: string | undefined,
  kind: string,
  at: number,
): string => `${issueId}:${toEta ?? 'unknown'}:${kind}:${at}`;

export function toSlipRecord(
  slip: SlipEvent,
  context: { nowMs: number; maxSeverity: Severity; affectedCount: number },
): { key: string; record: SlipRecord } {
  const at = toEpochSeconds(context.nowMs);
  return {
    key: slipKey(slip.issueId, slip.toEta, slip.kind, at),
    record: compact({
      issueId: slip.issueId,
      issueKey: slip.key,
      kind: slip.kind,
      fields: slip.fields,
      fromEta: slip.fromEta,
      toEta: slip.toEta,
      maxSeverity: context.maxSeverity,
      severityRank: severityRank(context.maxSeverity),
      affectedCount: context.affectedCount,
      at,
      bucket: ALL_BUCKET,
    }),
  };
}

export interface TimelineDay {
  /** UTC calendar day, `YYYY-MM-DD`. */
  day: string;
  count: number;
  /** Slips that raised at least one edge to a risk level (watch or worse). */
  atRisk: number;
}

/** Group slips into the last `days` UTC days, oldest first, zero-filled. Pure. */
export function buildTimeline(
  slips: Pick<SlipRecord, 'at' | 'severityRank'>[],
  nowSec: number,
  days = 14,
): TimelineDay[] {
  const dayMs = 86_400_000;
  const startOfToday = Math.floor((nowSec * 1000) / dayMs) * dayMs;
  const out: TimelineDay[] = [];
  for (let i = days - 1; i >= 0; i--) {
    out.push({
      day: new Date(startOfToday - i * dayMs).toISOString().slice(0, 10),
      count: 0,
      atRisk: 0,
    });
  }
  const index = new Map(out.map((d, i) => [d.day, i] as const));
  for (const slip of slips) {
    const i = index.get(new Date(slip.at * 1000).toISOString().slice(0, 10));
    if (i === undefined) continue;
    const bucket = out[i];
    if (!bucket) continue;
    bucket.count++;
    if (slip.severityRank >= severityRank('watch')) bucket.atRisk++;
  }
  return out;
}

export class SlipRepo {
  constructor(private readonly port: StoragePort) {}

  /** Stores a slip. Re-recording the same slip in the same second is a no-op. */
  async record(key: string, record: SlipRecord): Promise<boolean> {
    return this.port.set({ key, entity: ENTITY.slip }, record, { ifAbsent: true });
  }

  /** Newest first. */
  listSince(sinceSec: number, limit = 100, cursor?: string): Promise<QueryPage<SlipRecord>> {
    return this.port.query<SlipRecord>({
      entity: ENTITY.slip,
      index: 'by-time',
      partition: [ALL_BUCKET],
      range: { op: 'gte', value: sinceSec },
      sort: 'DESC',
      limit,
      cursor,
    });
  }

  /** How many slips happened since `sinceSec` (counted up to `cap`). */
  async countSince(sinceSec: number, cap = 500): Promise<number> {
    let count = 0;
    let cursor: string | undefined;
    do {
      const page = await this.listSince(sinceSec, Math.min(100, cap - count), cursor);
      count += page.items.length;
      cursor = page.nextCursor;
    } while (cursor && count < cap);
    return count;
  }

  async latestForIssue(issueId: string): Promise<SlipRecord | undefined> {
    const page = await this.port.query<SlipRecord>({
      entity: ENTITY.slip,
      index: 'by-issue',
      partition: [issueId],
      sort: 'DESC',
      limit: 1,
    });
    return page.items[0]?.value;
  }

  /** Slips of the last `days` days grouped per day, from at most `cap` rows. */
  async timeline(
    nowSec: number,
    days = 14,
    cap = 1000,
  ): Promise<{ days: TimelineDay[]; truncated: boolean }> {
    const rows: SlipRecord[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.listSince(
        nowSec - days * 86_400,
        Math.min(100, cap - rows.length),
        cursor,
      );
      rows.push(...page.items.map((i) => i.value));
      cursor = page.nextCursor;
    } while (cursor && rows.length < cap);
    return { days: buildTimeline(rows, nowSec, days), truncated: cursor !== undefined };
  }

  /** Delete slips older than `beforeSec`, at most `maxRows` per call. Returns how many were deleted. */
  async prune(beforeSec: number, maxRows = 200): Promise<number> {
    // Forge allows at most 100 rows per query page (verified live), so read in pages.
    const page = await queryAll<SlipRecord>(
      this.port,
      {
        entity: ENTITY.slip,
        index: 'by-time',
        partition: [ALL_BUCKET],
        range: { op: 'lt', value: beforeSec },
      },
      maxRows,
    );
    await batchDeleteAll(
      this.port,
      page.items.map((i) => ({ key: i.key, entity: ENTITY.slip })),
    );
    return page.items.length;
  }
}
