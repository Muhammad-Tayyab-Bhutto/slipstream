import { describe, expect, it } from 'vitest';
import {
  deleteDemoAlertComments,
  resetDemo,
  rewindSlip,
  simulateSlip,
} from '../../src/demo/actions';
import type { DemoActionDeps } from '../../src/demo/actions';
import { runSeed } from '../../src/demo/seed';
import { CompositeTeamResolver, JiraFallbackResolver } from '../../src/teams';
import type { QueueEvent } from '../../src/triggers/handler';
import { demoSite } from './helpers';

async function loaded() {
  const site = demoSite();
  await runSeed(site.deps);
  const settings = await site.repos.settings.get();
  const pushed: QueueEvent[] = [];
  const queue = { push: async (e: QueueEvent[]) => void pushed.push(...e) };
  const now = () => site.clock.now;
  let n = 0;
  const analysis = {
    jira: site.jira,
    repos: site.repos,
    teams: new CompositeTeamResolver([new JiraFallbackResolver()]),
    settings,
    fieldIds: site.fieldIds,
    now,
  };
  const deps: DemoActionDeps = {
    jira: site.jira,
    settings: site.repos.settings,
    consumer: {
      analysis,
      outbox: { jira: site.jira, repos: site.repos, settings, fieldIds: site.fieldIds, queue, now },
      repos: site.repos,
      queue,
      nonce: () => `n${n++}`,
    },
  };
  return { site, deps, pushed, analysis };
}

const id = (site: ReturnType<typeof demoSite>, key: string) =>
  [...site.jira.issues.values()].find((i) => i.key === key)!.id;
const severities = async (site: ReturnType<typeof demoSite>) => {
  const page = await site.repos.edges.worstFirst(1);
  return Object.fromEntries(page.items.map((i) => [i.value.dependentKey, i.value.severity]));
};
const commentsOn = (site: ReturnType<typeof demoSite>, key: string) =>
  site.jira.comments.filter((c) => c.issueId === id(site, key));

describe('golden scenario on the demo site', () => {
  it('has nothing at risk after the load', async () => {
    const { site } = await loaded();
    expect(await severities(site)).toEqual({});
  });

  it('S3 then S4 alert as designed, and Rewind returns to none', async () => {
    const { site, deps } = await loaded();

    const s3 = await simulateSlip(deps);
    expect(s3).toMatchObject({ ok: true, step: 'S3' });
    expect(await severities(site)).toMatchObject({
      'SLIPPAY-1': 'critical',
      'SLIPPAY-3': 'high',
      'SLIPMOB-2': 'watch',
      'SLIPMOB-1': 'watch',
    });
    // Default alert levels are High and Critical: watch-level dependents get no comment.
    expect(s3.commentsPosted).toBe(2);
    expect(commentsOn(site, 'SLIPPAY-1')).toHaveLength(1);
    expect(commentsOn(site, 'SLIPPAY-3')).toHaveLength(1);
    expect(commentsOn(site, 'SLIPMOB-2')).toHaveLength(0);

    const s4 = await simulateSlip(deps);
    expect(s4).toMatchObject({ ok: true, step: 'S4' });
    const after = await severities(site);
    expect(after['SLIPMOB-2']).toBe('high');
    expect(after['SLIPMOB-1']).toBe('high');
    // The blocker's ETA moved again, so the Payments dependents hear about the new date too.
    expect(s4.commentsPosted).toBe(4);
    expect(commentsOn(site, 'SLIPMOB-2')).toHaveLength(1);
    expect(commentsOn(site, 'SLIPMOB-1')).toHaveLength(1);
    expect(commentsOn(site, 'SLIPPAY-1')).toHaveLength(2);

    expect((await simulateSlip(deps)).ok).toBe(false);

    const back = await rewindSlip(deps);
    expect(back).toMatchObject({ ok: true, step: 'S1' });
    expect(await severities(site)).toEqual({});

    // Same walk again alerts again (rewind cleared the alert rows) and never duplicates within a run.
    const before = commentsOn(site, 'SLIPPAY-1').length;
    await simulateSlip(deps);
    expect(commentsOn(site, 'SLIPPAY-1')).toHaveLength(before + 1);
  });

  it('refuses to run before the demo is loaded', async () => {
    const { deps, site } = await loaded();
    await site.repos.meta.demo.delete();
    expect((await simulateSlip(deps)).ok).toBe(false);
    expect((await rewindSlip(deps)).ok).toBe(false);
  });
});

describe('resetDemo', () => {
  it('deletes the marked projects and everything stored, keeping other settings', async () => {
    const { site, deps } = await loaded();
    await site.repos.settings.save({ projects: ['OTHER', 'SLIPPLAT'] });
    await simulateSlip(deps);
    const targetId = id(site, 'SLIPPLAT-1');
    const r = await resetDemo(deps);
    expect(r.ok).toBe(true);
    expect(site.writes.projects.size).toBe(0);
    expect(await site.repos.meta.demo.get()).toBeUndefined();
    expect((await site.repos.settings.get()).projects).toEqual(['OTHER']);
    expect((await site.repos.edges.worstFirst(0)).items).toEqual([]);
    expect(await site.repos.snapshots.get(targetId).catch(() => undefined)).toBeUndefined();
  });

  it('leaves a project alone when it lost its marker', async () => {
    const { site, deps } = await loaded();
    delete site.writes.projects.get('SLIPMOB')!.properties['slipstream.demo'];
    await resetDemo(deps);
    expect([...site.writes.projects.keys()]).toEqual(['SLIPMOB']);
  });

  it('is a no-op without demo state', async () => {
    const { deps, site } = await loaded();
    await site.repos.meta.demo.delete();
    expect((await resetDemo(deps)).ok).toBe(true);
  });
});

describe('deleteDemoAlertComments', () => {
  it('deletes only Slipstream alert comments written by the app, on the given issues', async () => {
    const deleted: string[] = [];
    const comments: Record<string, unknown[]> = {
      '101': [
        {
          id: 'a',
          author: { accountType: 'app' },
          body: { content: [{ text: 'Slipstream: a blocker of this issue slipped' }] },
        },
        {
          id: 'b',
          author: { accountType: 'atlassian' },
          body: { content: [{ text: 'Slipstream: a human quoting it' }] },
        },
        {
          id: 'c',
          author: { accountType: 'app' },
          body: { content: [{ text: 'Another app comment' }] },
        },
      ],
      '102': [],
    };
    const jira = {
      get: async (path: string) => {
        const id = /issue\/(\d+)\/comment/.exec(path)?.[1] ?? '';
        return { ok: true as const, status: 200, data: { comments: comments[id] ?? [] } };
      },
      delete: async (path: string) => {
        deleted.push(path);
        return { ok: true as const, status: 204, data: undefined };
      },
    } as unknown as Parameters<typeof deleteDemoAlertComments>[0];
    const n = await deleteDemoAlertComments(jira, ['101', '102']);
    expect(n).toBe(1);
    expect(deleted).toEqual(['/rest/api/3/issue/101/comment/a']);
  });
});
