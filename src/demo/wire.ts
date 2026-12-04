import { ensureFieldIds } from '../analysis/fields';
import { createJiraClient } from '../jira/client';
import { forgeRequester } from '../jira/forge';
import { createLogger } from '../log';
import { createRepos } from '../storage';
import { createForgeStorage } from '../storage/forge';
import { CompositeTeamResolver, JiraFallbackResolver } from '../teams';
import { createForgeQueue } from '../triggers/forge';
import type { RunnerDeps } from './runner';

/**
 * Real wiring of the demo. It always runs as the app (the app owns the demo projects, so no user
 * context is needed). `budget` is the time this invocation may spend on Jira calls.
 */
export async function buildDemoDeps(budget: {
  deadlineMs: number;
  maxRequests: number;
}): Promise<RunnerDeps> {
  const repos = createRepos(createForgeStorage());
  const started = Date.now();
  const jira = createJiraClient({
    request: forgeRequester('app'),
    deadlineMs: started + budget.deadlineMs,
    maxRequests: budget.maxRequests,
  });
  const [settings, fieldIds] = await Promise.all([
    repos.settings.get(),
    ensureFieldIds(jira, repos.meta, started),
  ]);
  const queue = createForgeQueue();
  const logger = createLogger();
  const analysis = {
    jira,
    repos,
    teams: new CompositeTeamResolver([new JiraFallbackResolver()]),
    settings,
    fieldIds,
    now: Date.now,
    logger,
  };
  let n = 0;
  return {
    queue,
    now: Date.now,
    timeZone: fieldIds.timeZone,
    analysis,
    actions: {
      jira,
      settings: repos.settings,
      consumer: {
        analysis,
        outbox: { jira, repos, settings, fieldIds, queue, now: Date.now, logger },
        repos,
        queue,
        nonce: () => `${started}-${n++}`,
      },
    },
  };
}
