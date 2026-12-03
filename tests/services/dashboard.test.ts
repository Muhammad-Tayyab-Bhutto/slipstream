import { describe, expect, it } from 'vitest';
import { PAGE_SIZE, buildMatrix, filterAndSort, getDashboard } from '../../src/services/dashboard';
import { acceptRisk, notifyOwner } from '../../src/services/actions';
import { getSettings, listProjects, saveSettings } from '../../src/services/settings';
import { createRepos } from '../../src/storage';
import type { EdgeRecord } from '../../src/storage';
import { createFakeJira } from '../fixtures/fake-jira';
import { MemoryStorage } from '../fixtures/memory-storage';
import { idOf } from '../fixtures/demo';
import { edge, T0 } from '../storage/helpers';
import { slippedSite } from './helpers';

describe('getDashboard on the slipped demo', () => {
  it('shows the counters, the table worst first, and the page data', async () => {
    const site = await slippedSite();
    const d = await getDashboard({}, site.dashboard);
    expect(d.counters).toMatchObject({
      critical: 1,
      high: 1,
      watch: 2,
      noEta: 0,
      slippedThisWeek: 1,
      truncated: false,
    });
    expect(d.rows.map((r) => r.severity)).toEqual(['critical', 'high', 'watch', 'watch']);
    expect(d.rows[0]).toMatchObject({
      blockerKey: 'SLIPPLAT-1',
      dependentKey: 'SLIPPAY-1',
      blockerSummary: 'Summary of SLIPPLAT-1',
      blockerTeam: 'Platform',
      dependentTeam: 'Payments',
      release: '2026-12-28',
      slip: { from: '2026-12-17', to: '2026-12-31' },
      blockerUrl: 'https://example.atlassian.net/browse/SLIPPLAT-1',
    });
    expect(d.timeline).toHaveLength(14);
    expect(d.timeline.at(-1)).toMatchObject({ count: 1 });
    expect(d.options).toMatchObject({
      teams: ['Mobile', 'Payments', 'Platform'],
      projects: ['SLIPMOB', 'SLIPPAY', 'SLIPPLAT'],
      releases: ['2026-12-28'],
    });
    expect(d.setup).toEqual({ watchedProjects: 3, hasData: true });
    expect(d.total).toBe(4);
    expect(d.capped).toBe(false);
  });

  it('filters by severity, team, project and release, and sorts by date', async () => {
    const site = await slippedSite();
    const only = async (f: Parameters<typeof getDashboard>[0]) =>
      (await getDashboard(f, site.dashboard)).rows.map((r) => `${r.blockerKey}>${r.dependentKey}`);
    expect(await only({ severity: 'high' })).toEqual(['SLIPPLAT-1>SLIPPAY-3']);
    expect((await only({ team: 'Mobile' })).sort()).toEqual([
      'SLIPPAY-1>SLIPMOB-1',
      'SLIPPLAT-1>SLIPMOB-2',
    ]);
    expect((await only({ project: 'SLIPPAY' })).length).toBe(3);
    expect(await only({ release: '2026-12-28' })).toEqual(['SLIPPLAT-1>SLIPPAY-1']);
    expect(await only({ severity: 'no-eta' })).toEqual([]);
    const byDate = await getDashboard({ sort: 'date' }, site.dashboard);
    expect(byDate.rows.map((r) => r.blockerEta)).toEqual(
      [...byDate.rows.map((r) => r.blockerEta)].sort(),
    );
    const reversed = await getDashboard({ descending: false }, site.dashboard);
    expect(reversed.rows[0]?.severity).toBe('watch');
  });

  it('builds the team matrix of who blocks whom', async () => {
    const d = await getDashboard({}, await slippedSite().then((s) => s.dashboard));
    expect(d.matrix).toEqual([
      { blocking: 'Platform', blocked: 'Payments', count: 2, worst: 'critical' },
      { blocking: 'Payments', blocked: 'Mobile', count: 1, worst: 'watch' },
      { blocking: 'Platform', blocked: 'Mobile', count: 1, worst: 'watch' },
    ]);
  });

  it('is empty and says what to do on a fresh site', async () => {
    const repos = createRepos(new MemoryStorage());
    const d = await getDashboard(
      {},
      {
        jira: createFakeJira(),
        repos,
        settings: await repos.settings.get(),
        fieldIds: {},
        now: () => T0,
      },
    );
    expect(d.rows).toEqual([]);
    expect(d.counters).toMatchObject({
      critical: 0,
      high: 0,
      watch: 0,
      noEta: 0,
      stale: 0,
      slippedThisWeek: 0,
    });
    expect(d.setup).toEqual({ watchedProjects: 0, hasData: false });
    expect(d.timeline).toHaveLength(14);
  });

  it('pages the table 20 rows at a time and reads summaries for the visible page only', async () => {
    const repos = createRepos(new MemoryStorage());
    const jira = createFakeJira();
    await repos.edges.upsertMany(
      Array.from({ length: 45 }, (_, i) =>
        edge(`${100 + i}`, `${200 + i}`, 'high', {
          blockerKey: `B-${i}`,
          dependentKey: `D-${i}`,
          blockerEta: `2027-01-${String(1 + (i % 28)).padStart(2, '0')}`,
        }),
      ),
    );
    const deps = { jira, repos, settings: await repos.settings.get(), fieldIds: {}, now: () => T0 };
    const p0 = await getDashboard({ page: 0 }, deps);
    const p2 = await getDashboard({ page: 2 }, deps);
    expect([p0.rows.length, p2.rows.length, p0.total, p0.pageSize]).toEqual([PAGE_SIZE, 5, 45, 20]);
    expect(jira.log.filter((l) => l.includes('/search/jql')).length).toBe(2); // one search per page, never one per row
  });

  it('pure helpers: filterAndSort and buildMatrix ignore same-team edges and restricted ones are dropped before', () => {
    const edges: EdgeRecord[] = [
      edge('1', '2', 'critical', { crossTeam: false }),
      edge('3', '4', 'high', { blockerTeam: 'A', dependentTeam: 'B' }),
    ];
    expect(buildMatrix(edges)).toEqual([{ blocking: 'A', blocked: 'B', count: 1, worst: 'high' }]);
    expect(filterAndSort(edges, {}).map((e) => e.severity)).toEqual(['critical', 'high']);
  });
});

describe('settings service', () => {
  it('returns settings, status and the site link types', async () => {
    const repos = createRepos(new MemoryStorage());
    const jira = createFakeJira();
    jira.routes.set('/rest/api/3/issueLinkType', {
      issueLinkTypes: [{ name: 'Relates' }, { name: 'Blocks' }],
    });
    const data = await getSettings({ jira, repos });
    expect(data.availableLinkTypes).toEqual(['Blocks', 'Relates']);
    expect(data.status).toEqual({ twg: 'unknown', teamData: 'Jira fallback', watchedEdges: 0 });
    expect(data.settings.cooldownMinutes).toBe(15);
  });

  it('saves valid settings and returns field errors for invalid ones without saving', async () => {
    const repos = createRepos(new MemoryStorage());
    const jira = createFakeJira();
    expect(
      await saveSettings({ projects: ['PLAT'], cooldownMinutes: 30 }, { jira, repos }),
    ).toMatchObject({ ok: true, settings: { projects: ['PLAT'], cooldownMinutes: 30 } });
    const bad = await saveSettings({ staleDays: -1, alertSeverities: ['no-eta'] }, { jira, repos });
    expect(bad).toMatchObject({
      ok: false,
      errors: { staleDays: expect.any(String), alertSeverities: expect.any(String) },
    });
    expect((await repos.settings.get()).cooldownMinutes).toBe(30);
  });

  it('lists projects for the picker and survives a failing call', async () => {
    const jira = createFakeJira();
    jira.routes.set('/rest/api/3/project/search', {
      values: [{ key: 'PLAT', name: 'Platform' }],
      isLast: false,
    });
    expect(await listProjects('pl', { jira })).toEqual({
      projects: [{ key: 'PLAT', name: 'Platform' }],
      more: true,
    });
    expect(await listProjects('', { jira: createFakeJira() })).toEqual({
      projects: [],
      more: false,
    });
  });
});

describe('panel actions', () => {
  it('accepts a risk only for a tracked at-risk edge', async () => {
    const site = await slippedSite();
    expect(await acceptRisk(idOf('SLIPPLAT-1'), idOf('SLIPPAY-1'), site.actions)).toMatchObject({
      ok: true,
    });
    expect(await acceptRisk(idOf('SLIPPLAT-1'), idOf('SLIPPLAT-1'), site.actions)).toMatchObject({
      ok: false,
    });
  });

  it('notifies the blocker owner with a structured comment on the blocker', async () => {
    const site = await slippedSite();
    const before = site.site.jira.comments.length;
    const r = await notifyOwner('SLIPPLAT-1', undefined, site.actions);
    expect(r).toMatchObject({
      ok: true,
      message: expect.stringContaining('Name of acct-SLIPPLAT-1'),
    });
    const posted = site.site.jira.comments.slice(before);
    expect(posted).toHaveLength(1);
    expect(posted[0]?.issueId).toBe(idOf('SLIPPLAT-1'));
    const text = JSON.stringify(posted[0]?.body);
    expect(text).toContain('acct-SLIPPLAT-1');
    expect(text).toContain('SLIPPAY-1');
    expect(text).toContain('Please confirm the date');
  });

  it('says so when nothing is at risk, and reports permission problems plainly', async () => {
    const site = await slippedSite();
    expect(await notifyOwner('SLIPPLAT-2', undefined, site.actions)).toMatchObject({
      ok: false,
      message: expect.stringContaining('nobody to notify'),
    });
    site.site.jira.failComments({ kind: 'forbidden', status: 403, message: 'x', attempts: 1 }, 1);
    expect(await notifyOwner('SLIPPLAT-1', 'please', site.actions)).toMatchObject({
      ok: false,
      message: expect.stringContaining('not allowed'),
    });
    expect(await notifyOwner('NOPE-1', undefined, site.actions)).toMatchObject({ ok: false });
  });
});
