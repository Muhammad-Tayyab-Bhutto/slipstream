import { buildRecomputeQueries, searchPage } from '../jira/search';
import type { JiraClient } from '../jira/client';
import type { Logger } from '../log';
import { needsScheduling } from '../alerts/cooldown';
import { toEpochSeconds } from '../storage';
import type { Repos, Settings } from '../storage';
import type { QueuePort } from './handler';

export const RECOMPUTE_BATCH = 10;
/** Stop reading search pages after this long and resume in a fresh invocation. */
export const PAGING_BUDGET_MS = 600_000;
const KEEP_DAYS = 30;

export interface DailyDeps {
  jira: JiraClient;
  repos: Pick<Repos, 'alerts' | 'slips' | 'meta'>;
  settings: Settings;
  queue: QueuePort;
  now: () => number;
  logger?: Logger;
}

export interface DailySummary {
  queries: number;
  issues: number;
  batches: number;
  resumed: boolean;
  /** True when time ran out and a continuation was queued. */
  continued: boolean;
  reevaluations: number;
  pruned: number;
  error?: string;
}

type Continue = { queryIndex: number; token?: string };

/**
 * Daily recompute. Scoped to the watched projects only. Reads the issues that carry a dependency
 * link (50 per page), hands them to the queue in batches of 10 so each batch fits the consumer's
 * time limit, and checkpoints when time runs short. It also does the housekeeping: drain the
 * outbox, restart cooldown re-evaluations that lost their event (the last safety net), and prune
 * old slips and alerts. It never reads outside the watched projects.
 */
export async function runDaily(
  deps: DailyDeps,
  from: Continue = { queryIndex: 0 },
): Promise<DailySummary> {
  const started = deps.now();
  const summary: DailySummary = {
    queries: 0,
    issues: 0,
    batches: 0,
    resumed: from.queryIndex > 0 || !!from.token,
    continued: false,
    reevaluations: 0,
    pruned: 0,
  };
  const queries = buildRecomputeQueries(deps.settings);
  summary.queries = queries.length;

  let delay = 0;
  outer: for (let qi = from.queryIndex; qi < queries.length; qi++) {
    let token = qi === from.queryIndex ? from.token : undefined;
    do {
      if (deps.now() - started > PAGING_BUDGET_MS) {
        await deps.repos.meta.dailyCursor.set(
          '',
          {
            cursor: JSON.stringify({ queryIndex: qi, token }),
            startedAt: started,
            processed: summary.issues,
          },
          deps.now(),
        );
        await deps.queue.push([
          { body: { type: 'recompute-continue', queryIndex: qi, token }, delayInSeconds: 1 },
        ]);
        summary.continued = true;
        break outer;
      }
      const page = await searchPage(deps.jira, queries[qi] as string, ['issuetype'], token, 50);
      if (!page.ok) {
        summary.error = page.error.kind;
        deps.logger?.info('daily search failed', { kind: page.error.kind });
        break outer;
      }
      const ids = (page.data.issues ?? [])
        .map((i) => (i as { id?: string }).id)
        .filter((id): id is string => typeof id === 'string');
      for (let i = 0; i < ids.length; i += RECOMPUTE_BATCH) {
        await deps.queue.push([
          {
            body: { type: 'recompute-batch', ids: ids.slice(i, i + RECOMPUTE_BATCH) },
            delayInSeconds: Math.min(delay, 900),
          },
        ]);
        delay += 2; // spread the batches out so they do not all hit Jira at once
        summary.batches++;
      }
      summary.issues += ids.length;
      token = page.data.isLast ? undefined : page.data.nextPageToken;
    } while (token);
  }

  if (!summary.continued) await housekeeping(deps, summary);
  deps.logger?.info('daily recompute', {
    queries: summary.queries,
    issues: summary.issues,
    batches: summary.batches,
    continued: summary.continued,
    reevaluations: summary.reevaluations,
    error: summary.error,
  });
  return summary;
}

async function housekeeping(deps: DailyDeps, summary: DailySummary): Promise<void> {
  const nowMs = deps.now();
  // Outbox rows waiting for a retry.
  await deps.queue.push([{ body: { type: 'drain-outbox' }, delayInSeconds: 1 }]);
  // Last safety net: cooldown rows whose delayed event never fired.
  for (const dependentId of await deps.repos.alerts.dependentsWithPendingCooldown()) {
    const marker = await deps.repos.meta.getReevalMarker(dependentId, nowMs);
    if (!needsScheduling(marker, nowMs)) continue;
    await deps.queue.push([{ body: { type: 'reevaluate-dependent', dependentId } }]);
    summary.reevaluations++;
  }
  const before = toEpochSeconds(nowMs) - KEEP_DAYS * 86_400;
  // Cleanup only: a storage error here must not fail the run.
  try {
    summary.pruned += await deps.repos.slips.prune(before);
    summary.pruned += await deps.repos.alerts.prune(before);
  } catch {
    deps.logger?.info('prune failed', { pruned: summary.pruned });
  }
}
