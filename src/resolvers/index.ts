import Resolver from '@forge/resolver';
import { ensureFieldIds } from '../analysis/fields';
import { createJiraClient } from '../jira/client';
import { createFallbackClient } from '../jira/fallback';
import { forgeRequester } from '../jira/forge';
import { rewindSlip, simulateSlip } from '../demo/actions';
import { demoStatus, requestLoad, requestReset } from '../demo/runner';
import { buildDemoDeps } from '../demo/wire';
import { acceptRisk, notifyOwner } from '../services/actions';
import { getDashboard } from '../services/dashboard';
import { getPanelData } from '../services/panel';
import { getSettings, listProjects, saveSettings } from '../services/settings';
import type { ActionResult, DashboardFilters } from '../shared/dto';
import { createRepos } from '../storage';
import { createForgeStorage } from '../storage/forge';
import {
  CompositeTeamResolver,
  JiraFallbackResolver,
  TwgTeamResolver,
  metaTeamCache,
  probeTwg,
} from '../teams';
import { forgeTwgQuery } from '../teams/forge';

/**
 * Backend for the three UI Kit pages. Thin: it builds the dependencies and calls the services, so
 * the panel, the dashboard and the Rovo actions all use the same code.
 */

const BUDGET_MS = 20_000; // resolvers have 25 s

async function build() {
  const repos = createRepos(createForgeStorage());
  const started = Date.now();
  const app = createJiraClient({
    request: forgeRequester('app'),
    deadlineMs: started + BUDGET_MS,
    maxRequests: 60,
    maxAttempts: 2,
  });
  const user = createJiraClient({
    request: forgeRequester('user'),
    deadlineMs: started + BUDGET_MS,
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

const issueKeyOf = (req: {
  payload?: { issueKey?: string };
  context?: { extension?: { issue?: { key?: string } } };
}) => req.context?.extension?.issue?.key ?? req.payload?.issueKey ?? '';

const resolver = new Resolver();

resolver.define('getPanelData', async (req) => {
  const d = await build();
  const r = await getPanelData(issueKeyOf(req as never), {
    jira: d.jira,
    fieldIds: d.fieldIds,
    settings: d.settings,
    teams: d.teams,
    now: d.now,
    userContext: true,
    repos: d.repos,
    baseUrl: d.fieldIds.baseUrl,
    viewAs: d.jira.mode(),
  });
  // viewAs is read after the calls, so it reflects a fallback that happened during them.
  return r.ok ? { ok: true, data: { ...r.data, viewAs: d.jira.mode() } } : r;
});

resolver.define('acceptRisk', async (req): Promise<ActionResult> => {
  const { blockerId, dependentId } = (req.payload ?? {}) as {
    blockerId?: string;
    dependentId?: string;
  };
  if (!blockerId || !dependentId) return { ok: false, message: 'Missing issue.' };
  const d = await build();
  return acceptRisk(blockerId, dependentId, { repos: d.repos } as never);
});

resolver.define('notifyOwner', async (req): Promise<ActionResult> => {
  const { blockerKey, note } = (req.payload ?? {}) as { blockerKey?: string; note?: string };
  if (!blockerKey) return { ok: false, message: 'Missing issue.' };
  const d = await build();
  return notifyOwner(blockerKey, note, {
    jira: d.jira,
    fieldIds: d.fieldIds,
    settings: d.settings,
    teams: d.teams,
    now: d.now,
    userContext: true,
    repos: d.repos,
    poster: d.jira,
    baseUrl: d.fieldIds.baseUrl,
  });
});

resolver.define('getDashboard', async (req) => {
  const d = await build();
  const filters = ((req.payload ?? {}) as { filters?: DashboardFilters }).filters ?? {};
  const [data, hints] = await Promise.all([
    getDashboard(filters, {
      jira: d.jira,
      repos: d.repos,
      settings: d.settings,
      fieldIds: d.fieldIds,
      now: d.now,
      baseUrl: d.fieldIds.baseUrl,
    }),
    d.repos.meta.ui.get(),
  ]);
  return { data, gettingStartedDismissed: !!hints?.gettingStartedDismissed };
});

resolver.define('dismissGettingStarted', async () => {
  const d = await build();
  await d.repos.meta.ui.set('', { gettingStartedDismissed: true });
  return { ok: true };
});

resolver.define('getSettings', async () => {
  const d = await build();
  return getSettings({ jira: d.jira, repos: d.repos });
});

resolver.define('saveSettings', async (req) => {
  const d = await build();
  return saveSettings(req.payload, { jira: d.jira, repos: d.repos });
});

/** Settings "Check connection": proves the signed-in user's access and Teamwork Graph, and remembers the result. */
resolver.define('checkAccess', async (req) => {
  const repos = createRepos(createForgeStorage());
  const accountId = (req as { context?: { accountId?: string } }).context?.accountId;
  const user = createJiraClient({ request: forgeRequester('user'), maxAttempts: 1 });
  const me = await user.get('/rest/api/3/myself');
  const userAccess = me.ok
    ? { ok: true as const }
    : { ok: false as const, kind: me.error.kind, detail: me.error.detail };
  const twg = me.ok
    ? await probeTwg(forgeTwgQuery, accountId)
    : { state: 'no-user-context' as const, teams: 0 };
  await repos.meta.twgStatus.set(
    '',
    { state: twg.state, checkedAt: Date.now() },
    Date.now(),
    30 * 24 * 3_600_000,
  );
  return { userAccess, twg };
});

resolver.define('listProjects', async (req) => {
  const d = await build();
  return listProjects(((req.payload ?? {}) as { query?: string }).query ?? '', { jira: d.jira });
});

/**
 * Demo controls. The settings page is a Jira admin page, so only admins can reach it. The check
 * below only turns someone away when Jira positively says they are not an admin.
 */
async function denyUnlessAdmin(): Promise<ActionResult | undefined> {
  const user = createJiraClient({ request: forgeRequester('user'), maxAttempts: 1 });
  const r = await user.get<{ permissions?: { ADMINISTER?: { havePermission?: boolean } } }>(
    '/rest/api/3/mypermissions?permissions=ADMINISTER',
  );
  if (r.ok && r.data.permissions?.ADMINISTER?.havePermission === false)
    return { ok: false, message: 'Only a Jira administrator can change the demo data.' };
  return undefined;
}
const accountIdOf = (req: unknown) =>
  (req as { context?: { accountId?: string } }).context?.accountId ?? '';
resolver.define('getDemoState', async () => {
  const repos = createRepos(createForgeStorage());
  return demoStatus(repos);
});
resolver.define('demoLoad', async (req): Promise<ActionResult> => {
  const denied = await denyUnlessAdmin();
  if (denied) return denied;
  const accountId = accountIdOf(req);
  if (!accountId) return { ok: false, message: 'Could not tell who you are. Reload the page.' };
  const d = await buildDemoDeps({ deadlineMs: 15_000, maxRequests: 20 });
  return requestLoad(accountId, { ...d, repos: d.actions.consumer.repos });
});
resolver.define('demoSlip', async (): Promise<ActionResult> => {
  const denied = await denyUnlessAdmin();
  if (denied) return denied;
  const d = await buildDemoDeps({ deadlineMs: 20_000, maxRequests: 150 });
  const r = await simulateSlip(d.actions);
  return {
    ok: r.ok,
    message: r.ok
      ? `SLIPPLAT-1 moved to ${r.step === 'S3' ? 'sprint 3' : 'sprint 4'}. ${r.commentsPosted ?? 0} alert comment(s) posted.`
      : (r.message ?? 'Could not simulate the slip.'),
  };
});
resolver.define('demoRewind', async (): Promise<ActionResult> => {
  const denied = await denyUnlessAdmin();
  if (denied) return denied;
  const d = await buildDemoDeps({ deadlineMs: 20_000, maxRequests: 150 });
  const r = await rewindSlip(d.actions);
  return {
    ok: r.ok,
    message: r.ok ? 'SLIPPLAT-1 is back in sprint 1.' : (r.message ?? 'Could not rewind.'),
  };
});
resolver.define('demoReset', async (): Promise<ActionResult> => {
  const denied = await denyUnlessAdmin();
  if (denied) return denied;
  const d = await buildDemoDeps({ deadlineMs: 15_000, maxRequests: 20 });
  return requestReset({ ...d, repos: d.actions.consumer.repos });
});
export const handler = resolver.getDefinitions();
