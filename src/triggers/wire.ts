import { ensureFieldIds } from '../analysis/fields';
import { createJiraClient } from '../jira/client';
import { forgeRequester } from '../jira/forge';
import { createLogger } from '../log';
import { createRepos } from '../storage';
import { createForgeStorage } from '../storage/forge';
import { CompositeTeamResolver, JiraFallbackResolver } from '../teams';
import { isDemoMessage, runDemoMessage } from '../demo/runner';
import { buildDemoDeps } from '../demo/wire';
import { handleMessage } from './consumer';
import { runDaily } from './daily';
import { handleEvent } from './handler';
import { createForgeQueue } from './forge';

/** Real wiring of the trigger and the queue consumer. Everything testable lives in handler.ts and consumer.ts. */

/** Time the consumer keeps for Jira calls: the function limit is 120 s, leave room to write results. */
const JIRA_BUDGET_MS = 90_000;

export async function onJiraEvent(event: unknown) {
  return handleEvent(event, {
    repos: createRepos(createForgeStorage()),
    queue: createForgeQueue(),
    now: Date.now,
    logger: createLogger(),
  });
}

async function buildDeps(client: { deadlineMs: number; maxRequests: number }) {
  const repos = createRepos(createForgeStorage());
  const logger = createLogger();
  const startedAt = Date.now();
  const jira = createJiraClient({
    request: forgeRequester('app'),
    deadlineMs: startedAt + client.deadlineMs,
    maxRequests: client.maxRequests,
  });
  const [settings, fieldIds] = await Promise.all([
    repos.settings.get(),
    ensureFieldIds(jira, repos.meta, startedAt),
  ]);
  const queue = createForgeQueue();
  const analysis = {
    jira,
    repos,
    teams: new CompositeTeamResolver([new JiraFallbackResolver()]),
    settings,
    fieldIds,
    now: Date.now,
    logger,
  };
  const outbox = { jira, repos, settings, fieldIds, queue, now: Date.now, logger };
  return { repos, logger, jira, settings, queue, startedAt, analysis, outbox, fieldIds };
}

export async function analyzeConsumer(event: { body?: unknown }) {
  if (isDemoMessage(event.body)) {
    // A load slice stops after about 80 s of work and hands the rest to a new event.
    const demo = await buildDemoDeps({ deadlineMs: JIRA_BUDGET_MS, maxRequests: 600 });
    return `demo:${await runDemoMessage(event.body, { ...demo, budgetMs: 70_000 })}`;
  }
  const d = await buildDeps({ deadlineMs: JIRA_BUDGET_MS, maxRequests: 400 });
  const body = event.body as { type?: string; queryIndex?: number; token?: string } | undefined;
  if (body?.type === 'recompute-continue') {
    const summary = await runDaily(
      {
        jira: d.jira,
        repos: d.repos,
        settings: d.settings,
        queue: d.queue,
        now: Date.now,
        logger: d.logger,
      },
      { queryIndex: body.queryIndex ?? 0, token: body.token },
    );
    return `continued:${summary.issues}`;
  }
  const outcome = await handleMessage(event.body, {
    analysis: d.analysis,
    outbox: d.outbox,
    repos: d.repos,
    queue: d.queue,
    nonce: () => `${d.startedAt}-${Math.random().toString(36).slice(2, 8)}`,
  });
  d.logger.info('message handled', {
    handled: outcome.handled,
    status: outcome.result?.status,
    comments: outcome.drained?.commentsPosted,
  });
  return outcome.handled;
}

/** Scheduled trigger (daily). Has no user context; runs as the app. */
export async function dailyRecompute() {
  const d = await buildDeps({ deadlineMs: 800_000, maxRequests: 2000 });
  return runDaily({
    jira: d.jira,
    repos: d.repos,
    settings: d.settings,
    queue: d.queue,
    now: Date.now,
    logger: d.logger,
  });
}
