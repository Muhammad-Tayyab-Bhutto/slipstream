import { readIssues } from '../analysis/load';
import type { JiraClient } from '../jira/client';
import { watchedProjects } from '../jira/search';
import type {
  DashboardData,
  DashboardFilters,
  DashboardRow,
  SeverityName,
  TeamMatrixCell,
} from '../shared/dto';
import { severityOrder, worstOf } from '../shared/view';
import { toEpochSeconds } from '../storage';
import type { EdgeRecord, FieldIds, Repos, Settings } from '../storage';

export const PAGE_SIZE = 20;
/** The table shows the worst edges first and reads at most this many (storage read budget). */
export const EDGE_CAP = 500;

export interface DashboardDeps {
  jira: JiraClient;
  repos: Repos;
  settings: Settings;
  fieldIds: FieldIds;
  now: () => number;
  baseUrl?: string;
}

const label = (team: string | undefined, project: string) => team ?? `project ${project}`;
const toName = (e: EdgeRecord): SeverityName => e.severity as SeverityName;

/** Row-level filter and sort, pure so the table logic is testable. */
export function filterAndSort(edges: EdgeRecord[], f: DashboardFilters): EdgeRecord[] {
  const matches = edges.filter((e) => {
    if (f.severity && toName(e) !== f.severity) return false;
    if (f.project && e.blockerProject !== f.project && e.dependentProject !== f.project)
      return false;
    if (f.release && e.release !== f.release) return false;
    if (
      f.team &&
      label(e.blockerTeam, e.blockerProject) !== f.team &&
      label(e.dependentTeam, e.dependentProject) !== f.team
    )
      return false;
    return true;
  });
  const dir = f.descending === false ? -1 : 1;
  const bySeverity = (a: EdgeRecord, b: EdgeRecord) =>
    severityOrder[toName(b)] - severityOrder[toName(a)];
  const byDate = (a: EdgeRecord, b: EdgeRecord) =>
    (a.blockerEta ?? '9999').localeCompare(b.blockerEta ?? '9999');
  const cmp =
    f.sort === 'date'
      ? (a: EdgeRecord, b: EdgeRecord) => byDate(a, b) || bySeverity(a, b)
      : (a: EdgeRecord, b: EdgeRecord) => bySeverity(a, b) || byDate(a, b);
  return matches.sort(
    (a, b) =>
      dir * cmp(a, b) ||
      a.blockerKey.localeCompare(b.blockerKey) ||
      a.dependentKey.localeCompare(b.dependentKey),
  );
}

/** Blocking team to blocked team, with counts and the worst severity. Same-team edges are left out. */
export function buildMatrix(edges: EdgeRecord[]): TeamMatrixCell[] {
  const cells = new Map<string, TeamMatrixCell>();
  for (const e of edges) {
    const blocking = label(e.blockerTeam, e.blockerProject);
    const blocked = label(e.dependentTeam, e.dependentProject);
    if (!e.crossTeam || blocking === blocked) continue;
    const key = `${blocking}>${blocked}`;
    const cell = cells.get(key) ?? { blocking, blocked, count: 0, worst: 'none' as SeverityName };
    cell.count++;
    cell.worst = worstOf(cell.worst, toName(e));
    cells.set(key, cell);
  }
  return [...cells.values()].sort(
    (a, b) =>
      severityOrder[b.worst] - severityOrder[a.worst] ||
      b.count - a.count ||
      a.blocking.localeCompare(b.blocking),
  );
}

export async function getDashboard(
  filters: DashboardFilters,
  deps: DashboardDeps,
): Promise<DashboardData> {
  const { repos } = deps;
  const nowSec = toEpochSeconds(deps.now());
  const [counts, stale, slippedThisWeek, timeline, atRisk] = await Promise.all([
    repos.edges.countBySeverity(),
    repos.edges.countStale(),
    repos.slips.countSince(nowSec - 7 * 86_400),
    repos.slips.timeline(nowSec, 14),
    repos.edges.worstFirst(1, EDGE_CAP), // rank 1 and up: No ETA edges are included, the table can filter them out
  ]);

  const all = atRisk.items.map((i) => i.value).filter((e) => !e.restricted);
  const rows = filterAndSort(all, filters);
  const page = Math.max(0, filters.page ?? 0);
  const slice = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  // Summaries for the visible page only.
  const ids = [...new Set(slice.flatMap((e) => [e.blockerId, e.dependentId]))];
  const summaries = new Map<string, string>();
  if (ids.length > 0) {
    const read = await readIssues(
      {
        jira: deps.jira,
        fieldIds: deps.fieldIds,
        linkTypes: deps.settings.linkTypes,
        nowIso: new Date(deps.now()).toISOString(),
      },
      ids,
    );
    for (const [id, issue] of read.found) summaries.set(id, issue.summary);
  }
  const url = (key: string) =>
    deps.baseUrl
      ? `${deps.baseUrl.replace(/\/+$/, '')}/browse/${encodeURIComponent(key)}`
      : undefined;
  const view: DashboardRow[] = slice.map((e) => ({
    blockerKey: e.blockerKey,
    blockerSummary: summaries.get(e.blockerId) ?? e.blockerKey,
    dependentKey: e.dependentKey,
    dependentSummary: summaries.get(e.dependentId) ?? e.dependentKey,
    blockerUrl: url(e.blockerKey),
    dependentUrl: url(e.dependentKey),
    blockerTeam: label(e.blockerTeam, e.blockerProject),
    dependentTeam: label(e.dependentTeam, e.dependentProject),
    severity: toName(e),
    blockerEta: e.blockerEta,
    dependentEta: e.dependentEta,
    release: e.release,
    slip: e.lastSlipAt ? { from: e.lastSlipFrom, to: e.lastSlipTo, at: e.lastSlipAt } : undefined,
    projectedVia: e.projectedVia,
    stale: !!e.stale,
    accepted: e.acceptedEta !== undefined && e.acceptedEta === e.blockerEta,
  }));

  const uniq = (xs: (string | undefined)[]) =>
    [...new Set(xs.filter((x): x is string => !!x))].sort();
  return {
    counters: {
      critical: counts.critical,
      high: counts.high,
      watch: counts.watch,
      noEta: counts.noEta,
      stale: stale.count,
      slippedThisWeek,
      truncated: counts.truncated || stale.truncated,
    },
    rows: view,
    total: rows.length,
    page,
    pageSize: PAGE_SIZE,
    matrix: buildMatrix(all.filter((e) => severityOrder[toName(e)] >= severityOrder.watch)),
    timeline: timeline.days,
    options: {
      teams: uniq(
        all.flatMap((e) => [
          label(e.blockerTeam, e.blockerProject),
          label(e.dependentTeam, e.dependentProject),
        ]),
      ),
      projects: uniq(all.flatMap((e) => [e.blockerProject, e.dependentProject])),
      releases: uniq(all.map((e) => e.release)),
    },
    setup: {
      watchedProjects: watchedProjects(deps.settings).length,
      hasData: all.length > 0 || counts.critical + counts.high + counts.watch + counts.noEta > 0,
    },
    capped: atRisk.truncated,
  };
}
