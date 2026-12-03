import { ensureFieldIds } from '../analysis/fields';
import { createJiraClient } from '../jira/client';
import { forgeRequester } from '../jira/forge';
import { createLogger } from '../log';
import { createRepos } from '../storage';
import { createForgeStorage } from '../storage/forge';
import { CompositeTeamResolver, JiraFallbackResolver } from '../teams';
import { handleMessage } from './consumer';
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

export async function analyzeConsumer(event: { body?: unknown }) {
  const repos = createRepos(createForgeStorage());
  const logger = createLogger();
  const startedAt = Date.now();
  const jira = createJiraClient({
    request: forgeRequester('app'),
    deadlineMs: startedAt + JIRA_BUDGET_MS,
    maxRequests: 80,
  });
  const [settings, fieldIds] = await Promise.all([
    repos.settings.get(),
    ensureFieldIds(jira, repos.meta, startedAt),
  ]);
  const outcome = await handleMessage(event.body, {
    analysis: {
      jira,
      repos,
      teams: new CompositeTeamResolver([new JiraFallbackResolver()]),
      settings,
      fieldIds,
      now: Date.now,
      logger,
    },
    repos,
    queue: createForgeQueue(),
    nonce: () => `${startedAt}-${Math.random().toString(36).slice(2, 8)}`,
  });
  logger.info('message handled', { handled: outcome.handled, status: outcome.result?.status });
  return outcome.handled;
}
