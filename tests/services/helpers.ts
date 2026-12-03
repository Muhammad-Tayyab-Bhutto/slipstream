import type { PanelDeps } from '../../src/services/panel';
import type { ActionDeps } from '../../src/services/actions';
import type { DashboardDeps } from '../../src/services/dashboard';
import { handleMessage } from '../../src/triggers/consumer';
import { buildDemo, idOf } from '../fixtures/demo';
import { updateIssue } from '../analysis/setup';
import { consumer } from '../triggers/helpers';

/** A demo site where the slip has already happened and been stored. */
export async function slippedSite() {
  const c = consumer();
  await handleMessage({ type: 'analyze-issue', issueId: idOf('SLIPPLAT-1') }, c.deps);
  updateIssue(
    c.site.jira,
    buildDemo('S3').issues.find((i) => i.key === 'SLIPPLAT-1')!,
  );
  c.site.clock.now += 60_000;
  await handleMessage({ type: 'analyze-issue', issueId: idOf('SLIPPLAT-1') }, c.deps);
  const base = {
    jira: c.site.jira,
    fieldIds: { ...c.site.deps.fieldIds, baseUrl: 'https://example.atlassian.net' },
    settings: c.site.deps.settings,
    teams: c.site.deps.teams,
    now: c.site.deps.now,
    userContext: true,
  };
  const panel: PanelDeps = {
    ...base,
    repos: c.site.repos,
    baseUrl: 'https://example.atlassian.net',
    viewAs: 'user',
  };
  const dashboard: DashboardDeps = {
    jira: c.site.jira,
    repos: c.site.repos,
    settings: c.site.deps.settings,
    fieldIds: base.fieldIds,
    now: c.site.deps.now,
    baseUrl: 'https://example.atlassian.net',
  };
  const actions: ActionDeps = {
    ...base,
    repos: c.site.repos,
    poster: c.site.jira,
    baseUrl: 'https://example.atlassian.net',
  };
  return { ...c, panel, dashboard, actions };
}
