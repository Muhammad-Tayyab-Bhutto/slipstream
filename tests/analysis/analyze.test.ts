import { describe, expect, it } from 'vitest';
import { analyzeIssue } from '../../src/analysis/analyze';
import { buildDemo, idOf } from '../fixtures/demo';
import { rawIssue } from '../fixtures/fake-jira';
import { issue } from '../fixtures/make';
import { setup, updateIssue } from './setup';

const analyze = (site: ReturnType<typeof setup>, key: string, detectSlip = true) =>
  analyzeIssue(idOf(key), site.deps, { detectSlip });
const moveSlipTarget = (site: ReturnType<typeof setup>, step: 'S1' | 'S3' | 'S4') => {
  const f = buildDemo(step).issues.find((i) => i.key === 'SLIPPLAT-1')!;
  updateIssue(site.jira, f);
};
const edgeOf = async (site: ReturnType<typeof setup>, b: string, d: string) =>
  site.repos.edges.get(idOf(b), idOf(d));

describe('first analysis (baseline)', () => {
  it('stores the four edges around SLIPPLAT-1 as none, with no slip on first sight', async () => {
    const site = setup();
    const r = await analyze(site, 'SLIPPLAT-1');
    expect(r).toMatchObject({
      status: 'ok',
      focusKey: 'SLIPPLAT-1',
      edgesWritten: 4,
      edgesDeleted: 0,
    });
    expect(r.slip).toBeUndefined();
    expect(
      r.changes
        .map((c) => [c.after.blockerKey, c.after.dependentKey, c.kind, c.after.severity])
        .sort(),
    ).toEqual([
      ['SLIPPAY-1', 'SLIPMOB-1', 'new', 'none'],
      ['SLIPPLAT-1', 'SLIPMOB-2', 'new', 'none'],
      ['SLIPPLAT-1', 'SLIPPAY-1', 'new', 'none'],
      ['SLIPPLAT-1', 'SLIPPAY-3', 'new', 'none'],
    ]);
    expect(await edgeOf(site, 'SLIPPLAT-1', 'SLIPPAY-1')).toMatchObject({
      blockerTeam: 'Platform',
      dependentTeam: 'Payments',
      teamSource: 'project',
      crossTeam: true,
      restricted: false,
      linkType: 'Blocks',
      release: '2026-12-28',
    });
    expect(await site.repos.snapshots.get(idOf('SLIPPLAT-1'))).toMatchObject({
      project: 'SLIPPLAT',
      eta: '2026-12-17',
    });
  });

  it('logs keys and counts, never names or summaries', async () => {
    const site = setup();
    await analyze(site, 'SLIPPLAT-1');
    const text = site.logs.join('\n');
    expect(text).toContain('SLIPPLAT-1');
    expect(text).not.toMatch(/acct-|Summary of|Platform|Payments/);
  });
});

describe('addressing', () => {
  it('accepts an issue key as well as an id', async () => {
    const site = setup();
    const r = await analyzeIssue('SLIPPLAT-1', site.deps, { detectSlip: true });
    expect(r).toMatchObject({ status: 'ok', focusId: idOf('SLIPPLAT-1'), edgesWritten: 4 });
  });
});

describe('the demo slip, end to end through the pipeline', () => {
  async function baselineThen(step: 'S3' | 'S4') {
    const site = setup();
    await analyze(site, 'SLIPPLAT-1');
    moveSlipTarget(site, step);
    site.clock.now += 60_000;
    return { site, result: await analyze(site, 'SLIPPLAT-1') };
  }

  it('step 1: records the slip, flags critical/high/watch/watch, and reports the changes', async () => {
    const { site, result } = await baselineThen('S3');
    expect(result.slip).toMatchObject({
      kind: 'later',
      fromEta: '2026-12-17',
      toEta: '2026-12-31',
      fields: ['sprint'],
    });
    const sev = Object.fromEntries(
      result.changes.map((c) => [
        `${c.after.blockerKey}>${c.after.dependentKey}`,
        [c.kind, c.after.severity],
      ]),
    );
    expect(sev).toEqual({
      'SLIPPLAT-1>SLIPPAY-1': ['severity', 'critical'],
      'SLIPPLAT-1>SLIPPAY-3': ['severity', 'high'],
      'SLIPPLAT-1>SLIPMOB-2': ['severity', 'watch'],
      'SLIPPAY-1>SLIPMOB-1': ['severity', 'watch'],
    });
    expect(await edgeOf(site, 'SLIPPAY-1', 'SLIPMOB-1')).toMatchObject({
      projectedVia: 'SLIPPLAT-1',
      blockerEta: '2026-12-31',
    });
    expect(await edgeOf(site, 'SLIPPLAT-1', 'SLIPPAY-1')).toMatchObject({
      lastSlipFrom: '2026-12-17',
      lastSlipTo: '2026-12-31',
      lastSlipAt: Math.floor(site.clock.now / 1000),
    });
    expect(result.chain?.affected.map((n) => n.key).sort()).toEqual([
      'SLIPMOB-1',
      'SLIPMOB-2',
      'SLIPPAY-1',
      'SLIPPAY-3',
    ]);
    expect(result.chain?.affectedTeams).toEqual(['Mobile', 'Payments']);
    const atRisk = await site.repos.edges.queryAtRisk();
    expect(atRisk.items.map((i) => i.value.severity)).toEqual([
      'critical',
      'high',
      'watch',
      'watch',
    ]);
    expect((await site.repos.slips.listSince(0)).items).toHaveLength(1);
    expect(await site.repos.edges.countBySeverity()).toMatchObject({
      critical: 1,
      high: 1,
      watch: 2,
      noEta: 0,
    });
  });

  it('running the same analysis again changes nothing (idempotent)', async () => {
    const { site } = await baselineThen('S3');
    const again = await analyze(site, 'SLIPPLAT-1');
    expect(again.slip).toBeUndefined();
    expect(again.changes).toEqual([]);
    expect((await site.repos.slips.listSince(0)).items).toHaveLength(1);
    const twice = await analyze(site, 'SLIPPLAT-1');
    expect(twice.changes).toEqual([]);
  });

  it('step 2 moves the blocker further: ETA and severity changes are reported', async () => {
    const { site } = await baselineThen('S3');
    moveSlipTarget(site, 'S4');
    site.clock.now += 60_000;
    const r = await analyze(site, 'SLIPPLAT-1');
    expect(r.slip).toMatchObject({ kind: 'later', fromEta: '2026-12-31', toEta: '2027-01-07' });
    const byKey = Object.fromEntries(
      r.changes.map((c) => [`${c.after.dependentKey}`, [c.kind, c.after.severity]]),
    );
    expect(byKey['SLIPPAY-1']).toEqual(['eta', 'critical']);
    expect(byKey['SLIPPAY-3']).toEqual(['eta', 'high']);
    expect(byKey['SLIPMOB-2']).toEqual(['severity', 'high']);
    expect(byKey['SLIPMOB-1']).toEqual(['severity', 'high']);
    expect((await site.repos.slips.listSince(0)).items).toHaveLength(2);
  });

  it('rewind: severities return to none and no slip is recorded', async () => {
    const { site } = await baselineThen('S3');
    moveSlipTarget(site, 'S1');
    site.clock.now += 60_000;
    const r = await analyze(site, 'SLIPPLAT-1');
    expect(r.slip).toBeUndefined();
    expect(r.changes.every((c) => c.after.severity === 'none' && c.kind === 'severity')).toBe(true);
    expect(await site.repos.edges.queryAtRisk()).toMatchObject({ items: [] });
  });
});

describe('snapshots are not advanced for other issues', () => {
  it("a neighbour's own change is still detected after the focus issue was analysed", async () => {
    const site = setup();
    await analyze(site, 'SLIPPLAT-1'); // neighbours get their first snapshots
    const mob2 = buildDemo('S1').issues.find((i) => i.key === 'SLIPMOB-2')!;
    updateIssue(site.jira, { ...mob2, sprints: [{ ...mob2.sprints[0]!, endDate: '2027-01-07' }] });
    await analyze(site, 'SLIPPLAT-1'); // reads the new MOB-2 state but must not advance its snapshot
    expect((await site.repos.snapshots.get(idOf('SLIPMOB-2')))?.eta).toBe('2026-12-31');
    const own = await analyze(site, 'SLIPMOB-2');
    expect(own.slip).toMatchObject({ kind: 'later', fromEta: '2026-12-31', toEta: '2027-01-07' });
  });

  it('a refresh without slip detection does not advance the focus snapshot or record a slip', async () => {
    const site = setup();
    await analyze(site, 'SLIPPLAT-1');
    moveSlipTarget(site, 'S3');
    const refresh = await analyze(site, 'SLIPPLAT-1', false);
    expect(refresh.slip).toBeUndefined();
    expect(refresh.changes.length).toBeGreaterThan(0); // edges are re-evaluated
    expect((await site.repos.snapshots.get(idOf('SLIPPLAT-1')))?.eta).toBe('2026-12-17');
    const real = await analyze(site, 'SLIPPLAT-1');
    expect(real.slip?.kind).toBe('later');
  });

  it('a refresh of an issue never seen before stores its first snapshot', async () => {
    const site = setup();
    await analyze(site, 'SLIPPLAT-1', false);
    expect(await site.repos.snapshots.get(idOf('SLIPPLAT-1'))).toBeDefined();
  });
});

describe('scope, visibility and failures', () => {
  it('stores only edges whose both projects are watched', async () => {
    const site = setup({ settings: { projects: ['SLIPPLAT', 'SLIPMOB'] } });
    const r = await analyze(site, 'SLIPPLAT-1');
    expect(r.edgesWritten).toBe(1);
    expect(await edgeOf(site, 'SLIPPLAT-1', 'SLIPMOB-2')).toBeDefined();
    expect(await edgeOf(site, 'SLIPPLAT-1', 'SLIPPAY-1')).toBeUndefined();
    expect(await edgeOf(site, 'SLIPPAY-1', 'SLIPMOB-1')).toBeUndefined();
    expect(await site.repos.snapshots.get(idOf('SLIPPAY-1'))).toBeUndefined(); // unwatched issues get no snapshot
  });

  it('skips an issue in an unwatched project without writing anything', async () => {
    const site = setup({ settings: { projects: ['SLIPPLAT'] } });
    const before = site.storage.stats.writes + site.storage.stats.batchWrites;
    const r = await analyze(site, 'SLIPPAY-1');
    expect(r).toMatchObject({ status: 'skipped', reason: 'unwatched-project' });
    expect(site.storage.stats.writes + site.storage.stats.batchWrites).toBe(before);
  });

  it('removes stored edges when a project stops being watched', async () => {
    const site = setup();
    await analyze(site, 'SLIPPLAT-1');
    site.deps.settings = { ...site.deps.settings, projects: ['SLIPPLAT', 'SLIPMOB'] };
    const r = await analyze(site, 'SLIPPLAT-1');
    expect(r.edgesDeleted).toBe(2);
    expect(await edgeOf(site, 'SLIPPLAT-1', 'SLIPPAY-1')).toBeUndefined();
  });

  it('records an edge to an issue the app cannot see as restricted and keeps going', async () => {
    const site = setup();
    site.jira.hide(idOf('SLIPPAY-1'));
    const r = await analyze(site, 'SLIPPLAT-1');
    expect(r.status).toBe('ok');
    expect(await edgeOf(site, 'SLIPPLAT-1', 'SLIPPAY-1')).toMatchObject({
      restricted: true,
      severity: 'none',
      dependentProject: 'unknown',
    });
    expect(r.changes.every((c) => !c.after.restricted)).toBe(true);
    expect(await edgeOf(site, 'SLIPPLAT-1', 'SLIPMOB-2')).toMatchObject({ restricted: false });
  });

  it('deleting the focus issue removes its edges and snapshot', async () => {
    const site = setup();
    await analyze(site, 'SLIPPLAT-1');
    site.jira.remove(idOf('SLIPPLAT-1'));
    const r = await analyze(site, 'SLIPPLAT-1');
    expect(r).toMatchObject({ status: 'gone', reason: 'not-found', edgesDeleted: 3 });
    expect(await site.repos.snapshots.get(idOf('SLIPPLAT-1'))).toBeUndefined();
    expect((await site.repos.edges.listByBlocker(idOf('SLIPPLAT-1'))).items).toEqual([]);
  });

  it('a Jira failure leaves storage untouched and reports the error', async () => {
    const site = setup();
    await analyze(site, 'SLIPPLAT-1');
    const stored = JSON.stringify(site.storage.dump('edge'));
    site.jira.failNext({ kind: 'server', status: 500, message: 'x', attempts: 4 }, 99);
    const r = await analyze(site, 'SLIPPLAT-1');
    expect(r).toMatchObject({ status: 'error', reason: 'jira-error', error: { kind: 'server' } });
    expect(JSON.stringify(site.storage.dump('edge'))).toBe(stored);
  });

  it('a failure while reading neighbours also changes nothing', async () => {
    const site = setup();
    await analyze(site, 'SLIPPLAT-1');
    const stored = JSON.stringify(site.storage.dump('edge'));
    moveSlipTarget(site, 'S3');
    // The first call (focus read) succeeds; the neighbour search fails.
    const original = site.jira.request;
    let calls = 0;
    site.jira.post = async (path, body, o) =>
      calls++ === 0
        ? { ok: false, error: { kind: 'rate-limited', status: 429, message: 'x', attempts: 4 } }
        : original(path, { ...o, method: 'POST', body });
    const r = await analyze(site, 'SLIPPLAT-1');
    expect(r.status).toBe('error');
    expect(JSON.stringify(site.storage.dump('edge'))).toBe(stored);
  });

  it('drops an edge whose link was removed in Jira', async () => {
    const site = setup();
    await analyze(site, 'SLIPPLAT-1');
    const { edges, issues } = buildDemo('S1');
    site.jira.setLinks(
      edges.filter(
        (e) => !(e.blockerId === idOf('SLIPPLAT-1') && e.dependentId === idOf('SLIPMOB-2')),
      ),
      new Map(issues.map((f) => [f.id, f.key])),
    );
    const r = await analyze(site, 'SLIPPLAT-1');
    expect(r.edgesDeleted).toBe(1);
    expect(await edgeOf(site, 'SLIPPLAT-1', 'SLIPMOB-2')).toBeUndefined();
  });

  it('reads at most a handful of requests for the whole neighbourhood', async () => {
    const site = setup();
    await analyze(site, 'SLIPPLAT-1');
    expect(site.jira.stats().requests).toBeLessThanOrEqual(6);
  });
});

describe('same-team links and epics', () => {
  it('marks a link inside one team as not cross-team', async () => {
    const site = setup();
    await analyze(site, 'SLIPPLAT-2');
    expect(await edgeOf(site, 'SLIPPLAT-2', 'SLIPPLAT-4')).toMatchObject({ crossTeam: false });
    expect(await edgeOf(site, 'SLIPPLAT-2', 'SLIPPAY-2')).toMatchObject({ crossTeam: true });
  });

  it('uses the parent epic date when a dependent has no date of its own', async () => {
    const site = setup({ settings: { projects: ['AA', 'BB'], projectTeamLabels: {} } });
    site.jira.issues.clear();
    const blocker = issue({ id: '10', key: 'AA-1', project: 'AA', dueDate: '2027-01-20' });
    const dependent = issue({ id: '11', key: 'BB-1', project: 'BB' });
    const epic = issue({ id: '12', key: 'BB-9', project: 'BB', dueDate: '2027-01-10' });
    site.jira.put_(rawIssue(blocker));
    site.jira.put_(rawIssue(dependent, { parent: { id: '12', key: 'BB-9' } }));
    site.jira.put_(rawIssue(epic));
    site.jira.setLinks([{ blockerId: '10', dependentId: '11' }], new Map());
    const r = await analyzeIssue('10', site.deps, { detectSlip: true });
    expect(r.changes[0]?.after).toMatchObject({
      severity: 'high',
      dependentEta: '2027-01-10',
      crossTeam: true,
    });
  });
});
