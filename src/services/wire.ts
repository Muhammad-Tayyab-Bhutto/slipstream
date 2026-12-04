import { ensureFieldIds } from '../analysis/fields';
import { createJiraClient } from '../jira/client';
import { createFallbackClient } from '../jira/fallback';
import { forgeRequester } from '../jira/forge';
import { createRepos } from '../storage';
import { createForgeStorage } from '../storage/forge';
import {
  CompositeTeamResolver,
  JiraFallbackResolver,
  TwgTeamResolver,
  metaTeamCache,
} from '../teams';
import { forgeTwgQuery } from '../teams/forge';

/**
 * Dependencies of the read-only services (panel, dashboard, settings, Rovo actions) in one
 * invocation. Reads run as the signed-in user when that works and as the app otherwise; `app`
 * is the app-only client for anything that must not depend on a user.
 */
export async function buildServices(budgetMs: number) {
  const repos = createRepos(createForgeStorage());
  const started = Date.now();
  const app = createJiraClient({
    request: forgeRequester('app'),
    deadlineMs: started + budgetMs,
    maxRequests: 60,
    maxAttempts: 2,
  });
  const user = createJiraClient({
    request: forgeRequester('user'),
    deadlineMs: started + budgetMs,
    maxRequests: 60,
    maxAttempts: 2,
  });
  const jira = createFallbackClient(user, app);
  const [settings, fieldIds] = await Promise.all([
    repos.settings.get(),
    ensureFieldIds(app, repos.meta, started),
  ]);
  return {
    repos,
    jira,
    app,
    settings,
    fieldIds,
    teams: new CompositeTeamResolver(
      [
        // Teamwork Graph is used only after the settings check proved it works; otherwise Jira answers.
        new TwgTeamResolver(
          forgeTwgQuery,
          async () => (await repos.meta.twgStatus.get('', Date.now()))?.state === 'connected',
        ),
        new JiraFallbackResolver(),
      ],
      metaTeamCache(repos.meta),
    ),
    now: Date.now,
  };
}
