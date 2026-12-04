import { jiraPath } from '../jira/path';
import { watchedProjects } from '../jira/search';
import { getDashboard } from '../services/dashboard';
import type { DashboardDeps } from '../services/dashboard';
import { getPanelData } from '../services/panel';
import type { PanelDeps } from '../services/panel';
import type { RiskRow, SeverityName } from '../shared/dto';
import { severityOrder } from '../shared/view';

/**
 * The three read-only Rovo actions. Plain functions over the same services as the issue panel and
 * the dashboard, so the agent can never say something the UI would not. Inputs come from an LLM and
 * are validated here; nothing in them is trusted for access control (Jira decides what is visible).
 */
export type ActionOutput<T> = ({ ok: true } & T) | { ok: false; message: string };

const ISSUE_KEY = /^[A-Z][A-Z0-9_]{1,19}-[1-9][0-9]{0,8}$/;
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,19}$/;
const MAX_ROWS = 15;

/** Accepts " slipplat-1 " and returns "SLIPPLAT-1". Anything else is rejected. */
export function parseIssueKey(input: unknown): string | undefined {
  if (typeof input !== 'string') return undefined;
  const key = input.trim().toUpperCase();
  return ISSUE_KEY.test(key) ? key : undefined;
}

/** The key the user typed, or the issue they are looking at when the agent runs inside an issue. */
function keyFrom(payload: unknown): string | undefined {
  const p = (payload ?? {}) as { issueKey?: unknown; context?: { jira?: { issueKey?: unknown } } };
  return parseIssueKey(p.issueKey) ?? parseIssueKey(p.context?.jira?.issueKey);
}

const BAD_KEY: { ok: false; message: string } = {
  ok: false,
  message:
    'I need an issue key such as SLIPPLAT-1 (letters, a hyphen and a number). Ask the user which issue they mean.',
};

interface RowOut {
  key: string;
  summary: string;
  team?: string;
  owner?: string;
  severity: SeverityName;
  projectedBlockerEta?: string;
  projectedVia?: string;
  dependentEta?: string;
  release?: string;
  slippedFrom?: string;
  accepted?: boolean;
  restricted?: boolean;
  whoToTalkTo?: { team?: string; source: string; people: string[] };
}
const rowOut = (r: RiskRow): RowOut => ({
  key: r.key,
  summary: r.summary,
  team: r.team,
  owner: r.owner,
  severity: r.severity,
  projectedBlockerEta: r.blockerEta,
  projectedVia: r.projectedVia,
  dependentEta: r.dependentEta,
  release: r.release,
  slippedFrom: r.slip?.from,
  accepted: r.accepted || undefined,
  restricted: r.restricted || undefined,
  whoToTalkTo: r.talkTo
    ? {
        team: r.talkTo.team,
        source: r.talkTo.source,
        people: r.talkTo.people.map((p) =>
          p.role === 'member' ? p.name : `${p.name} (${p.role})`,
        ),
      }
    : undefined,
});
const strip = <T extends object>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/** get-dependency-risk: what blocks an issue, what it blocks, and how risky each link is. */
export async function getDependencyRisk(payload: unknown, deps: PanelDeps) {
  const key = keyFrom(payload);
  if (!key) return BAD_KEY;
  const r = await getPanelData(key, deps);
  if (!r.ok) return { ok: false as const, message: r.message };
  const d = r.data;
  return {
    ok: true as const,
    issue: { key: d.issueKey, summary: d.summary },
    blockedBy: d.blockedBy.slice(0, MAX_ROWS).map((x) => strip(rowOut(x))),
    blocking: d.blocking.slice(0, MAX_ROWS).map((x) => strip(rowOut(x))),
    affectedTeams: d.affectedTeams,
    explanation: d.explanation,
    notes: [
      d.unwatched
        ? 'This issue is not in a watched project, so the data is live and not stored.'
        : '',
      d.viewAs === 'app'
        ? 'Read with the app permissions, not the asking user. Some issues may be hidden from that user.'
        : '',
      d.truncated ? 'The result is cut off: more issues are linked than were read.' : '',
    ].filter(Boolean),
  };
}

/** get-impact-chain: everything downstream of an issue, level by level, with the teams reached. */
export async function getImpactChain(payload: unknown, deps: PanelDeps) {
  const key = keyFrom(payload);
  if (!key) return BAD_KEY;
  const r = await getPanelData(key, deps);
  if (!r.ok) return { ok: false as const, message: r.message };
  const d = r.data;
  return {
    ok: true as const,
    issue: { key: d.issueKey, summary: d.summary },
    affectedTeams: d.affectedTeams,
    chain: d.chain.slice(0, 30).map((n) =>
      strip({
        level: n.depth,
        key: n.key,
        summary: n.summary,
        team: n.team,
        severity: n.severity,
        path: n.path.join(' -> '),
        blockedBy: n.blockerKey,
        projectedBlockerEta: n.blockerEta,
        projectedVia: n.projectedVia,
      }),
    ),
    truncated: d.truncated || d.chain.length > 30,
    note:
      d.chain.length === 0
        ? 'Nothing is downstream of this issue: it blocks no other issue.'
        : 'Level 1 is directly blocked by the issue; level 2 is blocked by level 1, and so on.',
  };
}

const MIN_SEVERITIES = ['watch', 'high', 'critical'] as const;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Release dates for a release given by name ("4.2", "Release 4.2") or by date, looked up in the
 * watched projects' versions. Rows carry the release date, so the filter compares dates.
 */
export async function releaseDates(
  release: string,
  deps: Pick<DashboardDeps, 'jira' | 'settings'>,
): Promise<{ name: string; dates: string[] }> {
  if (ISO_DATE.test(release)) return { name: release, dates: [release] };
  const wanted = release.toLowerCase().replace(/^(release|version|v)\s*/, '');
  const dates = new Set<string>();
  let name = release;
  for (const key of watchedProjects(deps.settings).slice(0, 20)) {
    const res = await deps.jira.get<{ name?: string; releaseDate?: string }[]>(
      jiraPath`/rest/api/3/project/${key}/versions`,
    );
    if (!res.ok || !Array.isArray(res.data)) continue;
    for (const v of res.data) {
      const n = (v.name ?? '').toLowerCase().replace(/^(release|version|v)\s*/, '');
      if (n === wanted && v.releaseDate) {
        dates.add(v.releaseDate);
        name = v.name ?? release;
      }
    }
  }
  return { name, dates: [...dates] };
}

/** list-at-risk-dependencies: the worst cross-team dependencies on the site, optionally for one project. */
export async function listAtRiskDependencies(payload: unknown, deps: DashboardDeps) {
  const p = (payload ?? {}) as {
    project?: unknown;
    minSeverity?: unknown;
    limit?: unknown;
    release?: unknown;
  };
  const project =
    p.project === undefined || p.project === null || p.project === ''
      ? undefined
      : typeof p.project === 'string' && PROJECT_KEY.test(p.project.trim().toUpperCase())
        ? p.project.trim().toUpperCase()
        : null;
  if (project === null)
    return { ok: false as const, message: 'The project must be a project key such as SLIPPAY.' };
  const min = p.minSeverity === undefined || p.minSeverity === '' ? 'watch' : p.minSeverity;
  if (typeof min !== 'string' || !(MIN_SEVERITIES as readonly string[]).includes(min.toLowerCase()))
    return { ok: false as const, message: 'minSeverity must be watch, high or critical.' };
  const minRank = severityOrder[min.toLowerCase() as SeverityName];
  const limitRaw = p.limit === undefined || p.limit === '' ? 10 : Number(p.limit);
  if (!Number.isInteger(limitRaw) || limitRaw < 1)
    return { ok: false as const, message: 'limit must be a whole number of at least 1.' };
  const limit = Math.min(limitRaw, 20);

  const releaseIn =
    p.release === undefined || p.release === null || p.release === ''
      ? undefined
      : typeof p.release === 'string' && p.release.trim().length <= 60
        ? p.release.trim()
        : null;
  if (releaseIn === null)
    return { ok: false as const, message: 'The release must be a version name such as 4.2.' };
  const release = releaseIn ? await releaseDates(releaseIn, deps) : undefined;
  if (release && release.dates.length === 0)
    return {
      ok: false as const,
      message: `No version named "${releaseIn}" with a release date was found in the watched projects.`,
    };

  const data = await getDashboard({ project, sort: 'severity' }, deps);
  const rows = data.rows
    .filter((r) => severityOrder[r.severity] >= minRank)
    .filter((r) => !release || (r.release !== undefined && release.dates.includes(r.release)));
  return {
    ok: true as const,
    scope: [project ?? 'all watched projects', release ? `release ${release.name}` : undefined]
      .filter(Boolean)
      .join(', '),
    ...(release
      ? {
          release: { name: release.name, dates: release.dates },
          releaseNote: `Only dependencies whose blocked item ships in release ${release.name} (${release.dates.join(', ')}); the counts are for this release.`,
        }
      : {}),
    counts: release
      ? {
          critical: rows.filter((r) => r.severity === 'critical').length,
          high: rows.filter((r) => r.severity === 'high').length,
          watch: rows.filter((r) => r.severity === 'watch').length,
          noEta: rows.filter((r) => r.severity === 'no-eta').length,
        }
      : {
          critical: data.counters.critical,
          high: data.counters.high,
          watch: data.counters.watch,
          noEta: data.counters.noEta,
        },
    shown: Math.min(rows.length, limit),
    dependencies: rows.slice(0, limit).map((r) =>
      strip({
        severity: r.severity,
        blocker: r.blockerKey,
        blockerSummary: r.blockerSummary,
        blockerTeam: r.blockerTeam,
        blocked: r.dependentKey,
        blockedSummary: r.dependentSummary,
        blockedTeam: r.dependentTeam,
        projectedBlockerEta: r.blockerEta,
        projectedVia: r.projectedVia,
        blockedEta: r.dependentEta,
        release: r.release,
        slippedFrom: r.slip?.from,
        accepted: r.accepted || undefined,
      }),
    ),
    note: release
      ? 'Watch-level items get no Jira comment but are listed here.'
      : 'Counts cover the whole site. Watch-level items get no Jira comment but are listed here.',
  };
}
