import { describe, expect, it } from 'vitest';
import { CompositeTeamResolver, JiraFallbackResolver } from '../../src/teams';
import type {
  ResolveContext,
  TeamCache,
  TeamIssue,
  TeamResolver,
  TeamResult,
} from '../../src/teams';

const ctx = (over: Partial<ResolveContext> = {}): ResolveContext => ({
  userContext: true,
  nowMs: 1_800_000_000_000,
  projectTeamLabels: {},
  ...over,
});
const issue = (over: Partial<TeamIssue> = {}): TeamIssue => ({
  id: '1',
  key: 'PAY-1',
  project: 'PAY',
  ...over,
});

/** A fake Teamwork Graph resolver with scripted behaviour. */
function fakeTwg(
  behaviour: 'ok' | 'empty' | 'throws' | 'unavailable',
  calls: { n: number } = { n: 0 },
): TeamResolver {
  return {
    source: 'twg',
    isAvailable: async (c) => behaviour !== 'unavailable' && c.userContext,
    resolve: async () => {
      calls.n++;
      if (behaviour === 'throws') throw new Error('graph down');
      if (behaviour === 'empty') return undefined;
      return {
        team: { id: 'twg-1', name: 'Payments (TWG)' },
        source: 'twg',
        members: ['m1', 'm2'],
        owner: { accountId: 'lead-1', role: 'lead' },
        degraded: false,
      } satisfies TeamResult;
    },
  };
}

class MapCache implements TeamCache {
  store = new Map<string, TeamResult>();
  failing = false;
  async get(i: TeamIssue) {
    if (this.failing) throw new Error('cache down');
    return this.store.get(i.id);
  }
  async put(i: TeamIssue, r: TeamResult) {
    if (this.failing) throw new Error('cache down');
    this.store.set(i.id, r);
  }
}

describe('JiraFallbackResolver', () => {
  const r = new JiraFallbackResolver();

  it('prefers the Jira Team field, then the project label', async () => {
    const withField = await r.resolve(
      issue({ jiraTeam: { id: 't1', name: 'Core' } }),
      ctx({ projectTeamLabels: { PAY: 'Payments' } }),
    );
    expect(withField).toMatchObject({
      team: { id: 't1', name: 'Core' },
      source: 'jira-field',
      degraded: true,
    });
    const label = await r.resolve(issue(), ctx({ projectTeamLabels: { PAY: ' Payments ' } }));
    expect(label).toMatchObject({ team: { name: 'Payments' }, source: 'project' });
  });

  it('leaves the team empty when nothing is known, so the engine compares projects', async () => {
    const none = await r.resolve(issue(), ctx());
    expect(none.team).toBeUndefined();
    expect(none).toMatchObject({ source: 'project', degraded: true });
  });

  it('owner is the assignee, else the project lead, else nobody', async () => {
    expect(
      (await r.resolve(issue({ assigneeAccountId: 'a1' }), ctx({ projectLeads: { PAY: 'l1' } })))
        .owner,
    ).toEqual({ accountId: 'a1', role: 'assignee' });
    expect((await r.resolve(issue(), ctx({ projectLeads: { PAY: 'l1' } }))).owner).toEqual({
      accountId: 'l1',
      role: 'project-lead',
    });
    expect((await r.resolve(issue(), ctx())).owner).toBeUndefined();
  });

  it('is always available', async () => {
    expect(await r.isAvailable()).toBe(true);
  });
});

describe('CompositeTeamResolver fallback', () => {
  const fallback = new JiraFallbackResolver();

  it('uses Teamwork Graph when it answers', async () => {
    const out = await new CompositeTeamResolver([fakeTwg('ok'), fallback]).resolve(issue(), ctx());
    expect(out).toMatchObject({
      source: 'twg',
      degraded: false,
      team: { name: 'Payments (TWG)' },
      members: ['m1', 'm2'],
    });
    expect(out.reason).toBeUndefined();
  });

  it('falls back to the Jira Team field when Teamwork Graph returns nothing (missing scopes look empty)', async () => {
    const out = await new CompositeTeamResolver([fakeTwg('empty'), fallback]).resolve(
      issue({ jiraTeam: { name: 'Core' } }),
      ctx(),
    );
    expect(out).toMatchObject({
      source: 'jira-field',
      degraded: true,
      reason: 'no-scope-or-empty',
      team: { name: 'Core' },
    });
  });

  it('falls back when Teamwork Graph throws, without throwing itself', async () => {
    const out = await new CompositeTeamResolver([fakeTwg('throws'), fallback]).resolve(
      issue(),
      ctx({ projectTeamLabels: { PAY: 'Payments' } }),
    );
    expect(out).toMatchObject({
      source: 'project',
      degraded: true,
      reason: 'error',
      team: { name: 'Payments' },
    });
  });

  it('does not call Teamwork Graph without a user context (triggers, schedules)', async () => {
    const calls = { n: 0 };
    const out = await new CompositeTeamResolver([fakeTwg('ok', calls), fallback]).resolve(
      issue(),
      ctx({ userContext: false }),
    );
    expect(calls.n).toBe(0);
    expect(out).toMatchObject({ source: 'project', degraded: true, reason: 'no-user-context' });
  });

  it('keeps the owner from the fallback when the graph has nothing', async () => {
    const out = await new CompositeTeamResolver([fakeTwg('empty'), fallback]).resolve(
      issue({ assigneeAccountId: 'a1' }),
      ctx(),
    );
    expect(out.owner).toEqual({ accountId: 'a1', role: 'assignee' });
    expect(out.team).toBeUndefined();
  });

  it('answers even when every resolver fails or none exist', async () => {
    const broken: TeamResolver = {
      source: 'jira-field',
      isAvailable: async () => true,
      resolve: async () => {
        throw new Error('x');
      },
    };
    expect(await new CompositeTeamResolver([broken]).resolve(issue(), ctx())).toMatchObject({
      source: 'project',
      degraded: true,
      reason: 'not-found',
    });
    expect(await new CompositeTeamResolver([]).resolve(issue(), ctx())).toMatchObject({
      degraded: true,
    });
  });
});

describe('CompositeTeamResolver cache', () => {
  const fallback = new JiraFallbackResolver();

  it('caches Teamwork Graph answers and serves them when there is no user', async () => {
    const cache = new MapCache();
    const live = new CompositeTeamResolver([fakeTwg('ok'), fallback], cache);
    await live.resolve(issue(), ctx());
    expect(cache.store.size).toBe(1);

    const calls = { n: 0 };
    const background = new CompositeTeamResolver([fakeTwg('ok', calls), fallback], cache);
    const out = await background.resolve(issue(), ctx({ userContext: false }));
    expect(calls.n).toBe(0);
    expect(out).toMatchObject({
      source: 'twg',
      team: { name: 'Payments (TWG)' },
      degraded: false,
      fromCache: true,
    });
  });

  it('does not cache fallback answers', async () => {
    const cache = new MapCache();
    await new CompositeTeamResolver([fakeTwg('empty'), fallback], cache).resolve(
      issue({ jiraTeam: { name: 'Core' } }),
      ctx(),
    );
    expect(cache.store.size).toBe(0);
  });

  it('a failing cache never breaks resolution', async () => {
    const cache = new MapCache();
    cache.failing = true;
    const out = await new CompositeTeamResolver([fakeTwg('ok'), fallback], cache).resolve(
      issue(),
      ctx(),
    );
    expect(out.source).toBe('twg');
    const bg = await new CompositeTeamResolver([fakeTwg('ok'), fallback], cache).resolve(
      issue(),
      ctx({ userContext: false }),
    );
    expect(bg).toMatchObject({ source: 'project', degraded: true, reason: 'no-user-context' });
  });

  it('falls back when the cache has no entry for the issue', async () => {
    const out = await new CompositeTeamResolver([fakeTwg('ok'), fallback], new MapCache()).resolve(
      issue({ jiraTeam: { name: 'Core' } }),
      ctx({ userContext: false }),
    );
    expect(out).toMatchObject({ source: 'jira-field', reason: 'no-user-context' });
  });
});
