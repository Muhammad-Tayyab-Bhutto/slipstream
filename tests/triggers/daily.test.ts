import { describe, expect, it } from 'vitest';
import { PAGING_BUDGET_MS, RECOMPUTE_BATCH, runDaily } from '../../src/triggers/daily';
import type { DailyDeps } from '../../src/triggers/daily';
import { handleMessage } from '../../src/triggers/consumer';
import type { QueueEvent } from '../../src/triggers/handler';
import { buildDemo, idOf } from '../fixtures/demo';
import { rawIssue } from '../fixtures/fake-jira';
import { issue } from '../fixtures/make';
import { setup, updateIssue } from '../analysis/setup';
import { consumer } from './helpers';

function daily(options: Parameters<typeof setup>[0] = {}) {
  const site = setup(options);
  const pushed: QueueEvent[] = [];
  const deps: DailyDeps = {
    jira: site.jira,
    repos: site.repos,
    settings: site.deps.settings,
    queue: { push: async (e) => void pushed.push(...e) },
    now: () => site.clock.now,
    logger: site.deps.logger,
  };
  return { site, deps, pushed };
}
const ofType = (pushed: QueueEvent[], type: string) =>
  pushed.filter((e) => (e.body as { type: string }).type === type);
const batchIds = (pushed: QueueEvent[]) =>
  ofType(pushed, 'recompute-batch').flatMap((e) => (e.body as { ids: string[] }).ids);

describe('runDaily: scope', () => {
  it('queues the issues of the watched projects only', async () => {
    const { deps, pushed, site } = daily({ settings: { projects: ['SLIPPLAT', 'SLIPMOB'] } });
    const summary = await runDaily(deps);
    expect(site.jira.searches.every((q) => q.includes('project in (SLIPPLAT, SLIPMOB)'))).toBe(
      true,
    );
    expect(site.jira.searches.join(' ')).not.toContain('SLIPPAY');
    const keys = batchIds(pushed).map((id) => site.jira.issues.get(id)!.key);
    expect(keys.length).toBe(summary.issues);
    expect(keys.every((k) => k.startsWith('SLIPPLAT') || k.startsWith('SLIPMOB'))).toBe(true);
    expect(keys).not.toContain('SLIPPAY-1');
  });

  it('searches nothing when no project is watched, but still does the housekeeping', async () => {
    const { deps, pushed, site } = daily({ settings: { projects: [] } });
    const summary = await runDaily(deps);
    expect(site.jira.searches).toEqual([]);
    expect(summary).toMatchObject({ queries: 0, issues: 0, batches: 0 });
    expect(ofType(pushed, 'drain-outbox')).toHaveLength(1);
  });

  it('pages through large projects and batches ten at a time, spread out in time', async () => {
    const { deps, pushed, site } = daily({ settings: { projects: ['BIGPROJ', 'SLIPPLAT'] } });
    site.jira.issues.clear();
    for (let i = 1; i <= 120; i++) {
      const f = issue({
        id: `${1000 + i}`,
        key: `BIGPROJ-${i}`,
        project: 'BIGPROJ',
        dueDate: '2027-02-01',
      });
      site.jira.put_(
        rawIssue(f, {
          links: [{ id: `l${i}`, type: { name: 'Blocks' }, outwardIssue: { id: '1', key: 'X-1' } }],
        }),
      );
    }
    const summary = await runDaily(deps);
    expect(summary).toMatchObject({ issues: 120, batches: 12, continued: false });
    expect(site.jira.searches).toHaveLength(3); // 50 + 50 + 20
    expect(
      ofType(pushed, 'recompute-batch').every(
        (e) => (e.body as { ids: string[] }).ids.length <= RECOMPUTE_BATCH,
      ),
    ).toBe(true);
    const delays = ofType(pushed, 'recompute-batch').map((e) => e.delayInSeconds ?? 0);
    expect(delays).toEqual([...delays].sort((a, b) => a - b));
    expect(new Set(batchIds(pushed)).size).toBe(120);
  });

  it('checkpoints and resumes when time runs short, without repeating pages', async () => {
    const { deps, pushed, site } = daily({ settings: { projects: ['BIGPROJ'] } });
    site.jira.issues.clear();
    for (let i = 1; i <= 120; i++) {
      site.jira.put_(
        rawIssue(issue({ id: `${2000 + i}`, key: `BIGPROJ-${i}`, project: 'BIGPROJ' }), {
          links: [{ id: `l${i}`, type: { name: 'Blocks' }, outwardIssue: { id: '1', key: 'X-1' } }],
        }),
      );
    }
    let elapsed = 0;
    deps.now = () => site.clock.now + elapsed;
    const post = site.jira.post;
    site.jira.post = (async (path: string, body: unknown, o?: never) => {
      const r = await post(path, body, o);
      elapsed = PAGING_BUDGET_MS + 1; // time runs out right after the first page
      return r;
    }) as typeof site.jira.post;
    const first = await runDaily(deps);
    expect(first.continued).toBe(true);
    const cont = ofType(pushed, 'recompute-continue')[0]!.body as {
      queryIndex: number;
      token?: string;
    };
    expect(cont).toMatchObject({ queryIndex: 0, token: '50' });
    expect(ofType(pushed, 'drain-outbox')).toHaveLength(0); // housekeeping waits for the last part

    elapsed = 0;
    site.jira.post = post;
    const second = await runDaily(deps, cont);
    expect(second).toMatchObject({ continued: false, resumed: true, issues: 70 });
    expect(new Set(batchIds(pushed)).size).toBe(120);
  });

  it('stops quietly when the search fails and reports why', async () => {
    const { deps, site } = daily();
    site.jira.failNext({ kind: 'forbidden', status: 403, message: 'x', attempts: 1 }, 99);
    expect(await runDaily(deps)).toMatchObject({ error: 'forbidden', issues: 0 });
  });
});

describe('runDaily: housekeeping and the last safety net', () => {
  it('restarts a cooldown re-evaluation whose event was lost, but not one that is still pending', async () => {
    const { deps, pushed, site } = daily();
    const base = {
      dependentId: 'D1',
      dependentKey: 'K-1',
      blockerId: 'B1',
      blockerKey: 'K-B',
      severity: 'high' as const,
    };
    await site.repos.alerts.markSuppressed('k1', base, 'suppressed:cooldown', site.clock.now, {
      summary: 's',
    });
    await site.repos.alerts.markSuppressed(
      'k2',
      { ...base, dependentId: 'D2' },
      'suppressed:cooldown',
      site.clock.now,
      { summary: 's' },
    );
    await site.repos.meta.setReevalMarker('D2', site.clock.now + 60_000, site.clock.now); // D2 still has its event
    const summary = await runDaily(deps);
    expect(summary.reevaluations).toBe(1);
    expect(
      ofType(pushed, 'reevaluate-dependent').map(
        (e) => (e.body as { dependentId: string }).dependentId,
      ),
    ).toEqual(['D1']);
  });

  it('prunes slips and alerts older than 30 days and keeps recent ones', async () => {
    const { deps, site } = daily();
    const base = {
      dependentId: 'D1',
      dependentKey: 'K-1',
      blockerId: 'B1',
      blockerKey: 'K-B',
      severity: 'high' as const,
    };
    await site.repos.alerts.markSuppressed(
      'old',
      base,
      'suppressed:severity',
      site.clock.now - 40 * 86_400_000,
    );
    await site.repos.alerts.markSuppressed(
      'new',
      base,
      'suppressed:severity',
      site.clock.now - 1 * 86_400_000,
    );
    const summary = await runDaily(deps);
    expect(summary.pruned).toBe(1);
    expect(await site.repos.alerts.get('old')).toBeUndefined();
    expect(await site.repos.alerts.get('new')).toBeDefined();
  });
});

describe('recompute-batch', () => {
  it('catches a slip whose event was lost and alerts for it', async () => {
    const c = consumer();
    await handleMessage({ type: 'analyze-issue', issueId: idOf('SLIPPLAT-1') }, c.deps); // baseline stored
    updateIssue(
      c.site.jira,
      buildDemo('S3').issues.find((i) => i.key === 'SLIPPLAT-1')!,
    ); // no event arrives
    c.site.clock.now += 60_000;
    const out = await handleMessage({ type: 'recompute-batch', ids: [idOf('SLIPPLAT-1')] }, c.deps);
    expect(out.handled).toBe('batch');
    expect(c.site.jira.comments).toHaveLength(2);
    expect((await c.site.repos.slips.listSince(0)).items).toHaveLength(1);
  });

  it('hands the rest to a new message when it runs out of budget', async () => {
    const c = consumer();
    c.site.jira.failNext({ kind: 'budget', message: 'x', attempts: 1 }, 1);
    await handleMessage(
      { type: 'recompute-batch', ids: [idOf('SLIPPLAT-1'), idOf('SLIPPLAT-2')] },
      c.deps,
    );
    const again = c.pushed.find((e) => (e.body as { type: string }).type === 'recompute-batch');
    expect((again!.body as { ids: string[] }).ids).toEqual([
      idOf('SLIPPLAT-1'),
      idOf('SLIPPLAT-2'),
    ]);
  });

  it('skips an issue that another analysis is working on', async () => {
    const c = consumer();
    await c.site.repos.meta.acquireLock(idOf('SLIPPLAT-1'), c.site.clock.now, 'other');
    await handleMessage(
      { type: 'recompute-batch', ids: [idOf('SLIPPLAT-1'), idOf('SLIPPLAT-2')] },
      c.deps,
    );
    expect(await c.site.repos.edges.get(idOf('SLIPPLAT-2'), idOf('SLIPPAY-2'))).toBeDefined();
    expect((await c.site.repos.edges.listByBlocker(idOf('SLIPPLAT-1'))).items).toEqual([]);
  });
});

describe('stale dependencies', () => {
  it('flags edges whose blocker has not been updated for staleDays and counts them', async () => {
    const c = consumer({ settings: { staleDays: 10 } });
    await handleMessage({ type: 'analyze-issue', issueId: idOf('SLIPPLAT-1') }, c.deps);
    expect((await c.site.repos.edges.countStale()).count).toBe(4); // the fixture issues were last updated weeks before T0
    const quiet = consumer({ settings: { staleDays: 365 } });
    await handleMessage({ type: 'analyze-issue', issueId: idOf('SLIPPLAT-1') }, quiet.deps);
    expect((await quiet.site.repos.edges.countStale()).count).toBe(0);
  });
});
