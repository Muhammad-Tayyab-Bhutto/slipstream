import { severityRank } from '../engine';
import type { Severity } from '../engine';
import { ALL_BUCKET, ENTITY } from './schema';
import { compact, toEpochSeconds } from './records';
import type { AlertOutcome, AlertRecord } from './records';
import { batchDeleteAll, queryAll } from './ports';
import type { StoragePort } from './ports';

/** After this many failed posts the alert is no longer retried. */
export const MAX_ALERT_ATTEMPTS = 5;
/** Seconds to wait before attempt n+1 (index n-1): 30 s, 2 min, 10 min, 30 min, 2 h. */
export const BACKOFF_SECONDS = [30, 120, 600, 1800, 7200] as const;
/** A `pending` claim older than this is considered abandoned (crashed invocation). */
export const CLAIM_STALE_SECONDS = 120;

/** What an outbox row carries so the comment can be written later. */
export interface OutboxPayload {
  change: 'new' | 'severity' | 'eta';
  blockerEta?: string;
  dependentEta?: string;
  fromEta?: string;
  prevSeverity?: Severity;
  release?: string;
  projectedVia?: string;
}

export interface AlertBase {
  dependentId: string;
  dependentKey: string;
  blockerId: string;
  blockerKey: string;
  severity: Severity;
}

export type ClaimResult =
  | { claimed: true; record: AlertRecord }
  | {
      claimed: false;
      reason: 'already-sent' | 'in-progress' | 'gave-up' | 'suppressed';
      record: AlertRecord;
    };

const REF = (key: string) => ({ key, entity: ENTITY.alert });

function fresh(
  base: AlertBase,
  outcome: AlertOutcome,
  nowMs: number,
  extra: Partial<AlertRecord> = {},
): AlertRecord {
  const nowSec = toEpochSeconds(nowMs);
  return compact({
    ...base,
    severityRank: severityRank(base.severity),
    outcome,
    at: nowSec,
    updatedAt: nowSec,
    attempts: 0,
    included: false,
    bucket: ALL_BUCKET,
    ...extra,
  });
}

/**
 * Alert log with an idempotent claim per dedupe key. `claim` is the only way a poster gets the
 * right to post, so two invocations (sync demo path and the delayed event, or duplicate delivery)
 * cannot both post the same alert. New rows use FAIL_IF_EXISTS. Takeover of an existing row is
 * best effort (read then write); the window is tiny and the worst case is one duplicate comment.
 */
export class AlertRepo {
  constructor(private readonly port: StoragePort) {}

  get(key: string): Promise<AlertRecord | undefined> {
    return this.port.get<AlertRecord>(REF(key));
  }

  async claim(key: string, base: AlertBase, nowMs: number): Promise<ClaimResult> {
    const created = fresh(base, 'pending', nowMs, { attempts: 1 });
    if (await this.port.set(REF(key), created, { ifAbsent: true }))
      return { claimed: true, record: created };

    const existing = await this.get(key);
    if (!existing) {
      // Deleted between the two calls: try once more.
      return (await this.port.set(REF(key), created, { ifAbsent: true }))
        ? { claimed: true, record: created }
        : { claimed: false, reason: 'in-progress', record: created };
    }
    const nowSec = toEpochSeconds(nowMs);
    switch (existing.outcome) {
      case 'sent':
        return { claimed: false, reason: 'already-sent', record: existing };
      case 'suppressed:severity':
      case 'suppressed:accepted':
        return { claimed: false, reason: 'suppressed', record: existing };
      case 'pending':
        if (nowSec - existing.updatedAt < CLAIM_STALE_SECONDS) {
          return { claimed: false, reason: 'in-progress', record: existing };
        }
        break;
      case 'failed':
        if (existing.attempts >= MAX_ALERT_ATTEMPTS)
          return { claimed: false, reason: 'gave-up', record: existing };
        break;
      default: // suppressed:cooldown, resolved: free to claim
        break;
    }
    const taken: AlertRecord = {
      ...existing,
      outcome: 'pending',
      updatedAt: nowSec,
      attempts: existing.attempts + 1,
    };
    await this.port.set(REF(key), taken);
    return { claimed: true, record: taken };
  }

  /**
   * Put an alert in the outbox (outcome `queued`). A key that is already sent, queued or being
   * posted is left alone. Earlier suppressed or resolved rows for the same key are upgraded.
   */
  async enqueue(
    key: string,
    base: AlertBase,
    payload: OutboxPayload,
    nowMs: number,
    summary?: string,
  ): Promise<'queued' | 'exists'> {
    const row = fresh(
      base,
      'queued',
      nowMs,
      compact({
        ...payload,
        summary: summary?.slice(0, 200),
        nextAttemptAt: toEpochSeconds(nowMs),
      }),
    );
    if (await this.port.set(REF(key), row, { ifAbsent: true })) return 'queued';
    const existing = await this.get(key);
    if (!existing) return 'exists';
    const upgradable: AlertOutcome[] = ['suppressed:cooldown', 'suppressed:severity', 'resolved'];
    if (!upgradable.includes(existing.outcome)) return 'exists';
    await this.port.set(REF(key), { ...row, at: existing.at, attempts: existing.attempts });
    return 'queued';
  }

  /** Rows ready to post: queued and due, plus rows stuck in `pending` after a crash. Oldest first. */
  async due(nowMs: number, limit = 50): Promise<{ key: string; value: AlertRecord }[]> {
    const nowSec = toEpochSeconds(nowMs);
    const queued = await this.port.query<AlertRecord>({
      entity: ENTITY.alert,
      index: 'by-outcome',
      partition: ['queued'],
      limit: 100,
    });
    const stuck = await this.port.query<AlertRecord>({
      entity: ENTITY.alert,
      index: 'by-outcome',
      partition: ['pending'],
      limit: 50,
    });
    return [
      ...queued.items.filter((r) => (r.value.nextAttemptAt ?? 0) <= nowSec),
      ...stuck.items.filter((r) => nowSec - r.value.updatedAt >= CLAIM_STALE_SECONDS),
    ].slice(0, limit);
  }

  /** Earliest time (epoch seconds) a queued row becomes due again, if any are waiting. */
  async nextDueAt(): Promise<number | undefined> {
    const queued = await this.port.query<AlertRecord>({
      entity: ENTITY.alert,
      index: 'by-outcome',
      partition: ['queued'],
      limit: 100,
    });
    const times = queued.items.map((r) => r.value.nextAttemptAt ?? 0);
    return times.length ? Math.min(...times) : undefined;
  }

  /** A post failed: back to the outbox with a delay, or give up after MAX_ALERT_ATTEMPTS. Returns the final outcome. */
  async markRetry(key: string, reason: string, nowMs: number): Promise<'queued' | 'failed'> {
    const existing = await this.get(key);
    if (!existing || existing.outcome === 'sent') return 'failed';
    const nowSec = toEpochSeconds(nowMs);
    if (existing.attempts >= MAX_ALERT_ATTEMPTS) {
      await this.port.set(REF(key), {
        ...existing,
        outcome: 'failed',
        reason: reason.slice(0, 100),
        updatedAt: nowSec,
      });
      return 'failed';
    }
    const wait =
      BACKOFF_SECONDS[Math.min(existing.attempts, BACKOFF_SECONDS.length) - 1] ??
      BACKOFF_SECONDS[BACKOFF_SECONDS.length - 1]!;
    await this.port.set(REF(key), {
      ...existing,
      outcome: 'queued',
      reason: reason.slice(0, 100),
      updatedAt: nowSec,
      nextAttemptAt: nowSec + wait,
    });
    return 'queued';
  }

  async markSent(key: string, commentId: string | undefined, nowMs: number): Promise<void> {
    const existing = await this.get(key);
    if (!existing) return;
    const nowSec = toEpochSeconds(nowMs);
    await this.port.set(
      REF(key),
      compact({
        ...existing,
        outcome: 'sent' as const,
        commentId,
        sentAt: nowSec,
        updatedAt: nowSec,
      }),
    );
  }

  async markFailed(key: string, reason: string, nowMs: number): Promise<void> {
    const existing = await this.get(key);
    if (!existing || existing.outcome === 'sent') return;
    await this.port.set(REF(key), {
      ...existing,
      outcome: 'failed',
      reason: reason.slice(0, 100),
      updatedAt: toEpochSeconds(nowMs),
    });
  }

  /**
   * Record a suppression. Never overwrites a `sent` row. For `suppressed:cooldown` the one-line
   * summary is stored for the "Also changed since last alert" list.
   */
  async markSuppressed(
    key: string,
    base: AlertBase,
    outcome: Extract<AlertOutcome, `suppressed:${string}`>,
    nowMs: number,
    details: { reason?: string; summary?: string } = {},
  ): Promise<void> {
    const existing = await this.get(key);
    if (existing?.outcome === 'sent') return;
    const nowSec = toEpochSeconds(nowMs);
    const summary = details.summary?.slice(0, 200);
    if (existing) {
      await this.port.set(
        REF(key),
        compact({
          ...existing,
          outcome,
          reason: details.reason,
          summary: summary ?? existing.summary,
          updatedAt: nowSec,
          included: false,
        }),
      );
    } else {
      await this.port.set(
        REF(key),
        fresh(base, outcome, nowMs, compact({ reason: details.reason, summary })),
      );
    }
  }

  async markIncluded(keys: string[], nowMs: number): Promise<void> {
    await this.patchMany(keys, nowMs, (r) => ({ ...r, included: true }));
  }

  async markResolved(keys: string[], nowMs: number): Promise<void> {
    await this.patchMany(keys, nowMs, (r) =>
      r.outcome === 'sent' ? r : { ...r, outcome: 'resolved' },
    );
  }

  private async patchMany(
    keys: string[],
    nowMs: number,
    patch: (r: AlertRecord) => AlertRecord,
  ): Promise<void> {
    const nowSec = toEpochSeconds(nowMs);
    for (const key of keys) {
      const existing = await this.get(key);
      if (existing) await this.port.set(REF(key), { ...patch(existing), updatedAt: nowSec });
    }
  }

  /** Newest alerts of a dependent (all outcomes), up to `limit`. */
  async listForDependent(
    dependentId: string,
    limit = 50,
  ): Promise<{ key: string; value: AlertRecord }[]> {
    const page = await this.port.query<AlertRecord>({
      entity: ENTITY.alert,
      index: 'by-dependent',
      partition: [dependentId],
      sort: 'DESC',
      limit,
    });
    return page.items;
  }

  /** When the last alert was posted on this dependent (epoch seconds), for the cooldown. */
  async lastSentAt(dependentId: string): Promise<number | undefined> {
    const rows = await this.listForDependent(dependentId, 50);
    const sent = rows
      .map((r) => r.value)
      .filter((r) => r.outcome === 'sent' && r.sentAt !== undefined);
    return sent.length ? Math.max(...sent.map((r) => r.sentAt as number)) : undefined;
  }

  /** Suppressed-by-cooldown rows not yet shown in a comment, oldest first. */
  async pendingCooldown(dependentId: string): Promise<{ key: string; value: AlertRecord }[]> {
    const rows = await this.listForDependent(dependentId, 100);
    return rows
      .filter((r) => r.value.outcome === 'suppressed:cooldown' && !r.value.included)
      .sort((a, b) => a.value.at - b.value.at);
  }

  /** Dependents that have cooldown-suppressed rows, for the daily safety net. */
  async dependentsWithPendingCooldown(cap = 500): Promise<string[]> {
    const page = await queryAll<AlertRecord>(
      this.port,
      { entity: ENTITY.alert, index: 'by-outcome', partition: ['suppressed:cooldown'] },
      cap,
    );
    return [
      ...new Set(page.items.filter((r) => !r.value.included).map((r) => r.value.dependentId)),
    ];
  }

  async listRecent(limit = 50, cursor?: string) {
    return this.port.query<AlertRecord>({
      entity: ENTITY.alert,
      index: 'by-time',
      partition: [ALL_BUCKET],
      sort: 'DESC',
      limit,
      cursor,
    });
  }

  async prune(beforeSec: number, maxRows = 200): Promise<number> {
    // Forge allows at most 100 rows per query page (verified live), so read in pages.
    const page = await queryAll<AlertRecord>(
      this.port,
      {
        entity: ENTITY.alert,
        index: 'by-time',
        partition: [ALL_BUCKET],
        range: { op: 'lt', value: beforeSec },
      },
      maxRows,
    );
    await batchDeleteAll(
      this.port,
      page.items.map((i) => ({ key: i.key, entity: ENTITY.alert })),
    );
    return page.items.length;
  }

  /** Demo rewind: forget every alert row of the given dependents so the same state can alert again. */
  async clearForDependents(dependentIds: string[]): Promise<number> {
    let removed = 0;
    for (const id of dependentIds) {
      const rows = await queryAll<AlertRecord>(
        this.port,
        { entity: ENTITY.alert, index: 'by-dependent', partition: [id] },
        500,
      );
      await batchDeleteAll(
        this.port,
        rows.items.map((r) => ({ key: r.key, entity: ENTITY.alert })),
      );
      removed += rows.items.length;
    }
    return removed;
  }
}
