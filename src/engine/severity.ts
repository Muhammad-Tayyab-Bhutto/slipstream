import { compareDates, daysBetween, toDateOnly } from './dates';
import type { Config, IssueFacts, Severity } from './types';

const RANK: Record<Severity, number> = { none: 0, watch: 1, high: 2, critical: 3 };

export const severityRank = (s: Severity): number => RANK[s];
export const compareSeverity = (a: Severity, b: Severity): number => RANK[a] - RANK[b];
export const maxSeverity = (a: Severity, b: Severity): Severity => (RANK[a] >= RANK[b] ? a : b);

export type SeverityReason =
  | 'resolved'
  | 'after-release'
  | 'after-dependent-eta'
  | 'blocker-eta-unknown'
  | 'thin-margin'
  | 'ok'
  | 'no-dependent-eta'
  | 'missing-data';

export interface EdgeEvaluation {
  severity: Severity;
  reason: SeverityReason;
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
 * watch:    blocker ETA unknown while the dependent has one, or margin under the threshold.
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
      ? { severity: 'watch', reason: 'blocker-eta-unknown' }
      : { severity: 'none', reason: 'no-dependent-eta' };
  }
  if (!dependentEta) return { severity: 'none', reason: 'no-dependent-eta' };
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
