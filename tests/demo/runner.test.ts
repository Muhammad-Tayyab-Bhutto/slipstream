import { describe, expect, it } from 'vitest';
import { demoStatus, requestLoad, requestReset, runDemoMessage } from '../../src/demo/runner';
import type { RunnerDeps } from '../../src/demo/runner';
import { CompositeTeamResolver, JiraFallbackResolver } from '../../src/teams';
import type { QueueEvent } from '../../src/triggers/handler';
import { demoSite } from './helpers';

function setup(budgetMs?: number) {
  const site = demoSite();
  const pushed: QueueEvent[] = [];
  const queue = { push: async (e: QueueEvent[]) => void pushed.push(...e) };
  const now = () => site.clock.now;
  const analysis = {
    jira: site.jira,
    repos: site.repos,
    teams: new CompositeTeamResolver([new JiraFallbackResolver()]),
    settings: undefined as never,
    fieldIds: site.fieldIds,
    now,
  };
  const deps: RunnerDeps = {
    queue,
    now,
    timeZone: 'Etc/UTC',
    budgetMs,
    analysis,
    actions: {
      jira: site.jira,
      settings: site.repos.settings,
      consumer: {
        analysis,
        outbox: {
          jira: site.jira,
          repos: site.repos,
          settings: undefined as never,
          fieldIds: site.fieldIds,
          queue,
          now,
        },
        repos: site.repos,
        queue,
        nonce: () => 'n',
      },
    },
  };
  return { site, deps, pushed };
}

describe('demo load and reset through the queue', () => {
  it('requests a load once, runs it, and reports ready', async () => {
    const { site, deps, pushed } = setup();
    expect(await demoStatus(site.repos)).toEqual({ status: 'none', projects: [] });
    const first = await requestLoad('admin-1', { ...deps, repos: site.repos });
    expect(first.ok).toBe(true);
    expect(pushed).toEqual([{ body: { type: 'demo-load', leadAccountId: 'admin-1' } }]);
    expect((await demoStatus(site.repos)).status).toBe('loading');
    expect((await requestLoad('admin-1', { ...deps, repos: site.repos })).ok).toBe(false);

    expect(await runDemoMessage({ type: 'demo-load', leadAccountId: 'admin-1' }, deps)).toBe(
      'done',
    );
    expect(await demoStatus(site.repos)).toMatchObject({
      status: 'ready',
      step: 'S1',
      nextStep: 'S3',
      projects: ['SLIPPLAT', 'SLIPPAY', 'SLIPMOB'],
    });
    expect((await requestLoad('admin-1', { ...deps, repos: site.repos })).message).toMatch(
      /already loaded/,
    );
  });

  it('continues in a new event when the time slice runs out, and still finishes', async () => {
    const { site, deps, pushed } = setup(-1);
    const message = { type: 'demo-load', leadAccountId: 'admin-1' } as const;
    let rounds = 0;
    while ((await runDemoMessage(message, deps)) === 'continued') {
      rounds++;
      expect(rounds).toBeLessThan(200);
    }
    expect(rounds).toBeGreaterThan(5);
    expect(pushed.length).toBe(rounds);
    expect((await demoStatus(site.repos)).status).toBe('ready');
    expect(site.writes.projects.size).toBe(3);
  });

  it('resets through the queue', async () => {
    const { site, deps, pushed } = setup();
    await runDemoMessage({ type: 'demo-load', leadAccountId: 'admin-1' }, deps);
    expect((await requestReset({ ...deps, repos: site.repos })).ok).toBe(true);
    expect((await demoStatus(site.repos)).status).toBe('resetting');
    expect(pushed.at(-1)).toEqual({ body: { type: 'demo-reset' } });
    await runDemoMessage({ type: 'demo-reset' }, deps);
    expect(await demoStatus(site.repos)).toEqual({ status: 'none', projects: [] });
    expect(site.writes.projects.size).toBe(0);
  });
});
