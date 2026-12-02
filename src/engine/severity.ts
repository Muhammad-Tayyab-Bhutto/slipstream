import { compareDates, daysBetween, toDateOnly } from './dates';
import type { Config, IssueFacts, Severity } from './types';

const RANK: Record<Severity, number> = { none: 0, 'no-eta': 1, watch: 2, high: 3, critical: 4 };

/** Severities that count as real risk and may alert. `no-eta` and `none` never do. */
export const AT_RISK_SEVERITIES = ['watch', 'high', 'critical'] as const;
export type AtRiskSeverity = (typeof AT_RISK_SEVERITIES)[number];
export const isAtRisk = (s: Severity): s is AtRiskSeverity => RANK[s] >= RANK.watch;

export const severityRank = (s: Severity): number => RANK[s];
export const compareSeverity = (a: Severity, b: Severity): number => RANK[a] - RANK[b];
export const maxSeverity = (a: Severity, b: Severity): Severity => (RANK[a] >= RANK[b] ? a : b);

export type SeverityReason =
  | 'resolved'
  | 'after-release'
  | 'after-dependent-eta'
  | 'blocker-eta-unknown'
  | 'dependent-eta-unknown'
  | 'thin-margin'
  | 'ok'
  | 'both-eta-unknown'
  | 'missing-data';

export interface EdgeEvaluation {
  severity: Severity;
  reason: SeverityReason;
  /** For `no-eta`: which side has no date. */
  missing?: 'blocker' | 'dependent';
  /** Days between blocker ETA and dependent ETA (dependent minus blocker). Absent if either is unknown. */
  marginDays?: number;
}

export interface EdgeInput {
  blockerDone: boolean;
  /** Projected ETA of the blocker (`YYYY-MM-DD`), undefined when unknown. */
  blockerEta?: string;
  dependentDone: boolean;
  dependentEta?: string;
  dependentRelease?: string;
}

/**
 * Severity of one dependency edge.
 * critical: blocker ETA after the dependent's release date.
 * high:     blocker ETA after the dependent's ETA.
 * watch:    margin under the threshold.
 * no-eta:   exactly one side has no ETA, so the pair cannot be compared (not a risk level, never
 *            alerts). `missing` says which side to fix. Both sides unknown is `none`.
 */
export function evaluateEdgeInput(input: EdgeInput, config: Config): EdgeEvaluation {
  if (input.blockerDone || input.dependentDone) return { severity: 'none', reason: 'resolved' };

  const blockerEta = toDateOnly(input.blockerEta);
  const dependentEta = toDateOnly(input.dependentEta);
  const release = toDateOnly(input.dependentRelease);
  const marginDays = blockerEta && dependentEta ? daysBetween(blockerEta, dependentEta) : undefined;

  if (blockerEta && release && compareDates(blockerEta, release) > 0) {
    return { severity: 'critical', reason: 'after-release', marginDays };
  }
  if (!blockerEta) {
    return dependentEta
      ? { severity: 'no-eta', reason: 'blocker-eta-unknown', missing: 'blocker' }
      : { severity: 'none', reason: 'both-eta-unknown' };
  }
  if (!dependentEta) {
    return { severity: 'no-eta', reason: 'dependent-eta-unknown', missing: 'dependent' };
  }
  if (compareDates(blockerEta, dependentEta) > 0) {
    return { severity: 'high', reason: 'after-dependent-eta', marginDays };
  }
  if (marginDays !== undefined && marginDays < config.watchMarginDays) {
    return { severity: 'watch', reason: 'thin-margin', marginDays };
  }
  return { severity: 'none', reason: 'ok', marginDays };
}

/** True when an unresolved issue has not been updated for at least `staleDays` days. */
export function isStale(facts: IssueFacts, now: Date, staleDays: number): boolean {
  if (facts.statusCategory === 'done') return false;
  const updated = Date.parse(facts.updatedAt);
  if (Number.isNaN(updated)) return false;
  return now.getTime() - updated >= staleDays * 86_400_000;
}
