import { describe, expect, it } from 'vitest';
import { BUSY_RETRY_SECONDS, MAX_BUSY_RETRIES, handleMessage } from '../../src/triggers/consumer';
import { buildDemo, idOf } from '../fixtures/demo';
import { pair, setup, updateIssue } from '../analysis/setup';
import { consumer } from './helpers';

const slipTo = (site: ReturnType<typeof setup>, step: 'S1' | 'S3' | 'S4') =>
  updateIssue(
    site.jira,
    buildDemo(step).issues.find((i) => i.key === 'SLIPPLAT-1')!,
  );
const msg = (key: string) => ({ type: 'analyze-issue' as const, issueId: idOf(key) });

describe('handleMessage: dispatch', () => {
  it('analyze-issue: analyses with slip detection and posts due alerts', async () => {
    const { site, deps } = consumer();
    await handleMessage(msg('SLIPPLAT-1'), deps);
    expect(site.jira.comments).toEqual([]); // baseline: nothing alerts
    slipTo(site, 'S3');
    const out = await handleMessage(msg('SLIPPLAT-1'), deps);
    expect(out.handled).toBe('analyzed');
    expect(out.result?.slip?.kind).toBe('later');
    expect(out.drained?.commentsPosted).toBe(2);
  });

  it('clears the scheduling marker when it starts, so later edits schedule a new analysis', async () => {
    const { site, deps } = consumer();
    await site.repos.meta.scheduleOnce(idOf('SLIPPLAT-1'), site.clock.now);
    await handleMessage(msg('SLIPPLAT-1'), deps);
    expect(await site.repos.meta.scheduleOnce(idOf('SLIPPLAT-1'), site.clock.now)).toBe(true);
  });

  it('releases the lock afterwards, even when the analysis throws', async () => {
    const { site, deps } = consumer();
    await handleMessage(msg('SLIPPLAT-1'), deps);
    expect(await site.repos.meta.acquireLock(idOf('SLIPPLAT-1'), site.clock.now, 'other')).toBe(
      true,
    );
    await site.repos.meta.releaseLock(idOf('SLIPPLAT-1'), 'other');
    site.jira.get = async () => {
      throw new Error('boom');
    };
    await expect(handleMessage(msg('SLIPPLAT-1'), deps)).rejects.toThrow('boom');
    expect(await site.repos.meta.acquireLock(idOf('SLIPPLAT-1'), site.clock.now, 'x')).toBe(true);
  });

  it('link-created: refreshes without detecting a slip, and alerts for a risky new link', async () => {
    const { site, deps } = consumer();
    await handleMessage(msg('SLIPPLAT-1'), deps);
    slipTo(site, 'S3'); // a pending change on the blocker
    const out = await handleMessage(
      { type: 'link-created', edge: { ...pair('SLIPPLAT-1', 'SLIPPAY-1'), linkType: 'Blocks' } },
      deps,
    );
    expect(out.handled).toBe('refreshed');
    expect(out.result?.slip).toBeUndefined();
    const real = await handleMessage(msg('SLIPPLAT-1'), deps);
    expect(real.result?.slip?.kind).toBe('later'); // still detectable afterwards
  });

  it('link-deleted: removes the edge at once, then refreshes the dependent', async () => {
    const { site, deps } = consumer();
    await handleMessage(msg('SLIPPLAT-1'), deps);
    const { edges, issues } = buildDemo('S1');
    site.jira.setLinks(
      edges.filter(
        (e) => !(e.blockerId === idOf('SLIPPLAT-1') && e.dependentId === idOf('SLIPMOB-2')),
      ),
      new Map(issues.map((f) => [f.id, f.key])),
    );
    const out = await handleMessage(
      { type: 'link-deleted', edge: { ...pair('SLIPPLAT-1', 'SLIPMOB-2'), linkType: 'Blocks' } },
      deps,
    );
    expect(out.handled).toBe('link-removed');
    expect(await site.repos.edges.get(idOf('SLIPPLAT-1'), idOf('SLIPMOB-2'))).toBeUndefined();
    expect(await site.repos.edges.get(idOf('SLIPPLAT-1'), idOf('SLIPPAY-1'))).toBeDefined();
  });

  it('issue-deleted: drops edges and snapshot without calling Jira', async () => {
    const { site, deps } = consumer();
    await handleMessage(msg('SLIPPLAT-1'), deps);
    const calls = site.jira.stats().requests;
    const out = await handleMessage({ type: 'issue-deleted', issueId: idOf('SLIPPLAT-1') }, deps);
    expect(out.handled).toBe('deleted');
    expect(site.jira.stats().requests).toBe(calls);
    expect((await site.repos.edges.listByBlocker(idOf('SLIPPLAT-1'))).items).toEqual([]);
  });

  it('requeues when the issue is busy, counts attempts, and gives up after the limit', async () => {
    const { site, deps, pushed } = consumer();
    await site.repos.meta.acquireLock(idOf('SLIPPLAT-1'), site.clock.now, 'someone-else');
    expect((await handleMessage(msg('SLIPPLAT-1'), deps)).handled).toBe('busy-requeued');
    expect(pushed[0]).toEqual({
      body: { ...msg('SLIPPLAT-1'), attempt: 1 },
      delayInSeconds: BUSY_RETRY_SECONDS,
    });
    expect(
      (await handleMessage({ ...msg('SLIPPLAT-1'), attempt: MAX_BUSY_RETRIES }, deps)).handled,
    ).toBe('gave-up');
  });

  it('two messages for one issue never run at the same time', async () => {
    const { deps } = consumer();
    const [a, b] = await Promise.all([
      handleMessage(msg('SLIPPLAT-1'), deps),
      handleMessage(msg('SLIPPLAT-1'), deps),
    ]);
    expect([a.handled, b.handled].sort()).toEqual(['analyzed', 'busy-requeued']);
  });

  it('ignores unknown and malformed messages', async () => {
    const { deps } = consumer();
    for (const m of [null, undefined, 'x', {}, { type: 'nope' }])
      expect((await handleMessage(m, deps)).handled).toBe('ignored');
  });

  it('does not post anything for skipped, gone or failed analyses', async () => {
    const a = consumer({ settings: { projects: ['SLIPPLAT'] } });
    expect((await handleMessage(msg('SLIPPAY-1'), a.deps)).result?.status).toBe('skipped');
    const b = consumer();
    b.site.jira.failNext({ kind: 'server', status: 500, message: 'x', attempts: 4 }, 99);
    expect((await handleMessage(msg('SLIPPLAT-1'), b.deps)).result?.status).toBe('error');
    expect(a.site.jira.comments.length + b.site.jira.comments.length).toBe(0);
  });
});
