import type { AnalysisResult, EdgeChange } from '../analysis/analyze';
import { readIssues } from '../analysis/load';
import type { LoadDeps } from '../analysis/load';
import type { JiraClient } from '../jira/client';
import { jiraPath } from '../jira/path';
import { projectLead } from '../jira/people';
import { whoToTalkTo } from '../teams/contacts';
import type { TeamResult } from '../teams/types';
import type { QueuePort } from '../triggers/handler';
import type { Logger } from '../log';
import { toEpochSeconds } from '../storage';
import type { AlertRecord, FieldIds, Repos, Settings } from '../storage';
import { alertKey } from '../engine';
import { buildCarryOver } from './carryover';
import { buildAlertComment } from './comment';
import type { AlertItem } from './comment';
import { needsScheduling, planReevaluation } from './cooldown';
import { decideAlert, keyOf, summaryLine } from './policy';
import type { Trigger } from './policy';

export interface OutboxDeps {
  jira: JiraClient;
  repos: Pick<Repos, 'alerts' | 'meta'>;
  settings: Settings;
  fieldIds: FieldIds;
  queue: QueuePort;
  now: () => number;
  logger?: Logger;
}

export interface EnqueueSummary {
  queued: number;
  suppressed: number;
  cooling: number;
  ignored: number;
}

/**
 * Called by the analysis right before it writes the edges. Every alert that must go out is written
 * to the outbox first, so a crash can only repeat work, never lose an alert. Also records
 * suppressed outcomes and, for cooldown, schedules the one delayed re-evaluation per dependent.
 */
export async function enqueueFromChanges(
  changes: EdgeChange[],
  context: { trigger: Trigger; bypassCooldown?: boolean },
  deps: OutboxDeps,
): Promise<EnqueueSummary> {
  const summary: EnqueueSummary = { queued: 0, suppressed: 0, cooling: 0, ignored: 0 };
  const nowMs = deps.now();
  const lastSent = new Map<string, number | undefined>();

  for (const change of changes) {
    const key = keyOf(change);
    const existing = await deps.repos.alerts.get(key);
    const dependentId = change.after.dependentId;
    if (!lastSent.has(dependentId))
      lastSent.set(dependentId, await deps.repos.alerts.lastSentAt(dependentId));

    const decision = decideAlert({
      change,
      settings: deps.settings,
      trigger: context.trigger,
      nowMs,
      lastSentAtSec: lastSent.get(dependentId),
      existing,
      bypassCooldown: context.bypassCooldown,
    });
    const base = {
      dependentId,
      dependentKey: change.after.dependentKey,
      blockerId: change.after.blockerId,
      blockerKey: change.after.blockerKey,
      severity: change.after.severity,
    };

    switch (decision.action) {
      case 'none':
        summary.ignored++;
        break;
      case 'record':
        await deps.repos.alerts.markSuppressed(key, base, decision.outcome, nowMs, {
          reason: decision.outcome,
        });
        summary.suppressed++;
        break;
      case 'cooldown': {
        await deps.repos.alerts.markSuppressed(key, base, 'suppressed:cooldown', nowMs, {
          summary: summaryLine(change),
        });
        summary.cooling++;
        await scheduleReevaluation(dependentId, decision.endsAtMs, deps);
        break;
      }
      case 'queue': {
        await deps.repos.alerts.enqueue(
          key,
          base,
          {
            change: change.kind,
            blockerEta: change.after.blockerEta,
            dependentEta: change.after.dependentEta,
            fromEta: change.before?.blockerEta,
            prevSeverity: change.before?.severity,
            release: change.after.release,
            projectedVia: change.after.projectedVia,
          },
          nowMs,
          summaryLine(change),
        );
        summary.queued++;
        break;
      }
    }
  }
  return summary;
}

/** One delayed event per dependent that fires when its cooldown ends. */
export async function scheduleReevaluation(
  dependentId: string,
  endsAtMs: number,
  deps: Pick<OutboxDeps, 'repos' | 'queue' | 'now'>,
): Promise<boolean> {
  const nowMs = deps.now();
  const marker = await deps.repos.meta.getReevalMarker(dependentId, nowMs);
  if (!needsScheduling(marker, nowMs)) return false;
  const plan = planReevaluation(nowMs, endsAtMs);
  await deps.repos.meta.setReevalMarker(dependentId, plan.firesAtMs, nowMs);
  await deps.queue.push([
    { body: { type: 'reevaluate-dependent', dependentId }, delayInSeconds: plan.delaySeconds },
  ]);
  return true;
}

export interface DrainResult {
  posted: number;
  commentsPosted: number;
  retried: number;
  failed: number;
  /** Epoch seconds when the next waiting row becomes due. */
  nextDueAtSec?: number;
}

const MAX_GROUPS_PER_RUN = 10;

/**
 * Posts what is due in the outbox: one comment per dependent listing every due edge, with the
 * cooldown carry-over list. Failures go back to the outbox with backoff. Never throws on Jira errors.
 */
export async function drainOutbox(deps: OutboxDeps): Promise<DrainResult> {
  const nowMs = deps.now();
  const result: DrainResult = { posted: 0, commentsPosted: 0, retried: 0, failed: 0 };
  const due = await deps.repos.alerts.due(nowMs);

  const groups = new Map<string, { key: string; value: AlertRecord }[]>();
  for (const row of due)
    groups.set(row.value.dependentId, [...(groups.get(row.value.dependentId) ?? []), row]);

  const loadDeps: LoadDeps = {
    jira: deps.jira,
    fieldIds: deps.fieldIds,
    linkTypes: deps.settings.linkTypes,
    nowIso: new Date(nowMs).toISOString(),
  };

  let handled = 0;
  const leads = new Map<string, string | undefined>();
  for (const [dependentId, rows] of groups) {
    if (handled++ >= MAX_GROUPS_PER_RUN) break;
    // Take the rows (queued -> pending). A row someone else just took is skipped.
    const claimed: { key: string; value: AlertRecord }[] = [];
    for (const row of rows) {
      const c = await deps.repos.alerts.claim(row.key, row.value, nowMs);
      if (c.claimed) claimed.push({ key: row.key, value: c.record });
    }
    if (claimed.length === 0) continue;

    const ids = [dependentId, ...new Set(claimed.map((r) => r.value.blockerId))];
    const read = await readIssues(loadDeps, ids);
    const dependent = read.found.get(dependentId);
    if (read.error || (!dependent && read.missing.size === 0)) {
      for (const r of claimed)
        await retry(r.key, read.error ? `jira-${read.error.kind}` : 'read-failed', deps, result);
      continue;
    }
    if (!dependent) {
      for (const r of claimed) {
        await deps.repos.alerts.markFailed(r.key, 'dependent-gone', nowMs);
        result.failed++;
      }
      continue;
    }

    const entries: { row: { key: string; value: AlertRecord }; item: AlertItem }[] = [];
    for (const r of claimed) {
      const blocker = read.found.get(r.value.blockerId);
      if (!blocker) {
        await deps.repos.alerts.markFailed(r.key, 'blocker-gone', nowMs);
        result.failed++;
        continue;
      }
      const talk = await blockerContacts(blocker, deps, leads, [
        dependent.assigneeAccountId ?? dependent.reporterAccountId ?? '',
      ]);
      entries.push({
        row: r,
        item: {
          ...talk,
          blockerKey: blocker.facts.key,
          blockerSummary: blocker.summary,
          blockerOwner: blocker.assigneeAccountId
            ? { accountId: blocker.assigneeAccountId }
            : undefined,
          dependentKey: dependent.facts.key,
          severity: r.value.severity as AlertItem['severity'],
          blockerEta: r.value.blockerEta,
          fromEta: r.value.fromEta,
          dependentEta: r.value.dependentEta,
          release: r.value.release,
          projectedVia: r.value.projectedVia,
        },
      });
    }
    if (entries.length === 0) continue;
    const items = entries.map((e) => e.item);
    const sendable = entries.map((e) => e.row);

    const sentKeys = new Set(sendable.map((r) => r.key));
    const carryRows = (await deps.repos.alerts.pendingCooldown(dependentId)).filter(
      (r) => !sentKeys.has(r.key),
    );
    const carryOver = buildCarryOver(
      carryRows.map((r) => ({ key: r.key, summary: r.value.summary, at: r.value.at })),
    );
    const notify = dependent.assigneeAccountId ?? dependent.reporterAccountId;
    const body = buildAlertComment({
      items,
      notify: notify ? { accountId: notify } : undefined,
      baseUrl: deps.fieldIds.baseUrl,
      carryOver,
    });

    const res = await deps.jira.post<{ id?: string }>(
      jiraPath`/rest/api/3/issue/${dependent.facts.id}/comment`,
      { body },
    );
    if (res.ok) {
      for (const r of sendable) await deps.repos.alerts.markSent(r.key, res.data?.id, deps.now());
      await deps.repos.alerts.markIncluded(
        carryRows.map((r) => r.key),
        deps.now(),
      );
      result.posted += sendable.length;
      result.commentsPosted++;
      deps.logger?.info('alert posted', {
        dependent: dependent.facts.key,
        edges: sendable.length,
        carried: carryRows.length,
      });
    } else if (res.error.kind === 'forbidden' || res.error.kind === 'not-found') {
      for (const r of sendable)
        await deps.repos.alerts.markFailed(r.key, `comment-${res.error.kind}`, deps.now());
      result.failed += sendable.length;
      deps.logger?.info('alert failed', { dependent: dependent.facts.key, kind: res.error.kind });
    } else {
      for (const r of sendable) await retry(r.key, `jira-${res.error.kind}`, deps, result);
    }
  }

  result.nextDueAtSec = await deps.repos.alerts.nextDueAt();
  return result;
}

async function retry(
  key: string,
  reason: string,
  deps: OutboxDeps,
  result: DrainResult,
): Promise<void> {
  const outcome = await deps.repos.alerts.markRetry(key, reason, deps.now());
  if (outcome === 'queued') result.retried++;
  else result.failed++;
}

/** Queue a drain event for when the next waiting row is due (at most 15 minutes ahead per hop). */
export async function scheduleDrain(
  nextDueAtSec: number | undefined,
  deps: Pick<OutboxDeps, 'queue' | 'now'>,
): Promise<boolean> {
  if (nextDueAtSec === undefined) return false;
  const wait = Math.min(900, Math.max(1, nextDueAtSec - toEpochSeconds(deps.now()) + 1));
  await deps.queue.push([{ body: { type: 'drain-outbox' }, delayInSeconds: wait }]);
  return true;
}

export { alertKey };
export type { AnalysisResult };

/**
 * Team and extra contacts for a blocker, without a user context: Teamwork Graph members come from
 * the cache filled by user-initiated calls; otherwise the Jira team field or project label, and the
 * project lead when nobody is assigned. Never throws.
 */
async function blockerContacts(
  blocker: { facts: { project: string }; assigneeAccountId?: string; team?: { name: string } },
  deps: OutboxDeps,
  leads: Map<string, string | undefined>,
  exclude: string[],
): Promise<Pick<AlertItem, 'blockerTeam' | 'alsoTalkTo'>> {
  try {
    const nowMs = deps.now();
    const cached = blocker.assigneeAccountId
      ? await deps.repos.meta.userTeamCache.get(blocker.assigneeAccountId, nowMs)
      : undefined;
    const team: TeamResult | undefined = cached
      ? {
          team: { id: cached.id, name: cached.name },
          members: cached.members,
          source: 'twg',
          degraded: false,
        }
      : undefined;
    const lead = blocker.assigneeAccountId
      ? undefined
      : await projectLead(deps.jira, blocker.facts.project, leads);
    const c = whoToTalkTo({
      team,
      assigneeAccountId: blocker.assigneeAccountId,
      projectLeadAccountId: lead,
      exclude,
    });
    const extra = c.people.filter(
      (p): p is { accountId: string; role: 'member' | 'project-lead' } => p.role !== 'assignee',
    );
    const name =
      c.team ?? blocker.team?.name ?? deps.settings.projectTeamLabels[blocker.facts.project];
    return {
      ...(name ? { blockerTeam: name } : {}),
      ...(extra.length ? { alsoTalkTo: extra } : {}),
    };
  } catch {
    return {};
  }
}
