import {
  buildGraph,
  detectSlip,
  evaluateAll,
  isAtRisk,
  isCrossTeam,
  isStale,
  maxSeverity,
  resolveReleaseDate,
  severityRank,
  snapshotOf,
  walkImpactChain,
} from '../engine';
import type { ChainResult, Config, Edge, Severity, SlipEvent, TeamRef } from '../engine';
import type { JiraClient } from '../jira/client';
import { edgesFromLinks } from '../jira/map';
import type { EdgeRef, MappedIssue } from '../jira/map';
import { isEdgeInScope, isProjectWatched } from '../jira/search';
import type { JiraError } from '../jira/types';
import { compact, toEpochSeconds } from '../storage';
import type { EdgeRecord, FieldIds, Repos, Settings, TeamSource } from '../storage';
import { toRecord, toSlipRecord, toEngineSnapshot } from '../storage';
import type { CompositeTeamResolver } from '../teams';
import type { TeamResult } from '../teams';
import { loadNeighbourhood } from './load';

export type { Logger } from '../log';
import type { Logger } from '../log';

export interface AnalysisDeps {
  jira: JiraClient;
  repos: Pick<Repos, 'edges' | 'snapshots' | 'slips'>;
  teams: Pick<CompositeTeamResolver, 'resolve'>;
  settings: Settings;
  fieldIds: FieldIds;
  now: () => number;
  /** True when a signed-in user is running this (so Teamwork Graph may be used). Default false. */
  userContext?: boolean;
  logger?: Logger;
  /**
   * Runs after the changes are known and before any edge is written. The alert stage writes its
   * outbox rows here, so a crash after this point can repeat work but never lose an alert.
   */
  beforeWrite?: (info: {
    changes: EdgeChange[];
    trigger: AlertTrigger;
    slip?: SlipEvent;
    issues: Map<string, MappedIssue>;
  }) => Promise<void>;
  /** Demo actions skip the alert cooldown. */
  bypassCooldown?: boolean;
}

export type AlertTrigger = 'slip' | 'link-created' | 'refresh';

export interface AnalyzeOptions {
  /** What started this analysis. Default: `slip` when a slip is found, else `refresh`. */
  trigger?: AlertTrigger;
  /** Compare against the stored snapshot and record a slip. False when the issue only needs its edges refreshed. */
  detectSlip: boolean;
}

export type ChangeKind = 'new' | 'severity' | 'eta';

export interface EdgeChange {
  key: string;
  kind: ChangeKind;
  before?: EdgeRecord;
  after: EdgeRecord;
}

export interface AnalysisResult {
  status: 'ok' | 'skipped' | 'gone' | 'error';
  reason?: 'unwatched-project' | 'not-found' | 'jira-error';
  error?: JiraError;
  focusId: string;
  focusKey?: string;
  slip?: SlipEvent;
  /** Edges that are new or whose severity or blocker ETA changed. The alert stage reads these. */
  changes: EdgeChange[];
  chain?: ChainResult;
  /** Everything read from Jira, so the alert stage does not need to read it again. */
  issues: Map<string, MappedIssue>;
  edgesWritten: number;
  edgesDeleted: number;
  teams: Map<string, TeamResult>;
}

const emptyResult = (
  focusId: string,
  status: AnalysisResult['status'],
  extra: Partial<AnalysisResult> = {},
): AnalysisResult => ({
  status,
  focusId,
  changes: [],
  issues: new Map(),
  edgesWritten: 0,
  edgesDeleted: 0,
  teams: new Map(),
  ...extra,
});

const pairKey = (e: Edge) => `${e.blockerId}:${e.dependentId}`;

/**
 * Re-evaluates everything around one issue and stores the result. Idempotent: running it twice on
 * the same Jira state changes nothing and reports no changes. Only the focus issue's snapshot is
 * advanced, so a neighbour's own change event still sees its previous state and can detect its slip.
 */
export async function analyzeIssue(
  idOrKey: string,
  deps: AnalysisDeps,
  options: AnalyzeOptions,
): Promise<AnalysisResult> {
  let focusId = idOrKey;
  const { settings, repos } = deps;
  const nowMs = deps.now();
  const config: Config = {
    watchMarginDays: settings.watchMarginDays,
    staleDays: settings.staleDays,
  };
  const hood = await loadNeighbourhood(
    {
      jira: deps.jira,
      fieldIds: deps.fieldIds,
      linkTypes: settings.linkTypes,
      nowIso: new Date(nowMs).toISOString(),
    },
    idOrKey,
  );
  focusId = hood.focusId;

  if (hood.error) {
    deps.logger?.info('analysis failed', { status: 'error', kind: hood.error.kind });
    return emptyResult(focusId, 'error', { reason: 'jira-error', error: hood.error });
  }
  const focus = hood.issues.get(focusId);
  if (!focus) {
    // Deleted or not visible to the app: drop what we stored about it.
    const edgesDeleted = await repos.edges.deleteForIssue(focusId);
    await repos.snapshots.delete(focusId);
    deps.logger?.info('analysis gone', { edgesDeleted });
    return emptyResult(focusId, 'gone', { reason: 'not-found', edgesDeleted });
  }
  if (!isProjectWatched(settings, focus.facts.project)) {
    deps.logger?.info('analysis skipped', { reason: 'unwatched-project' });
    return emptyResult(focusId, 'skipped', {
      reason: 'unwatched-project',
      focusKey: focus.facts.key,
    });
  }

  // Teams (Jira fallback today; Teamwork Graph joins when a user context exists).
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
        {
          userContext: deps.userContext ?? false,
          nowMs,
          projectTeamLabels: settings.projectTeamLabels,
        },
      ),
    );
  }
  const teamOf = (facts: { id: string }): TeamRef | undefined => teams.get(facts.id)?.team;

  // Edges implied by the links of every loaded issue, kept when both ends are watched.
  const refs = new Map<string, EdgeRef>();
  for (const issue of hood.issues.values()) {
    for (const ref of edgesFromLinks(
      { id: issue.facts.id, key: issue.facts.key },
      issue.links,
      settings.linkTypes,
    )) {
      refs.set(pairKey(ref), ref);
    }
  }
  const loaded = [...refs.values()].filter(
    (r) => hood.issues.has(r.blockerId) && hood.issues.has(r.dependentId),
  );
  const inScope = loaded.filter((r) =>
    isEdgeInScope(
      settings,
      hood.issues.get(r.blockerId)!.facts.project,
      hood.issues.get(r.dependentId)!.facts.project,
    ),
  );
  const restrictedRefs = [...refs.values()].filter(
    (r) =>
      (hood.missing.has(r.blockerId) &&
        hood.issues.has(r.dependentId) &&
        isProjectWatched(settings, hood.issues.get(r.dependentId)!.facts.project)) ||
      (hood.missing.has(r.dependentId) &&
        hood.issues.has(r.blockerId) &&
        isProjectWatched(settings, hood.issues.get(r.blockerId)!.facts.project)),
  );

  const graph = buildGraph(
    inScope,
    [...hood.issues.values()].map((i) => i.facts),
  );
  const results = evaluateAll(graph, config);
  const chain = walkImpactChain(graph, focusId, config, { teamOf });

  // Snapshot and slip of the focus issue.
  const focusEta = graph.etas.get(focusId) ?? { source: 'unknown' as const };
  const snapshot = snapshotOf(focus.facts, focusEta);
  const previous = await repos.snapshots.get(focusId);
  const slip = options.detectSlip
    ? detectSlip(previous ? toEngineSnapshot(focusId, previous) : undefined, snapshot)
    : undefined;
  const nowSec = toEpochSeconds(nowMs);

  // Edge records.
  const records: EdgeRecord[] = results.map((r) => {
    const blocker = hood.issues.get(r.blockerId)!;
    const dependent = hood.issues.get(r.dependentId)!;
    const bt = teams.get(blocker.facts.id);
    const dt = teams.get(dependent.facts.id);
    const ref = refs.get(`${r.blockerId}:${r.dependentId}`);
    const slipHere = slip && r.blockerId === focusId;
    return compact<EdgeRecord>({
      blockerId: r.blockerId,
      dependentId: r.dependentId,
      blockerKey: blocker.facts.key,
      dependentKey: dependent.facts.key,
      blockerProject: blocker.facts.project,
      dependentProject: dependent.facts.project,
      blockerTeam: bt?.team?.name,
      dependentTeam: dt?.team?.name,
      teamSource: (bt?.source ?? 'project') as TeamSource,
      severity: r.severity,
      severityRank: severityRank(r.severity),
      blockerEta: r.blockerProjectedEta,
      dependentEta: graph.etas.get(r.dependentId)?.date,
      release: resolveReleaseDate(dependent.facts),
      restricted: false,
      crossTeam: isCrossTeam(
        { team: bt?.team, project: blocker.facts.project },
        { team: dt?.team, project: dependent.facts.project },
      ),
      lastSlipAt: slipHere ? nowSec : undefined,
      lastSlipFrom: slipHere ? slip.fromEta : undefined,
      lastSlipTo: slipHere ? slip.toEta : undefined,
      evaluatedAt: nowSec,
      stale: isStale(blocker.facts, new Date(nowMs), settings.staleDays),
      projectedVia: r.blockerProjectedVia,
      missingEtaKey: r.missingEtaKey,
      reason: r.reason,
      linkType: ref?.linkType,
    });
  });
  for (const r of restrictedRefs) {
    const blockerKnown = hood.issues.get(r.blockerId);
    const dependentKnown = hood.issues.get(r.dependentId);
    records.push({
      blockerId: r.blockerId,
      dependentId: r.dependentId,
      blockerKey: r.blockerKey ?? r.blockerId,
      dependentKey: r.dependentKey ?? r.dependentId,
      blockerProject: blockerKnown?.facts.project ?? 'unknown',
      dependentProject: dependentKnown?.facts.project ?? 'unknown',
      severity: 'none',
      severityRank: severityRank('none'),
      restricted: true,
      crossTeam: true,
      stale: false,
      evaluatedAt: nowSec,
      linkType: r.linkType,
    });
  }

  // Compare with what was stored, then write.
  const before = await repos.edges.getMany(records);
  const changes: EdgeChange[] = [];
  for (const rec of records) {
    const key = pairKey(rec);
    const old = before.get(key);
    if (rec.restricted) continue;
    if (!old) changes.push({ key, kind: 'new', after: rec });
    else if (old.severity !== rec.severity)
      changes.push({ key, kind: 'severity', before: old, after: rec });
    else if (old.blockerEta !== rec.blockerEta)
      changes.push({ key, kind: 'eta', before: old, after: rec });
  }
  if (deps.beforeWrite) {
    await deps.beforeWrite({
      changes,
      trigger: options.trigger ?? (slip ? 'slip' : 'refresh'),
      slip,
      issues: hood.issues,
    });
  }
  const failed = await repos.edges.upsertMany(records);

  // Edges of the focus issue that are no longer implied by its links (link removed, project unwatched).
  const keep = new Set(records.map(pairKey));
  const [asBlocker, asDependent] = await Promise.all([
    repos.edges.listByBlocker(focusId),
    repos.edges.listByDependent(focusId),
  ]);
  const stale = [...asBlocker.items, ...asDependent.items].filter((row) => !keep.has(row.key));
  for (const row of stale) await repos.edges.delete(row.value.blockerId, row.value.dependentId);

  // Slip record, then the snapshot (last, so a crash before this point repeats the detection).
  if (slip) {
    const severities: Severity[] = chain.nodes.map((n) => n.severity);
    const maxSev = severities.reduce<Severity>((a, b) => maxSeverity(a, b), 'none');
    const { key, record } = toSlipRecord(slip, {
      nowMs,
      maxSeverity: maxSev,
      affectedCount: chain.affected.length,
    });
    await repos.slips.record(key, record);
  }
  // A refresh (no slip detection) must not advance the snapshot, or it would hide this issue's own pending change.
  if (options.detectSlip || !previous) {
    await repos.snapshots.put(
      focusId,
      toRecord(snapshot, {
        project: focus.facts.project,
        issueUpdatedAt: focus.facts.updatedAt,
        nowMs,
        team: teams.get(focusId)?.team
          ? { ...teams.get(focusId)!.team!, source: teams.get(focusId)!.source }
          : undefined,
      }),
    );
  }
  // First sight of the neighbours: remember them so their own later changes can be compared.
  for (const issue of hood.issues.values()) {
    if (issue.facts.id === focusId || !isProjectWatched(settings, issue.facts.project)) continue;
    if (await repos.snapshots.get(issue.facts.id)) continue;
    const eta = graph.etas.get(issue.facts.id) ?? { source: 'unknown' as const };
    await repos.snapshots.put(
      issue.facts.id,
      toRecord(snapshotOf(issue.facts, eta), {
        project: issue.facts.project,
        issueUpdatedAt: issue.facts.updatedAt,
        nowMs,
      }),
    );
  }

  deps.logger?.info('analysis ok', {
    focus: focus.facts.key,
    edges: records.length,
    changes: changes.length,
    atRisk: results.filter((r) => isAtRisk(r.severity)).length,
    slip: slip?.kind,
    deleted: stale.length,
    writeFailures: failed.length,
    truncated: hood.truncated,
  });
  return {
    status: 'ok',
    focusId,
    focusKey: focus.facts.key,
    slip,
    changes,
    chain,
    issues: hood.issues,
    edgesWritten: records.length - failed.length,
    edgesDeleted: stale.length,
    teams,
  };
}
