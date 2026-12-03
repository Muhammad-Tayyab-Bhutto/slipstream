import { alertKey, compareDates, isAtRisk, severityRank } from '../engine';
import type { Severity } from '../engine';
import type { EdgeChange } from '../analysis/analyze';
import type { AlertRecord, Settings } from '../storage';
import { MAX_ALERT_ATTEMPTS } from '../storage/alerts';
import { cooldownEndsAtMs, isCoolingDown } from './cooldown';

/** What caused the analysis. Only some causes may alert on an edge seen for the first time. */
export type Trigger = 'slip' | 'link-created' | 'refresh';

export type Decision =
  | {
      action: 'none';
      reason: 'not-at-risk' | 'baseline' | 'improved' | 'already-handled' | 'restricted';
    }
  | { action: 'record'; outcome: 'suppressed:severity' | 'suppressed:accepted' }
  | { action: 'cooldown'; endsAtMs: number }
  | { action: 'queue' };

export interface PolicyInput {
  change: EdgeChange;
  settings: Pick<Settings, 'alertSeverities' | 'cooldownMinutes'>;
  trigger: Trigger;
  nowMs: number;
  /** Epoch seconds of the last comment posted on the dependent. */
  lastSentAtSec?: number;
  /** Alert-log row for this change's dedupe key, if any. */
  existing?: Pick<AlertRecord, 'outcome' | 'attempts'>;
  /** Demo actions skip the cooldown, never the duplicate check. */
  bypassCooldown?: boolean;
}

export const keyOf = (c: EdgeChange): string =>
  alertKey(c.after.blockerId, c.after.dependentId, c.after.blockerEta, c.after.severity);

/** Worse means: newly at risk, a higher severity, or the same severity with a later blocker ETA. */
export function isWorse(c: EdgeChange): boolean {
  if (!c.before) return true;
  const rankNow = severityRank(c.after.severity);
  const rankBefore = severityRank(c.before.severity);
  if (rankNow !== rankBefore) return rankNow > rankBefore;
  const a = c.after.blockerEta;
  const b = c.before.blockerEta;
  return !!a && !!b && compareDates(a, b) > 0;
}

/** Pure alert policy: should this edge change post a comment, be recorded as suppressed, wait for the cooldown, or be ignored. */
export function decideAlert(input: PolicyInput): Decision {
  const { change, settings, nowMs } = input;
  const after = change.after;
  if (after.restricted) return { action: 'none', reason: 'restricted' };
  if (!isAtRisk(after.severity)) return { action: 'none', reason: 'not-at-risk' };
  if (change.kind === 'new' && input.trigger !== 'link-created')
    return { action: 'none', reason: 'baseline' };
  if (change.kind !== 'new' && !isWorse(change)) return { action: 'none', reason: 'improved' };

  if (!settings.alertSeverities.includes(after.severity as Exclude<Severity, 'none' | 'no-eta'>)) {
    return { action: 'record', outcome: 'suppressed:severity' };
  }
  if (change.before?.acceptedEta !== undefined && change.before.acceptedEta === after.blockerEta) {
    return { action: 'record', outcome: 'suppressed:accepted' };
  }
  const ex = input.existing;
  if (
    ex &&
    (ex.outcome === 'sent' ||
      ex.outcome === 'queued' ||
      ex.outcome === 'pending' ||
      (ex.outcome === 'failed' && ex.attempts >= MAX_ALERT_ATTEMPTS))
  ) {
    return { action: 'none', reason: 'already-handled' };
  }
  if (
    !input.bypassCooldown &&
    isCoolingDown(
      nowMs,
      input.lastSentAtSec === undefined ? undefined : input.lastSentAtSec * 1000,
      settings.cooldownMinutes,
    )
  ) {
    return {
      action: 'cooldown',
      endsAtMs: cooldownEndsAtMs((input.lastSentAtSec as number) * 1000, settings.cooldownMinutes),
    };
  }
  return { action: 'queue' };
}

const LABEL: Record<string, string> = { critical: 'Critical', high: 'High', watch: 'Watch' };

/** One line for the "Also changed since last alert" list. No personal data. */
export function summaryLine(c: EdgeChange): string {
  const label = LABEL[c.after.severity] ?? c.after.severity;
  const eta = c.after.blockerEta ? `now projected ${c.after.blockerEta}` : 'ETA unknown';
  return `${c.after.dependentKey} is blocked by ${c.after.blockerKey}, ${eta} (${label})`;
}
