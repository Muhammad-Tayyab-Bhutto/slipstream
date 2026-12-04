import { describe, expect, it } from 'vitest';
import { getPanelData } from '../../src/services/panel';
import { buildDemo, idOf } from '../fixtures/demo';
import { rawIssue } from '../fixtures/fake-jira';
import { issue } from '../fixtures/make';
import { updateIssue } from '../analysis/setup';
import { slippedSite } from './helpers';

const get = async (site: Awaited<ReturnType<typeof slippedSite>>, key: string) => {
  const r = await getPanelData(key, site.panel);
  if (!r.ok) throw new Error(`panel failed: ${r.message}`);
  return r.data;
};

describe('getPanelData', () => {
  it('shows what blocks an issue, with team, owner, severity, dates and the slip', async () => {
    const site = await slippedSite();
    const d = await get(site, 'SLIPPAY-1');
    expect(d.blockedBy).toHaveLength(1);
    expect(d.blockedBy[0]).toMatchObject({
      key: 'SLIPPLAT-1',
      team: 'Platform',
      owner: 'Name of acct-SLIPPLAT-1',
      severity: 'critical',
      blockerEta: '2026-12-31',
      dependentEta: '2026-12-24',
      release: '2026-12-28',
      slip: { from: '2026-12-17', to: '2026-12-31' },
      url: 'https://example.atlassian.net/browse/SLIPPLAT-1',
    });
    expect(d.teamSource).toBe('Jira fallback');
    expect(d.viewAs).toBe('user');
    expect(d.unwatched).toBe(false);
  });

  it('shows the dependents it blocks and the impact chain, naming the issue that sets a projected date', async () => {
    const d = await get(await slippedSite(), 'SLIPPAY-1');
    expect(d.blocking.map((r) => [r.key, r.severity, r.projectedVia])).toEqual([
      ['SLIPMOB-1', 'watch', 'SLIPPLAT-1'],
    ]);
    expect(d.chain.map((c) => [c.key, c.depth])).toEqual([['SLIPMOB-1', 1]]);
    expect(d.affectedTeams).toEqual(['Mobile']);
  });

  it('lists the cross-team dependents of the slipped issue, worst first, and counts same-team ones separately', async () => {
    const site = await slippedSite();
    const d = await get(site, 'SLIPPLAT-1');
    expect(d.blocking.map((r) => [r.key, r.severity])).toEqual([
      ['SLIPPAY-1', 'critical'],
      ['SLIPPAY-3', 'high'],
      ['SLIPMOB-2', 'watch'],
    ]);
    expect(d.chain).toHaveLength(4);
    expect(d.affectedTeams).toEqual(['Mobile', 'Payments']);
    const plat2 = await get(site, 'SLIPPLAT-2');
    expect(plat2.sameTeamBlocking).toBe(1);
    expect(plat2.blocking.map((r) => r.key)).toEqual(['SLIPPAY-2']);
  });

  it('works for an issue in a project that is not watched, and says so', async () => {
    const site = await slippedSite();
    site.panel.settings = { ...site.panel.settings, projects: ['SLIPPLAT'] };
    const d = await get(site, 'SLIPPAY-1');
    expect(d.unwatched).toBe(true);
    expect(d.blockedBy).toHaveLength(1);
  });

  it('shows an issue it cannot read as "Restricted issue" and keeps the rest', async () => {
    const site = await slippedSite();
    site.site.jira.hide(idOf('SLIPPAY-1'));
    const d = await get(site, 'SLIPPLAT-1');
    expect(d.blocking.find((r) => r.restricted)).toMatchObject({
      summary: 'Restricted issue',
      severity: 'none',
      restricted: true,
    });
    expect(d.blocking.filter((r) => !r.restricted).length).toBe(2);
  });

  it('reports No ETA with the issue to fix, and never as a risk', async () => {
    const site = await slippedSite();
    const f = buildDemo('S1').issues.find((i) => i.key === 'SLIPPAY-3')!;
    updateIssue(site.site.jira, { ...f, dueDate: undefined });
    const d = await get(site, 'SLIPPLAT-1');
    const row = d.blocking.find((r) => r.key === 'SLIPPAY-3')!;
    expect(row).toMatchObject({ severity: 'no-eta', missingEtaKey: 'SLIPPAY-3' });
    expect(d.explanation).toContain('Set a sprint, due date or version on SLIPPAY-3');
  });

  it('flags a risk that was accepted', async () => {
    const site = await slippedSite();
    await site.site.repos.edges.acceptRisk(idOf('SLIPPLAT-1'), idOf('SLIPPAY-1'));
    const row = (await get(site, 'SLIPPAY-1')).blockedBy[0]!;
    expect(row.accepted).toBe(true);
  });

  it('gives a plain explanation of the worst rows', async () => {
    const d = await get(await slippedSite(), 'SLIPPAY-1');
    expect(d.explanation).toContain("after SLIPPAY-1's release date 2026-12-28");
    expect(d.explanation).toContain('slipped from 2026-12-17 to 2026-12-31');
    const quiet = await get(await slippedSite(), 'SLIPPAY-2');
    expect(quiet.explanation).toBe('Nothing around SLIPPAY-2 is at risk right now.');
  });

  it('shows an empty panel for an issue with no dependency links', async () => {
    const site = await slippedSite();
    site.site.jira.put_(rawIssue(issue({ id: '9001', key: 'SLIPPLAT-90', project: 'SLIPPLAT' })));
    const d = await get(site, 'SLIPPLAT-90');
    expect(d).toMatchObject({ blockedBy: [], blocking: [], chain: [] });
  });

  it('reports not-found and Jira failures as messages, never as exceptions', async () => {
    const site = await slippedSite();
    expect(await getPanelData('NOPE-1', site.panel)).toMatchObject({
      ok: false,
      reason: 'not-found',
    });
    site.site.jira.failNext({ kind: 'server', status: 500, message: 'x', attempts: 4 }, 99);
    expect(await getPanelData('SLIPPAY-1', site.panel)).toMatchObject({
      ok: false,
      reason: 'error',
      message: expect.stringContaining('Try again'),
    });
  });

  it('does not write anything (it is a read)', async () => {
    const site = await slippedSite();
    const before = JSON.stringify([
      site.site.storage.dump('edge'),
      site.site.storage.dump('alert'),
      site.site.storage.dump('slip'),
    ]);
    await get(site, 'SLIPPAY-1');
    expect(
      JSON.stringify([
        site.site.storage.dump('edge'),
        site.site.storage.dump('alert'),
        site.site.storage.dump('slip'),
      ]),
    ).toBe(before);
  });
});

describe('getPanelData: who to talk to', () => {
  it('Jira fallback: the blocking team and its assignee', async () => {
    const d = await get(await slippedSite(), 'SLIPPAY-1');
    expect(d.blockedBy[0]?.talkTo).toEqual({
      team: 'Platform',
      source: 'Jira fallback',
      people: [{ name: 'Name of acct-SLIPPLAT-1', role: 'assignee' }],
    });
    expect(d.blocking[0]?.talkTo).toBeUndefined(); // only blockers get contacts
  });
  it('Teamwork Graph: team members by name after the assignee', async () => {
    const site = await slippedSite();
    const lookups: string[] = [];
    site.site.jira.use((path) => {
      if (!path.startsWith('/rest/api/3/user/bulk')) return undefined;
      lookups.push(path);
      return {
        ok: true,
        status: 200,
        data: {
          values: [
            { accountId: 'm1', displayName: 'Mia' },
            { accountId: 'm2', displayName: 'Max' },
          ],
        },
      };
    });
    const teams = {
      resolve: async (issue: { project: string; assigneeAccountId?: string }) =>
        issue.project === 'SLIPPLAT'
          ? {
              team: { id: 't-plat', name: 'Platform Core' },
              members: ['acct-SLIPPLAT-1', 'm1', 'm2'],
              source: 'twg' as const,
              owner: { accountId: issue.assigneeAccountId, role: 'assignee' as const },
              degraded: false,
            }
          : site.panel.teams.resolve(issue as never, {
              userContext: true,
              nowMs: 0,
              projectTeamLabels: {},
            }),
    };
    const r = await getPanelData('SLIPPAY-1', { ...site.panel, teams: teams as never });
    if (!r.ok) throw new Error('panel failed');
    expect(r.data.blockedBy[0]?.talkTo).toEqual({
      team: 'Platform Core',
      source: 'Teamwork Graph',
      people: [
        { name: 'Name of acct-SLIPPLAT-1', role: 'assignee' },
        { name: 'Mia', role: 'member' },
        { name: 'Max', role: 'member' },
      ],
    });
    expect(lookups).toHaveLength(1);
    expect(lookups[0]).toContain('accountId=m1&accountId=m2');
  });
  it('keeps the panel working when the name lookup fails', async () => {
    const site = await slippedSite();
    site.site.jira.use((path) =>
      path.startsWith('/rest/api/3/user/bulk')
        ? { ok: false, error: { kind: 'forbidden', status: 403, message: 'no', attempts: 1 } }
        : undefined,
    );
    const d = await get(site, 'SLIPPAY-1');
    expect(d.blockedBy[0]?.severity).toBe('critical');
    expect(d.blockedBy[0]?.talkTo?.people).toEqual([
      { name: 'Name of acct-SLIPPLAT-1', role: 'assignee' },
    ]);
  });
});
