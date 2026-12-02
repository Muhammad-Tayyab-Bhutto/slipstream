import { compareDates } from './dates';
import type { Eta, IssueFacts, Snapshot, SlipEvent, SlipField, SlipKind } from './types';
import { toDateOnly } from './dates';

export function snapshotOf(facts: IssueFacts, eta: Eta): Snapshot {
  return {
    issueId: facts.id,
    key: facts.key,
    eta: eta.date,
    etaSource: eta.source,
    statusCategory: facts.statusCategory,
    dueDate: toDateOnly(facts.dueDate),
    sprintIds: facts.sprints.map((s) => s.id).sort((a, b) => a - b),
    versionIds: facts.fixVersions.map((v) => v.id).sort(),
  };
}

const sameList = <T>(a: T[], b: T[]): boolean =>
  a.length === b.length && a.every((value, i) => value === b[i]);

/**
 * Compare two snapshots of the same issue. Returns a slip or undefined.
 * - regress: status category went back to "new" from in-progress or done.
 * - punt: sprint or version removed, and the ETA did not improve.
 * - later: ETA moved later, or went from known to unknown.
 * First sight (no previous snapshot) and resolved issues never slip.
 * Precedence when several apply: regress, punt, later.
 */
export function detectSlip(prev: Snapshot | undefined, next: Snapshot): SlipEvent | undefined {
  if (!prev) return undefined;
  if (next.statusCategory === 'done') return undefined;

  const fields: SlipField[] = [];
  if (prev.statusCategory !== next.statusCategory) fields.push('status');
  if (!sameList(prev.sprintIds, next.sprintIds)) fields.push('sprint');
  if (!sameList(prev.versionIds, next.versionIds)) fields.push('fixVersions');
  if (prev.dueDate !== next.dueDate) fields.push('dueDate');

  const regress = prev.statusCategory !== 'new' && next.statusCategory === 'new';
  const sprintRemoved = prev.sprintIds.length > 0 && next.sprintIds.length === 0;
  const versionRemoved = prev.versionIds.length > 0 && next.versionIds.length === 0;

  const etaImproved =
    next.eta !== undefined && (prev.eta === undefined || compareDates(next.eta, prev.eta) <= 0);
  const etaLater =
    prev.eta !== undefined && (next.eta === undefined || compareDates(next.eta, prev.eta) > 0);

  let kind: SlipKind | undefined;
  if (regress) kind = 'regress';
  else if ((sprintRemoved || versionRemoved) && !etaImproved) kind = 'punt';
  else if (etaLater) kind = 'later';

  if (!kind) return undefined;
  return { issueId: next.issueId, key: next.key, kind, fromEta: prev.eta, toEta: next.eta, fields };
}
