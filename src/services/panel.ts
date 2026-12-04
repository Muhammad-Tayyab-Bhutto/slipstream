import { crossTeamOf, evaluateAround } from '../analysis/evaluate';
import type { EvaluateDeps, Evaluation } from '../analysis/evaluate';
import { isProjectWatched } from '../jira/search';
import type { ChainRowDto, PanelData, RiskRow, SeverityName, TalkTo } from '../shared/dto';
import { explainRow, severityOrder } from '../shared/view';
import type { EdgeRecord, Repos } from '../storage';
import { displayNames, projectLead } from '../jira/people';
import { needsProjectLead, whoToTalkTo } from '../teams';
import type { Contacts } from '../teams';

export interface PanelDeps extends EvaluateDeps {
  repos: Pick<Repos, 'edges'>;
  baseUrl?: string;
  viewAs: 'user' | 'app';
}

const url = (base: string | undefined, key: string) =>
  base ? `${base.replace(/\/+$/, '')}/browse/${encodeURIComponent(key)}` : undefined;

/** Everything the issue panel and the Rovo actions show about one issue. Live data, nothing stored. */
export async function getPanelData(
  idOrKey: string,
  deps: PanelDeps,
): Promise<
  { ok: true; data: PanelData } | { ok: false; reason: 'not-found' | 'error'; message: string }
> {
  const out = await evaluateAround(idOrKey, deps);
  if (!out.ok) {
    return {
      ok: false,
      reason: out.reason,
      message:
        out.reason === 'not-found'
          ? 'This issue could not be found or you cannot see it.'
          : 'Jira did not answer in time. Try again in a moment.',
    };
  }
  const ev = out.evaluation;
  const focusId = ev.focus.facts.id;

  const stored = await deps.repos.edges.getMany(
    ev.results.map((r) => ({ blockerId: r.blockerId, dependentId: r.dependentId })),
  );
  const rowFor = (
    blockerId: string,
    dependentId: string,
    shown: 'blocker' | 'dependent',
  ): RiskRow | undefined => {
    const r = ev.results.find((x) => x.blockerId === blockerId && x.dependentId === dependentId);
    const shownId = shown === 'blocker' ? blockerId : dependentId;
    const issue = ev.issues.get(shownId);
    if (!r || !issue) return undefined;
    const saved: EdgeRecord | undefined = stored.get(`${blockerId}:${dependentId}`);
    const blocker = ev.issues.get(blockerId)!;
    return {
      blockerId,
      dependentId,
      key: issue.facts.key,
      summary: issue.summary,
      url: url(deps.baseUrl, issue.facts.key),
      team: ev.teamName(shownId),
      owner: shown === 'blocker' ? blocker.assigneeName : undefined,
      severity: r.severity as SeverityName,
      blockerEta: r.blockerProjectedEta,
      dependentEta: ev.graph.etas.get(dependentId)?.date,
      release: saved?.release,
      projectedVia: r.blockerProjectedVia,
      marginDays: r.marginDays,
      missingEtaKey: r.missingEtaKey,
      slip: saved?.lastSlipAt
        ? { from: saved.lastSlipFrom, to: saved.lastSlipTo, at: saved.lastSlipAt }
        : undefined,
      stale: saved?.stale,
      accepted:
        !!saved && saved.acceptedEta !== undefined && saved.acceptedEta === r.blockerProjectedEta,
      sameTeam: !crossTeamOf(ev, blockerId, dependentId),
    };
  };

  const restricted = (key: string, blockerId: string, dependentId: string): RiskRow => ({
    blockerId,
    dependentId,
    key,
    summary: 'Restricted issue',
    severity: 'none',
    restricted: true,
  });

  const blockedBy: RiskRow[] = [];
  const blocking: RiskRow[] = [];
  let sameTeamBlocking = 0;
  for (const ref of ev.refs.values()) {
    if (ref.dependentId === focusId) {
      const row = rowFor(ref.blockerId, focusId, 'blocker');
      if (row) blockedBy.push(row);
      else if (ev.missing.has(ref.blockerId))
        blockedBy.push(restricted(ref.blockerKey ?? ref.blockerId, ref.blockerId, focusId));
    } else if (ref.blockerId === focusId) {
      const row = rowFor(focusId, ref.dependentId, 'dependent');
      if (row) {
        if (row.sameTeam) sameTeamBlocking++;
        else blocking.push(row);
      } else if (ev.missing.has(ref.dependentId))
        blocking.push(restricted(ref.dependentKey ?? ref.dependentId, focusId, ref.dependentId));
    }
  }
  await attachTalkTo(blockedBy, ev, deps);
  const bySeverity = (a: RiskRow, b: RiskRow) =>
    severityOrder[b.severity] - severityOrder[a.severity] || a.key.localeCompare(b.key);
  blockedBy.sort(bySeverity);
  blocking.sort(bySeverity);

  const chain: ChainRowDto[] = ev.chain.nodes.map((n) => ({
    key: n.key,
    summary: ev.issues.get(n.issueId)?.summary ?? n.key,
    depth: n.depth,
    path: n.path,
    severity: n.severity as SeverityName,
    team: n.team?.name,
    blockerKey: n.blockerKey,
    blockerEta: n.blockerProjectedEta,
    projectedVia: n.blockerProjectedVia,
    missingEtaKey: n.missingEtaKey,
  }));

  return {
    ok: true,
    data: {
      issueKey: ev.focus.facts.key,
      summary: ev.focus.summary,
      blockedBy,
      blocking,
      chain,
      affectedTeams: ev.chain.affectedTeams,
      sameTeamBlocking,
      teamSource: teamSourceOf(ev),
      viewAs: deps.viewAs,
      unwatched: !isProjectWatched(deps.settings, ev.focus.facts.project),
      truncated: ev.truncated || ev.chain.truncated,
      explanation: explain(blockedBy, blocking, ev.focus.facts.key),
    },
  };
}

const ROLE: Record<Contacts['people'][number]['role'], TalkTo['people'][number]['role']> = {
  assignee: 'assignee',
  member: 'member',
  'project-lead': 'project lead',
};
/**
 * "Who to talk to" for each blocker: Teamwork Graph members of the blocker's team when connected,
 * else the assignee, else the project lead. Best effort: a failed lookup leaves the field out.
 */
async function attachTalkTo(rows: RiskRow[], ev: Evaluation, deps: PanelDeps): Promise<void> {
  try {
    const leads = new Map<string, string | undefined>();
    const contacts = new Map<RiskRow, Contacts>();
    for (const row of rows) {
      if (row.restricted) continue;
      const blocker = ev.issues.get(row.blockerId);
      if (!blocker) continue;
      const team = ev.teams.get(row.blockerId);
      const lead = needsProjectLead(team, blocker.assigneeAccountId)
        ? await projectLead(deps.jira, blocker.facts.project, leads)
        : undefined;
      contacts.set(
        row,
        whoToTalkTo({
          team,
          assigneeAccountId: blocker.assigneeAccountId,
          projectLeadAccountId: lead,
        }),
      );
    }
    const known = new Map<string, string>();
    for (const row of rows) {
      const b = ev.issues.get(row.blockerId);
      if (b?.assigneeAccountId && b.assigneeName) known.set(b.assigneeAccountId, b.assigneeName);
    }
    const unknown = [...contacts.values()]
      .flatMap((c) => c.people.map((p) => p.accountId))
      .filter((id) => !known.has(id));
    const names = unknown.length
      ? await displayNames(deps.jira, unknown)
      : new Map<string, string>();
    for (const [row, c] of contacts) {
      const people = c.people
        .map((p) => ({
          name: known.get(p.accountId) ?? names.get(p.accountId),
          role: ROLE[p.role],
        }))
        .filter((p): p is TalkTo['people'][number] => !!p.name);
      row.talkTo = {
        team: c.team ?? row.team,
        source: c.source === 'twg' ? 'Teamwork Graph' : 'Jira fallback',
        people,
      };
    }
  } catch {
    // Names are a nicety: the rest of the panel stands without them.
  }
}
function teamSourceOf(ev: Evaluation): PanelData['teamSource'] {
  return [...ev.teams.values()].some((t) => t.source === 'twg')
    ? 'Teamwork Graph'
    : 'Jira fallback';
}

/** Deterministic explanation of the worst rows around an issue. */
export function explain(blockedBy: RiskRow[], blocking: RiskRow[], focusKey: string): string {
  const lines: string[] = [];
  for (const r of blockedBy) {
    if (r.restricted || r.severity === 'none') continue;
    lines.push(
      explainRow({
        blockerKey: r.key,
        dependentKey: focusKey,
        severity: r.severity,
        blockerEta: r.blockerEta,
        dependentEta: r.dependentEta,
        release: r.release,
        projectedVia: r.projectedVia,
        missingEtaKey: r.missingEtaKey,
        marginDays: r.marginDays,
        slip: r.slip,
      }),
    );
  }
  for (const r of blocking) {
    if (r.restricted || r.severity === 'none') continue;
    lines.push(
      explainRow({
        blockerKey: focusKey,
        dependentKey: r.key,
        severity: r.severity,
        blockerEta: r.blockerEta,
        dependentEta: r.dependentEta,
        release: r.release,
        projectedVia: r.projectedVia,
        missingEtaKey: r.missingEtaKey,
        marginDays: r.marginDays,
        slip: r.slip,
      }),
    );
  }
  return lines.length
    ? lines.slice(0, 6).join(' ')
    : `Nothing around ${focusKey} is at risk right now.`;
}
