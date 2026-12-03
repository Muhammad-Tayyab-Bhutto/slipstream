import { analyzeIssue } from '../analysis/analyze';
import type { AnalysisDeps, AnalysisResult, AlertTrigger } from '../analysis/analyze';
import {
  drainOutbox,
  enqueueFromChanges,
  scheduleDrain,
  scheduleReevaluation,
} from '../alerts/outbox';
import type { OutboxDeps } from '../alerts/outbox';
import { isCoolingDown, cooldownEndsAtMs } from '../alerts/cooldown';
import { alertKey, isAtRisk } from '../engine';
import type { EdgeRecord, Repos } from '../storage';
import type { QueuePort } from './handler';
import type { EventAction } from './plan';

/** When another analysis of the same issue is running, try again after this many seconds. */
export const BUSY_RETRY_SECONDS = 10;
export const MAX_BUSY_RETRIES = 5;

export type ConsumerMessage = (
  | EventAction
  | { type: 'reevaluate-dependent'; dependentId: string }
  | { type: 'drain-outbox' }
  | { type: 'recompute-batch'; ids: string[] }
) & { attempt?: number };

export interface ConsumerDeps {
  analysis: AnalysisDeps;
  outbox: OutboxDeps;
  repos: Pick<Repos, 'edges' | 'snapshots' | 'meta' | 'alerts'>;
  queue: QueuePort;
  nonce: () => string;
  /** Demo actions skip the alert cooldown. */
  bypassCooldown?: boolean;
}

export interface ConsumerOutcome {
  handled:
    | 'analyzed'
    | 'refreshed'
    | 'deleted'
    | 'link-removed'
    | 'busy-requeued'
    | 'gave-up'
    | 'reevaluated'
    | 'drained'
    | 'batch'
    | 'ignored';
  result?: AnalysisResult;
  drained?: { commentsPosted: number; retried: number; failed: number };
}

const isMessage = (m: unknown): m is ConsumerMessage =>
  typeof m === 'object' && m !== null && typeof (m as { type?: unknown }).type === 'string';

/** Analysis deps with the alert stage attached: changes are written to the outbox before edges are stored. */
function withAlerts(deps: ConsumerDeps): AnalysisDeps {
  return {
    ...deps.analysis,
    bypassCooldown: deps.bypassCooldown,
    beforeWrite: async (info) => {
      await enqueueFromChanges(
        info.changes,
        { trigger: info.trigger, bypassCooldown: deps.bypassCooldown },
        deps.outbox,
      );
    },
  };
}

/** Post what is due and schedule the next retry. */
async function drain(deps: ConsumerDeps): Promise<NonNullable<ConsumerOutcome['drained']>> {
  const r = await drainOutbox(deps.outbox);
  await scheduleDrain(r.nextDueAtSec, deps.outbox);
  return { commentsPosted: r.commentsPosted, retried: r.retried, failed: r.failed };
}

/**
 * Queue consumer body. One message per call.
 * - analyze-issue: full analysis with slip detection, then post due alerts.
 * - link-created / link-deleted: refresh edges around an end of the link (no slip detection).
 * - issue-deleted: drop the issue's edges and snapshot.
 * - reevaluate-dependent: the cooldown ended; alert for edges that are still at risk.
 * - drain-outbox: retry alerts that failed earlier.
 * - recompute-batch: daily recompute of a batch of issues.
 */
export async function handleMessage(
  message: unknown,
  deps: ConsumerDeps,
): Promise<ConsumerOutcome> {
  if (!isMessage(message)) return { handled: 'ignored' };
  const { repos } = deps;

  switch (message.type) {
    case 'issue-deleted':
      await repos.edges.deleteForIssue(message.issueId);
      await repos.snapshots.delete(message.issueId);
      return { handled: 'deleted' };
    case 'link-deleted':
      await repos.edges.delete(message.edge.blockerId, message.edge.dependentId);
      return runLocked(
        message,
        message.edge.dependentId,
        { detectSlip: false, trigger: 'refresh' },
        'link-removed',
        deps,
      );
    case 'link-created':
      return runLocked(
        message,
        message.edge.blockerId,
        { detectSlip: false, trigger: 'link-created' },
        'refreshed',
        deps,
      );
    case 'analyze-issue':
      // Edits made from now on schedule a fresh analysis instead of being swallowed by this one.
      await repos.meta.clearScheduled(message.issueId);
      return runLocked(message, message.issueId, { detectSlip: true }, 'analyzed', deps);
    case 'drain-outbox':
      return { handled: 'drained', drained: await drain(deps) };
    case 'reevaluate-dependent':
      return reevaluate(message.dependentId, deps);
    case 'recompute-batch':
      return recomputeBatch(message, deps);
    default:
      return { handled: 'ignored' };
  }
}

async function runLocked(
  message: ConsumerMessage,
  issueId: string,
  options: { detectSlip: boolean; trigger?: AlertTrigger },
  handled: ConsumerOutcome['handled'],
  deps: ConsumerDeps,
): Promise<ConsumerOutcome> {
  const nonce = deps.nonce();
  const nowMs = deps.analysis.now();
  if (!(await deps.repos.meta.acquireLock(issueId, nowMs, nonce))) {
    const attempt = (message.attempt ?? 0) + 1;
    if (attempt > MAX_BUSY_RETRIES) return { handled: 'gave-up' };
    await deps.queue.push([{ body: { ...message, attempt }, delayInSeconds: BUSY_RETRY_SECONDS }]);
    return { handled: 'busy-requeued' };
  }
  try {
    const result = await analyzeIssue(issueId, withAlerts(deps), options);
    let drained: ConsumerOutcome['drained'];
    if (result.status === 'ok') {
      try {
        drained = await drain(deps);
      } catch {
        // The outbox rows are stored, so the retry event or the daily recompute will post them.
        deps.analysis.logger?.info('drain failed', { focus: result.focusKey });
      }
    }
    return { handled, result, drained };
  } finally {
    await deps.repos.meta.releaseLock(issueId, nonce);
  }
}

/** Build the outbox payload from a stored edge (used when a cooldown ends). */
async function enqueueFromEdge(edge: EdgeRecord, deps: ConsumerDeps): Promise<void> {
  const key = alertKey(edge.blockerId, edge.dependentId, edge.blockerEta, edge.severity);
  await deps.outbox.repos.alerts.enqueue(
    key,
    {
      dependentId: edge.dependentId,
      dependentKey: edge.dependentKey,
      blockerId: edge.blockerId,
      blockerKey: edge.blockerKey,
      severity: edge.severity,
    },
    {
      change: 'severity',
      blockerEta: edge.blockerEta,
      dependentEta: edge.dependentEta,
      release: edge.release,
      projectedVia: edge.projectedVia,
    },
    deps.analysis.now(),
    undefined,
  );
}

/**
 * The cooldown of a dependent ended. Re-read the current state; for each edge that is still at
 * risk and was held back, queue the alert (the comment then lists what else changed). Held-back
 * changes whose edge is no longer at risk are marked resolved and nothing is posted for them.
 */
async function reevaluate(dependentId: string, deps: ConsumerDeps): Promise<ConsumerOutcome> {
  const { alerts, meta } = deps.repos;
  const nowMs = deps.analysis.now();
  await meta.clearReevalMarker(dependentId);

  const lastSent = await alerts.lastSentAt(dependentId);
  const cooldown = deps.analysis.settings.cooldownMinutes;
  if (
    !deps.bypassCooldown &&
    isCoolingDown(nowMs, lastSent === undefined ? undefined : lastSent * 1000, cooldown)
  ) {
    await scheduleReevaluation(
      dependentId,
      cooldownEndsAtMs((lastSent as number) * 1000, cooldown),
      deps.outbox,
    );
    return { handled: 'reevaluated' };
  }

  const nonce = deps.nonce();
  if (await meta.acquireLock(dependentId, nowMs, nonce)) {
    try {
      // Refresh the dependent's edges from Jira first (no slip detection, no alerts for unchanged edges).
      await analyzeIssue(
        dependentId,
        { ...deps.analysis },
        { detectSlip: false, trigger: 'refresh' },
      );
    } finally {
      await meta.releaseLock(dependentId, nonce);
    }
  }

  const rows = await alerts.pendingCooldown(dependentId);
  const edges = (await deps.repos.edges.listByDependent(dependentId)).items.map((i) => i.value);
  const resolved: string[] = [];
  for (const row of rows) {
    const edge = edges.find((e) => e.blockerId === row.value.blockerId);
    const stillAtRisk =
      !!edge &&
      isAtRisk(edge.severity) &&
      deps.analysis.settings.alertSeverities.includes(
        edge.severity as 'watch' | 'high' | 'critical',
      );
    const accepted = edge?.acceptedEta !== undefined && edge.acceptedEta === edge.blockerEta;
    if (!edge || !stillAtRisk || accepted) {
      resolved.push(row.key); // the risk is gone: nothing to tell anyone
    } else if (
      alertKey(edge.blockerId, edge.dependentId, edge.blockerEta, edge.severity) === row.key
    ) {
      await enqueueFromEdge(edge, deps); // this is the current state: it becomes the alert
    }
    // else: an earlier state the edge has moved on from. It stays held and is listed under
    // "Also changed since last alert" in the comment that goes out for the current state.
  }
  if (resolved.length) await alerts.markResolved(resolved, nowMs);
  return { handled: 'reevaluated', drained: await drain(deps) };
}

const RECOMPUTE_BUDGET_REQUESTS = 400;

async function recomputeBatch(
  message: Extract<ConsumerMessage, { type: 'recompute-batch' }>,
  deps: ConsumerDeps,
): Promise<ConsumerOutcome> {
  void RECOMPUTE_BUDGET_REQUESTS;
  const remaining = [...message.ids];
  while (remaining.length > 0) {
    const id = remaining[0] as string;
    const nonce = deps.nonce();
    if (!(await deps.repos.meta.acquireLock(id, deps.analysis.now(), nonce))) {
      remaining.shift(); // someone else is analysing it right now: that analysis is as good as ours
      continue;
    }
    try {
      const result = await analyzeIssue(id, withAlerts(deps), { detectSlip: true });
      if (
        result.status === 'error' &&
        (result.error?.kind === 'budget' || result.error?.kind === 'rate-limited')
      ) {
        // Out of budget: hand the rest to a fresh invocation instead of dropping it.
        await deps.queue.push([
          {
            body: { type: 'recompute-batch', ids: remaining },
            delayInSeconds: result.error.retryAfterMs
              ? Math.ceil(result.error.retryAfterMs / 1000)
              : 30,
          },
        ]);
        break;
      }
    } finally {
      await deps.repos.meta.releaseLock(id, nonce);
    }
    remaining.shift();
  }
  const drained = await drain(deps);
  return { handled: 'batch', drained };
}
