import { buildGraph, evaluateAll, isCrossTeam, walkImpactChain } from '../engine';
import type { ChainResult, Config, Edge, TeamRef } from '../engine';
import type { EdgeResult, Graph } from '../engine';
import { edgesFromLinks } from '../jira/map';
import type { EdgeRef, MappedIssue } from '../jira/map';
import type { JiraError } from '../jira/types';
import type { FieldIds, Settings } from '../storage';
import type { CompositeTeamResolver, TeamResult } from '../teams';
import type { JiraClient } from '../jira/client';
import { loadNeighbourhood } from './load';

export interface EvaluateDeps {
  jira: JiraClient;
  fieldIds: FieldIds;
  settings: Settings;
  teams: Pick<CompositeTeamResolver, 'resolve'>;
  now: () => number;
  userContext: boolean;
}

export interface Evaluation {
  focus: MappedIssue;
  issues: Map<string, MappedIssue>;
  missing: Set<string>;
  refs: Map<string, EdgeRef>;
  graph: Graph;
  results: EdgeResult[];
  chain: ChainResult;
  teams: Map<string, TeamResult>;
  teamName: (id: string) => string | undefined;
  truncated: boolean;
  config: Config;
}

export type EvaluateOutcome =
  | { ok: true; evaluation: Evaluation }
  | { ok: false; reason: 'not-found' | 'error'; error?: JiraError };

/**
 * Evaluate the dependencies around one issue from live Jira data, without storing anything and
 * without the watched-project filter (the panel works on any issue). Shares the loader and the
 * engine with the stored analysis, so both always agree on severity.
 */
export async function evaluateAround(
  idOrKey: string,
  deps: EvaluateDeps,
): Promise<EvaluateOutcome> {
  const nowMs = deps.now();
  const { settings } = deps;
  const hood = await loadNeighbourhood(
    {
      jira: deps.jira,
      fieldIds: deps.fieldIds,
      linkTypes: settings.linkTypes,
      nowIso: new Date(nowMs).toISOString(),
    },
    idOrKey,
  );
  if (hood.error) return { ok: false, reason: 'error', error: hood.error };
  const focus = hood.issues.get(hood.focusId);
  if (!focus) return { ok: false, reason: 'not-found' };

  const teams = new Map<string, TeamResult>();
  for (const issue of hood.issues.values()) {
    teams.set(
      issue.facts.id,
      await deps.teams.resolve(
        {
          id: issue.facts.id,
          key: issue.facts.key,
          project: issue.facts.project,
          assigneeAccountId: issue.assigneeAccountId,
          jiraTeam: issue.team,
        },
        { userContext: deps.userContext, nowMs, projectTeamLabels: settings.projectTeamLabels },
      ),
    );
  }
  const teamOf = (f: { id: string }): TeamRef | undefined => teams.get(f.id)?.team;

  const refs = new Map<string, EdgeRef>();
  for (const issue of hood.issues.values()) {
    for (const ref of edgesFromLinks(
      { id: issue.facts.id, key: issue.facts.key },
      issue.links,
      settings.linkTypes,
    )) {
      refs.set(`${ref.blockerId}:${ref.dependentId}`, ref);
    }
  }
  const edges: Edge[] = [...refs.values()].filter(
    (r) => hood.issues.has(r.blockerId) && hood.issues.has(r.dependentId),
  );
  const config: Config = {
    watchMarginDays: settings.watchMarginDays,
    staleDays: settings.staleDays,
  };
  const graph = buildGraph(
    edges,
    [...hood.issues.values()].map((i) => i.facts),
  );
  const results = evaluateAll(graph, config);
  const chain = walkImpactChain(graph, hood.focusId, config, { teamOf });

  return {
    ok: true,
    evaluation: {
      focus,
      issues: hood.issues,
      missing: hood.missing,
      refs,
      graph,
      results,
      chain,
      teams,
      teamName: (id) => teams.get(id)?.team?.name,
      truncated: hood.truncated,
      config,
    },
  };
}

export const crossTeamOf = (e: Evaluation, blockerId: string, dependentId: string): boolean => {
  const b = e.issues.get(blockerId);
  const d = e.issues.get(dependentId);
  if (!b || !d) return true;
  return isCrossTeam(
    { team: e.teams.get(blockerId)?.team, project: b.facts.project },
    { team: e.teams.get(dependentId)?.team, project: d.facts.project },
  );
};
