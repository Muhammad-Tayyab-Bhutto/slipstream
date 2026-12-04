import { describe, expect, it } from 'vitest';
import {
  getDependencyRisk,
  getImpactChain,
  listAtRiskDependencies,
  parseIssueKey,
} from '../../src/rovo/actions';
import { slippedSite } from '../services/helpers';

describe('parseIssueKey', () => {
  it('accepts keys in any case with spaces', () => {
    expect(parseIssueKey(' slipplat-1 ')).toBe('SLIPPLAT-1');
    expect(parseIssueKey('PLAT-33510')).toBe('PLAT-33510');
  });
  it.each([
    undefined,
    null,
    5,
    '',
    'SLIPPLAT',
    'SLIPPLAT-0',
    '1-1',
    'A-1',
    'X-1; DROP',
    'a b-1',
    {},
  ])('rejects %j', (v) => expect(parseIssueKey(v)).toBeUndefined());
});

describe('get-dependency-risk', () => {
  it('returns what blocks the issue and the explanation', async () => {
    const site = await slippedSite();
    const r = await getDependencyRisk({ issueKey: 'slippay-1' }, site.panel);
    expect(r).toMatchObject({
      ok: true,
      issue: { key: 'SLIPPAY-1' },
      blockedBy: [{ key: 'SLIPPLAT-1', severity: 'critical', team: 'Platform' }],
      blocking: [{ key: 'SLIPMOB-1', severity: 'watch', projectedVia: 'SLIPPLAT-1' }],
    });
    if (r.ok) expect(r.explanation.length).toBeGreaterThan(10);
    if (r.ok && 'blockedBy' in r)
      expect(r.blockedBy[0]?.whoToTalkTo).toEqual({
        team: 'Platform',
        source: 'Jira fallback',
        people: ['Name of acct-SLIPPLAT-1 (assignee)'],
      });
  });
  it('falls back to the issue in view when the input is bad', async () => {
    const site = await slippedSite();
    const r = await getDependencyRisk(
      { issueKey: 'nonsense', context: { jira: { issueKey: 'SLIPPAY-1' } } },
      site.panel,
    );
    expect(r).toMatchObject({ ok: true, issue: { key: 'SLIPPAY-1' } });
  });
  it('asks for a key instead of calling Jira when there is none', async () => {
    const site = await slippedSite();
    const r = await getDependencyRisk({ issueKey: '../etc' }, site.panel);
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.message).toMatch(/issue key/);
  });
  it('says so when the issue does not exist', async () => {
    const site = await slippedSite();
    expect(await getDependencyRisk({ issueKey: 'SLIPPAY-99' }, site.panel)).toMatchObject({
      ok: false,
    });
  });
});

describe('get-impact-chain', () => {
  it('lists downstream issues by level with the affected teams', async () => {
    const site = await slippedSite();
    const r = await getImpactChain({ issueKey: 'SLIPPLAT-1' }, site.panel);
    expect(r.ok).toBe(true);
    if (!r.ok || !('chain' in r)) throw new Error('no chain');
    expect(r.chain.map((n) => n.key)).toEqual(
      expect.arrayContaining(['SLIPPAY-1', 'SLIPPAY-3', 'SLIPMOB-2', 'SLIPMOB-1']),
    );
    expect(r.chain.find((n) => n.key === 'SLIPMOB-1')).toMatchObject({
      level: 2,
      severity: 'watch',
      projectedVia: 'SLIPPLAT-1',
    });
    expect(r.affectedTeams).toEqual(expect.arrayContaining(['Payments', 'Mobile']));
  });
  it('rejects a bad key', async () => {
    expect(await getImpactChain({}, (await slippedSite()).panel)).toMatchObject({ ok: false });
  });
});

describe('list-at-risk-dependencies', () => {
  it('lists worst first with counts and keeps Watch items', async () => {
    const site = await slippedSite();
    const r = await listAtRiskDependencies({}, site.dashboard);
    if (!r.ok || !('dependencies' in r)) throw new Error('failed');
    expect(r.dependencies[0]).toMatchObject({ severity: 'critical', blocked: 'SLIPPAY-1' });
    expect(r.dependencies.map((d) => d.severity)).toContain('watch');
    expect(r.counts.critical).toBe(1);
  });
  it('filters by minimum severity, project and limit', async () => {
    const site = await slippedSite();
    const high = await listAtRiskDependencies({ minSeverity: 'HIGH' }, site.dashboard);
    if (!high.ok || !('dependencies' in high)) throw new Error('failed');
    expect(high.dependencies.every((d) => ['critical', 'high'].includes(d.severity))).toBe(true);
    const one = await listAtRiskDependencies({ limit: '1', project: 'slipmob' }, site.dashboard);
    if (!one.ok || !('dependencies' in one)) throw new Error('failed');
    expect(one.dependencies).toHaveLength(1);
    expect(JSON.stringify(one.dependencies[0])).toContain('SLIPMOB');
  });
  it('filters by release, given as a version name or a date', async () => {
    const site = await slippedSite();
    const all = await listAtRiskDependencies({}, site.dashboard);
    if (!all.ok || !('dependencies' in all)) throw new Error('failed');
    const date = all.dependencies.find((d) => d.release)?.release;
    expect(date).toBeDefined();
    const byDate = await listAtRiskDependencies({ release: date }, site.dashboard);
    if (!byDate.ok || !('dependencies' in byDate)) throw new Error('failed');
    expect(byDate.dependencies.length).toBeGreaterThan(0);
    expect(byDate.dependencies.every((d) => d.release === date)).toBe(true);

    const versions = [
      { name: '4.2', releaseDate: date },
      { name: '4.3', releaseDate: '2099-01-01' },
    ];
    const jira = {
      ...site.dashboard.jira,
      get: (async (path: string) =>
        path.endsWith('/versions')
          ? { ok: true as const, status: 200, data: versions }
          : site.dashboard.jira.get(path)) as typeof site.dashboard.jira.get,
    };
    const deps = {
      ...site.dashboard,
      jira,
      settings: { ...site.dashboard.settings, projects: ['SLIPPAY'] },
    };
    const byName = await listAtRiskDependencies({ release: 'Release 4.2' }, deps);
    if (!byName.ok || !('dependencies' in byName)) throw new Error('failed');
    expect(byName.scope).toContain('release 4.2');
    expect(byName.dependencies.map((d) => d.blocked)).toEqual(
      byDate.dependencies.map((d) => d.blocked),
    );
    expect(await listAtRiskDependencies({ release: '9.9' }, deps)).toMatchObject({ ok: false });
  });
  it.each([
    { project: 'not a key!' },
    { minSeverity: 'urgent' },
    { limit: 0 },
    { limit: 'x' },
    { release: 42 },
  ])('rejects %j without reading anything', async (input) => {
    const site = await slippedSite();
    expect(await listAtRiskDependencies(input, site.dashboard)).toMatchObject({ ok: false });
  });
});
