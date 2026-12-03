import { analyzeIssue } from '../analysis/analyze';
import type { AnalysisDeps, AnalysisResult } from '../analysis/analyze';
import type { Repos } from '../storage';
import type { QueuePort } from './handler';
import type { EventAction } from './plan';

/** When another analysis of the same issue is running, try again after this many seconds. */
export const BUSY_RETRY_SECONDS = 10;
export const MAX_BUSY_RETRIES = 5;

export type ConsumerMessage = EventAction & { attempt?: number };

export interface ConsumerDeps {
  analysis: AnalysisDeps;
  repos: Pick<Repos, 'edges' | 'snapshots' | 'meta'>;
  queue: QueuePort;
  /** Called with every finished analysis. The alert stage plugs in here. */
  afterAnalysis?: (result: AnalysisResult) => Promise<void>;
  nonce: () => string;
}

export interface ConsumerOutcome {
  handled:
    'analyzed' | 'refreshed' | 'deleted' | 'link-removed' | 'busy-requeued' | 'gave-up' | 'ignored';
  result?: AnalysisResult;
}

const isMessage = (m: unknown): m is ConsumerMessage =>
  typeof m === 'object' && m !== null && typeof (m as { type?: unknown }).type === 'string';

/**
 * Queue consumer body. One message per call.
 * - analyze-issue: full analysis with slip detection.
 * - link-created: refresh around the blocker (loads both ends, creates the edge).
 * - link-deleted: drop the edge, then refresh around the dependent (its projected ETA changes).
 * - issue-deleted: drop the issue's edges and snapshot.
 * A per-issue lock keeps two analyses of one issue from interleaving; a busy issue is requeued.
 */
export async function handleMessage(
  message: unknown,
  deps: ConsumerDeps,
): Promise<ConsumerOutcome> {
  if (!isMessage(message)) return { handled: 'ignored' };
  const { repos } = deps;

  switch (message.type) {
    case 'issue-deleted': {
      await repos.edges.deleteForIssue(message.issueId);
      await repos.snapshots.delete(message.issueId);
      return { handled: 'deleted' };
    }
    case 'link-deleted': {
      await repos.edges.delete(message.edge.blockerId, message.edge.dependentId);
      return runLocked(message, message.edge.dependentId, false, 'link-removed', deps);
    }
    case 'link-created':
      return runLocked(message, message.edge.blockerId, false, 'refreshed', deps);
    case 'analyze-issue': {
      // Edits made from now on schedule a fresh analysis instead of being swallowed by this one.
      await repos.meta.clearScheduled(message.issueId);
      return runLocked(message, message.issueId, true, 'analyzed', deps);
    }
    default:
      return { handled: 'ignored' };
  }
}

async function runLocked(
  message: ConsumerMessage,
  issueId: string,
  detectSlip: boolean,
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
    const result = await analyzeIssue(issueId, deps.analysis, { detectSlip });
    if (result.status === 'ok' && deps.afterAnalysis) {
      try {
        await deps.afterAnalysis(result);
      } catch {
        // Edges are already stored, so a retry would see no change. The daily recompute posts any
        // alert that was missed, so the failure is contained here instead of failing the message.
        deps.analysis.logger?.info('alert stage failed', { focus: result.focusKey });
      }
    }
    return { handled, result };
  } finally {
    await deps.repos.meta.releaseLock(issueId, nonce);
  }
}
