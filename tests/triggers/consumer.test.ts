import { describe, expect, it } from 'vitest';
import { BUSY_RETRY_SECONDS, MAX_BUSY_RETRIES, handleMessage } from '../../src/triggers/consumer';
import type { ConsumerDeps } from '../../src/triggers/consumer';
import type { QueueEvent } from '../../src/triggers/handler';
import { buildDemo, idOf } from '../fixtures/demo';
import { pair, setup, updateIssue } from '../analysis/setup';
import type { AnalysisResult } from '../../src/analysis/analyze';

function consumer(options: Parameters<typeof setup>[0] = {}) {
  const site = setup(options);
  const pushed: QueueEvent[] = [];
  const after: AnalysisResult[] = [];
  let n = 0;
  const deps: ConsumerDeps = {
    analysis: site.deps,
    repos: site.repos,
    queue: { push: async (e) => void pushed.push(...e) },
    afterAnalysis: async (r) => void after.push(r),
    nonce: () => `n${n++}`,
  };
  return { site, deps, pushed, after };
}
const slipTo = (site: ReturnType<typeof setup>, step: 'S1' | 'S3' | 'S4') =>
  updateIssue(
    site.jira,
    buildDemo(step).issues.find((i) => i.key === 'SLIPPLAT-1')!,
  );

describe('handleMessage', () => {
  it('analyze-issue: runs the analysis with slip detection and hands the result to the alert stage', async () => {
    const { site, deps, after } = consumer();
    await handleMessage({ type: 'analyze-issue', issueId: idOf('SLIPPLAT-1') }, deps);
    slipTo(site, 'S3');
    const out = await handleMessage({ type: 'analyze-issue', issueId: idOf('SLIPPLAT-1') }, deps);
    expect(out.handled).toBe('analyzed');
    expect(out.result?.slip?.kind).toBe('later');
    expect(after).toHaveLength(2);
    expect(after[1]?.changes.length).toBe(4);
  });

  it('clears the scheduling marker when it starts, so later edits schedule a new analysis', async () => {
    const { site, deps } = consumer();
    await site.repos.meta.scheduleOnce(idOf('SLIPPLAT-1'), site.clock.now);
    await handleMessage({ type: 'analyze-issue', issueId: idOf('SLIPPLAT-1') }, deps);
    expect(await site.repos.meta.scheduleOnce(idOf('SLIPPLAT-1'), site.clock.now)).toBe(true);
  });

  it('releases the lock afterwards', async () => {
    const { site, deps } = consumer();
    await handleMessage({ type: 'analyze-issue', issueId: idOf('SLIPPLAT-1') }, deps);
    expect(await site.repos.meta.acquireLock(idOf('SLIPPLAT-1'), site.clock.now, 'other')).toBe(
      true,
    );
  });

  it('link-created: refreshes around the blocker without detecting a slip', async () => {
    const { site, deps } = consumer();
    await handleMessage({ type: 'analyze-issue', issueId: idOf('SLIPPLAT-1') }, deps);
    slipTo(site, 'S3'); // a pending change on the blocker
    const out = await handleMessage(
      { type: 'link-created', edge: { ...pair('SLIPPLAT-1', 'SLIPPAY-1'), linkType: 'Blocks' } },
      deps,
    );
    expect(out.handled).toBe('refreshed');
    expect(out.result?.slip).toBeUndefined();
    const real = await handleMessage({ type: 'analyze-issue', issueId: idOf('SLIPPLAT-1') }, deps);
    expect(real.result?.slip?.kind).toBe('later'); // still detectable afterwards
  });

  it('link-deleted: removes the edge at once, then refreshes the dependent', async () => {
    const { site, deps } = consumer();
    await handleMessage({ type: 'analyze-issue', issueId: idOf('SLIPPLAT-1') }, deps);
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
    await handleMessage({ type: 'analyze-issue', issueId: idOf('SLIPPLAT-1') }, deps);
    const calls = site.jira.stats().requests;
    const out = await handleMessage({ type: 'issue-deleted', issueId: idOf('SLIPPLAT-1') }, deps);
    expect(out.handled).toBe('deleted');
    expect(site.jira.stats().requests).toBe(calls);
    expect((await site.repos.edges.listByBlocker(idOf('SLIPPLAT-1'))).items).toEqual([]);
    expect(await site.repos.snapshots.get(idOf('SLIPPLAT-1'))).toBeUndefined();
  });

  it('requeues when the issue is busy, counts attempts, and gives up after the limit', async () => {
    const { site, deps, pushed } = consumer();
    await site.repos.meta.acquireLock(idOf('SLIPPLAT-1'), site.clock.now, 'someone-else');
    const first = await handleMessage({ type: 'analyze-issue', issueId: idOf('SLIPPLAT-1') }, deps);
    expect(first.handled).toBe('busy-requeued');
    expect(pushed[0]).toEqual({
      body: { type: 'analyze-issue', issueId: idOf('SLIPPLAT-1'), attempt: 1 },
      delayInSeconds: BUSY_RETRY_SECONDS,
    });
    const last = await handleMessage(
      { type: 'analyze-issue', issueId: idOf('SLIPPLAT-1'), attempt: MAX_BUSY_RETRIES },
      deps,
    );
    expect(last.handled).toBe('gave-up');
    expect(pushed).toHaveLength(1);
  });

  it('a failing alert stage does not fail the message or leave the lock behind', async () => {
    const { site, deps } = consumer();
    deps.afterAnalysis = async () => {
      throw new Error('comment API down');
    };
    const out = await handleMessage({ type: 'analyze-issue', issueId: idOf('SLIPPLAT-1') }, deps);
    expect(out.handled).toBe('analyzed');
    expect(await site.repos.meta.acquireLock(idOf('SLIPPLAT-1'), site.clock.now, 'x')).toBe(true);
    expect(site.logs.some((l) => l.startsWith('alert stage failed'))).toBe(true);
  });

  it('does not call the alert stage for skipped, gone or failed analyses', async () => {
    const a = consumer({ settings: { projects: ['SLIPPLAT'] } });
    expect(
      (await handleMessage({ type: 'analyze-issue', issueId: idOf('SLIPPAY-1') }, a.deps)).result
        ?.status,
    ).toBe('skipped');
    const b = consumer();
    b.site.jira.failNext({ kind: 'server', status: 500, message: 'x', attempts: 4 }, 99);
    expect(
      (await handleMessage({ type: 'analyze-issue', issueId: idOf('SLIPPLAT-1') }, b.deps)).result
        ?.status,
    ).toBe('error');
    expect(a.after.length + b.after.length).toBe(0);
  });

  it('releases the lock even when the analysis throws', async () => {
    const { site, deps } = consumer();
    site.jira.get = async () => {
      throw new Error('boom');
    };
    await expect(
      handleMessage({ type: 'analyze-issue', issueId: idOf('SLIPPLAT-1') }, deps),
    ).rejects.toThrow('boom');
    expect(await site.repos.meta.acquireLock(idOf('SLIPPLAT-1'), site.clock.now, 'x')).toBe(true);
  });

  it('ignores unknown and malformed messages', async () => {
    const { deps } = consumer();
    for (const m of [null, undefined, 'x', {}, { type: 'nope' }])
      expect((await handleMessage(m, deps)).handled).toBe('ignored');
  });

  it('two queued messages for one issue never run at the same time', async () => {
    const { site, deps } = consumer();
    const [a, b] = await Promise.all([
      handleMessage({ type: 'analyze-issue', issueId: idOf('SLIPPLAT-1') }, deps),
      handleMessage({ type: 'analyze-issue', issueId: idOf('SLIPPLAT-1') }, deps),
    ]);
    expect([a.handled, b.handled].sort()).toEqual(['analyzed', 'busy-requeued']);
    expect(site.jira.log.length).toBeGreaterThan(0);
  });
});
