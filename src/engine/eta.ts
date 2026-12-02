import { compareDates, toDateOnly } from './dates';
import type { Eta, IssueFacts } from './types';

/** Own planning data only (no parent). Returns undefined when nothing applies. */
function ownEta(facts: IssueFacts): Eta | undefined {
  const due = toDateOnly(facts.dueDate);
  if (due) return { date: due, source: 'dueDate' };

  const sprintDate = sprintEnd(facts);
  if (sprintDate) return { date: sprintDate, source: 'sprint' };

  const release = earliestReleaseDate(facts);
  if (release) return { date: release, source: 'fixVersion' };

  return undefined;
}

/** End date of the active sprint, else of the earliest future sprint. Closed sprints are ignored. */
function sprintEnd(facts: IssueFacts): string | undefined {
  const ends = (state: 'active' | 'future'): string[] =>
    facts.sprints
      .filter((s) => s.state === state)
      .map((s) => toDateOnly(s.endDate))
      .filter((d): d is string => d !== undefined)
      .sort(compareDates);

  const active = ends('active');
  // With several active sprints (rare), the issue finishes by the last one ends.
  if (active.length > 0) return active[active.length - 1];
  const future = ends('future');
  return future[0];
}

function earliestReleaseDate(facts: IssueFacts): string | undefined {
  const dates = facts.fixVersions
    .map((v) => toDateOnly(v.releaseDate))
    .filter((d): d is string => d !== undefined)
    .sort(compareDates);
  return dates[0];
}

/**
 * Planned finish date. Order: due date, sprint end, earliest fixVersion release date,
 * parent epic (same rules), unknown. Never throws. Parent chains are followed at most
 * twice and are cycle safe.
 */
export function resolveEta(facts: IssueFacts): Eta {
  return resolveWithParents(facts, new Set<string>(), 0);
}

const MAX_PARENT_HOPS = 2;

function resolveWithParents(facts: IssueFacts, seen: Set<string>, hops: number): Eta {
  seen.add(facts.id);
  const own = ownEta(facts);
  if (own) return own;

  const parent = facts.parent;
  if (parent && hops < MAX_PARENT_HOPS && !seen.has(parent.id)) {
    const viaParent = resolveWithParents(parent, seen, hops + 1);
    if (viaParent.date) {
      return { date: viaParent.date, source: 'epic', fromKey: viaParent.fromKey ?? parent.key };
    }
  }
  return { source: 'unknown' };
}

/**
 * Release date of an issue: earliest fixVersion release date, else the parent epic's
 * (same hop limit and cycle protection as the ETA).
 */
export function resolveReleaseDate(facts: IssueFacts): string | undefined {
  const seen = new Set<string>();
  let current: IssueFacts | undefined = facts;
  for (let hops = 0; current && hops <= MAX_PARENT_HOPS; hops++) {
    if (seen.has(current.id)) return undefined;
    seen.add(current.id);
    const date = earliestReleaseDate(current);
    if (date) return date;
    current = current.parent;
  }
  return undefined;
}
