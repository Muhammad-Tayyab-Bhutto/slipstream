import type { LinkTypeConfig } from '../engine';
import type { JiraClient } from '../jira/client';
import { attachParent, edgesFromLinks, issueFieldList, mapIssue } from '../jira/map';
import type { MappedIssue, MapContext } from '../jira/map';
import { jiraPath, withQuery } from '../jira/path';
import { searchPage } from '../jira/search';
import type { JiraError } from '../jira/types';
import type { FieldIds } from '../storage';

export interface LoadDeps {
  jira: JiraClient;
  fieldIds: FieldIds;
  linkTypes: LinkTypeConfig[];
  nowIso: string;
}

export interface Neighbourhood {
  /** Id of the focus issue as Jira reports it (callers may pass a key). */
  focusId: string;
  /** Issues read from Jira, keyed by id, with their parent epic attached to the facts. */
  issues: Map<string, MappedIssue>;
  /** Ids that were asked for but could not be read: deleted, or not visible to the app. */
  missing: Set<string>;
  /** True when the node cap stopped the walk. */
  truncated: boolean;
  /** A Jira call failed for a reason other than "not found". The load is incomplete. */
  error?: JiraError;
}

const SEARCH_CHUNK = 50;
/** How many ids absent from a search are re-read one by one before being called missing. */
const DIRECT_READS = 10;
const NUMERIC_ID = /^\d{1,18}$/;

const mapCtx = (deps: LoadDeps): MapContext => ({
  sprintFieldId: deps.fieldIds.sprintFieldId,
  teamFieldId: deps.fieldIds.teamFieldId,
  timeZone: deps.fieldIds.timeZone,
  nowIso: deps.nowIso,
});

const fieldsOf = (deps: LoadDeps) => issueFieldList(deps.fieldIds);

/** Read one issue directly (strongly consistent). 404 and 403 become `undefined`. */
export async function readIssue(
  deps: LoadDeps,
  idOrKey: string,
): Promise<{ issue?: MappedIssue; missing?: boolean; error?: JiraError }> {
  const res = await deps.jira.get<unknown>(
    withQuery(jiraPath`/rest/api/3/issue/${idOrKey}`, { fields: fieldsOf(deps) }),
  );
  if (res.ok) {
    const issue = mapIssue(res.data, mapCtx(deps));
    return issue ? { issue } : { missing: true };
  }
  if (res.error.kind === 'not-found' || res.error.kind === 'forbidden') return { missing: true };
  return { error: res.error };
}

/**
 * Read many issues by id with one search per 50. Search results can lag right after an issue is
 * created, so ids that are absent are re-read directly (a few of them) before being called missing.
 */
export async function readIssues(
  deps: LoadDeps,
  ids: string[],
): Promise<{ found: Map<string, MappedIssue>; missing: Set<string>; error?: JiraError }> {
  const found = new Map<string, MappedIssue>();
  const missing = new Set<string>();
  const valid = [...new Set(ids)].filter((id) => NUMERIC_ID.test(id));
  for (let i = 0; i < valid.length; i += SEARCH_CHUNK) {
    const chunk = valid.slice(i, i + SEARCH_CHUNK);
    const page = await searchPage(
      deps.jira,
      `id in (${chunk.join(', ')})`,
      fieldsOf(deps),
      undefined,
      SEARCH_CHUNK,
    );
    if (!page.ok) return { found, missing, error: page.error };
    for (const raw of page.data.issues ?? []) {
      const mapped = mapIssue(raw, mapCtx(deps));
      if (mapped) found.set(mapped.facts.id, mapped);
    }
  }
  let direct = 0;
  for (const id of valid) {
    if (found.has(id)) continue;
    if (direct++ >= DIRECT_READS) {
      missing.add(id);
      continue;
    }
    const one = await readIssue(deps, id);
    if (one.error) return { found, missing, error: one.error };
    if (one.issue) found.set(id, one.issue);
    else missing.add(id);
  }
  return { found, missing };
}

/**
 * Loads the focus issue and everything linked to it by a configured dependency link, up to
 * `maxDepth` hops in either direction, then the parent epics (for the ETA fallback).
 */
export async function loadNeighbourhood(
  deps: LoadDeps,
  focusId: string,
  options: { maxDepth?: number; maxNodes?: number } = {},
): Promise<Neighbourhood> {
  const maxDepth = options.maxDepth ?? 3;
  const maxNodes = options.maxNodes ?? 80;
  const result: Neighbourhood = {
    focusId,
    issues: new Map(),
    missing: new Set(),
    truncated: false,
  };

  const focus = await readIssue(deps, focusId);
  if (focus.error) return { ...result, error: focus.error };
  if (!focus.issue) return { ...result, missing: new Set([focusId]) };
  result.focusId = focus.issue.facts.id;
  result.issues.set(focus.issue.facts.id, focus.issue);

  let frontier = neighbourIds(focus.issue, deps.linkTypes);
  for (let depth = 1; depth <= maxDepth && frontier.length > 0; depth++) {
    const wanted = frontier.filter((id) => !result.issues.has(id) && !result.missing.has(id));
    const room = maxNodes - result.issues.size;
    if (wanted.length > room) result.truncated = true;
    const batch = wanted.slice(0, Math.max(0, room));
    if (batch.length === 0) break;
    const read = await readIssues(deps, batch);
    if (read.error) return { ...result, error: read.error };
    for (const m of read.missing) result.missing.add(m);
    const next: string[] = [];
    for (const [id, issue] of read.found) {
      result.issues.set(id, issue);
      next.push(...neighbourIds(issue, deps.linkTypes));
    }
    frontier = next;
  }

  const parentIds = [
    ...new Set(
      [...result.issues.values()]
        .map((i) => i.parentRef?.id)
        .filter((id): id is string => id !== undefined && !result.issues.has(id)),
    ),
  ].slice(0, maxNodes);
  const parents = parentIds.length > 0 ? await readIssues(deps, parentIds) : undefined;
  if (parents?.error) return { ...result, error: parents.error };
  for (const [id, issue] of result.issues) {
    const parentId = issue.parentRef?.id;
    if (!parentId) continue;
    const parent = parents?.found.get(parentId) ?? result.issues.get(parentId);
    result.issues.set(id, { ...issue, facts: attachParent(issue.facts, parent?.facts) });
  }
  return result;
}

function neighbourIds(issue: MappedIssue, types: LinkTypeConfig[]): string[] {
  return edgesFromLinks({ id: issue.facts.id, key: issue.facts.key }, issue.links, types).flatMap(
    (e) => (e.blockerId === issue.facts.id ? [e.dependentId] : [e.blockerId]),
  );
}
