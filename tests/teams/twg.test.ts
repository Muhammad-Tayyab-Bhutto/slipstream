import { describe, expect, it } from 'vitest';
import {
  CompositeTeamResolver,
  JiraFallbackResolver,
  TwgTeamResolver,
  metaTeamCache,
  parseMembers,
  parseTeams,
  pickTeam,
  probeTwg,
  userAri,
} from '../../src/teams';
import type { TwgQuery } from '../../src/teams';
import { MetaRepo } from '../../src/storage';
import { MemoryStorage } from '../fixtures/memory-storage';

const teamsResponse = (...teams: [string, string][]) => ({
  data: {
    atlassianUserInTeams: {
      edges: teams.map(([id, displayName]) => ({ node: { id, displayName } })),
    },
  },
});
const issue = { id: '1', key: 'PAY-1', project: 'PAY', assigneeAccountId: 'acc-1' };
const ctx = { userContext: true, nowMs: 1_800_000_000_000, projectTeamLabels: {} };

describe('parsing', () => {
  it('reads teams and members defensively', () => {
    expect(
      parseTeams(teamsResponse(['ari:cloud:identity::team/t1', 'Payments'], ['t2', ' Core '])),
    ).toEqual([
      { id: 'ari:cloud:identity::team/t1', name: 'Payments' },
      { id: 't2', name: 'Core' },
    ]);
    for (const junk of [
      {},
      { data: null },
      { data: { atlassianUserInTeams: null } },
      {
        data: {
          atlassianUserInTeams: {
            edges: [
              null,
              {},
              { node: {} },
              { node: { id: 'x' } },
              { node: { id: 'y', displayName: '  ' } },
            ],
          },
        },
      },
    ]) {
      expect(parseTeams(junk as never)).toEqual([]);
    }
    expect(
      parseMembers({
        data: { atlassianTeamMembers: { edges: [{ node: { id: 'u1' } }, { node: {} }, null] } },
      }),
    ).toEqual(['u1']);
    expect(parseMembers({})).toEqual([]);
  });

  it('prefers the team named by the Jira Team field', () => {
    const teams = [
      { id: 'ari:cloud:identity::team/aaa', name: 'A' },
      { id: 'ari:cloud:identity::team/bbb', name: 'B' },
    ];
    expect(pickTeam(teams, 'bbb')?.name).toBe('B');
    expect(pickTeam(teams, 'zzz')?.name).toBe('A');
    expect(pickTeam(teams)?.name).toBe('A');
    expect(pickTeam([])).toBeUndefined();
  });
});

describe('TwgTeamResolver', () => {
  it('asks the curated query with the assignee ARI and returns the team', async () => {
    const calls: { q: string; v?: Record<string, unknown> }[] = [];
    const query: TwgQuery = async (q, v) => (
      calls.push({ q, v }),
      teamsResponse(['t1', 'Payments'])
    );
    const r = await new TwgTeamResolver(query).resolve(issue);
    expect(r).toMatchObject({
      source: 'twg',
      team: { id: 't1', name: 'Payments' },
      degraded: false,
      owner: { accountId: 'acc-1' },
    });
    expect(calls[0]?.q).toContain('atlassianUserInTeams');
    expect(calls[0]?.v).toEqual({ userId: userAri('acc-1') });
    expect(calls[0]?.q).not.toMatch(/MATCH|cypher/i); // curated queries only, never raw Cypher
  });

  it('returns nothing for an unassigned issue or an empty graph, and throws on a failed query so the composite falls back', async () => {
    const empty = new TwgTeamResolver(async () => ({
      data: { atlassianUserInTeams: { edges: [] } },
    }));
    expect(await empty.resolve(issue)).toBeUndefined();
    expect(
      await new TwgTeamResolver(async () => teamsResponse(['t', 'T'])).resolve({
        ...issue,
        assigneeAccountId: undefined,
      }),
    ).toBeUndefined();
    await expect(
      new TwgTeamResolver(async () => ({ data: null, errors: [{ message: 'nope' }] })).resolve(
        issue,
      ),
    ).rejects.toThrow();
  });

  it('is available only with a user context and only once the connection check enabled it', async () => {
    let enabled = false;
    const r = new TwgTeamResolver(
      async () => teamsResponse(['t', 'T']),
      () => enabled,
    );
    expect(await r.isAvailable(ctx)).toBe(false);
    enabled = true;
    expect(await r.isAvailable(ctx)).toBe(true);
    expect(await r.isAvailable({ ...ctx, userContext: false })).toBe(false);
  });

  it('lists team members', async () => {
    const r = new TwgTeamResolver(async () => ({
      data: { atlassianTeamMembers: { edges: [{ node: { id: 'u1' } }, { node: { id: 'u2' } }] } },
    }));
    expect(await r.members('ari:cloud:identity::team/t1')).toEqual(['u1', 'u2']);
  });
});

describe('probeTwg', () => {
  it.each([
    [
      'connected',
      async () => ({ data: { echo: 'x', ...teamsResponse(['t', 'T']).data } }),
      'connected',
    ],
    [
      'empty (scopes missing look like this)',
      async () => ({ data: { echo: 'x', atlassianUserInTeams: { edges: [] } } }),
      'empty-or-no-scope',
    ],
    ['errors', async () => ({ data: null, errors: [{}] }), 'error'],
  ] as const)('%s', async (_n, query, state) => {
    expect((await probeTwg(query as TwgQuery, 'acc-1')).state).toBe(state);
  });
  it('reports a thrown call as an error and a missing user as no-user-context', async () => {
    expect(
      (
        await probeTwg(async () => {
          throw new Error('x');
        }, 'acc-1')
      ).state,
    ).toBe('error');
    expect((await probeTwg(async () => ({ data: {} }), undefined)).state).toBe('no-user-context');
  });
});

describe('graph first, Jira second, cache in between', () => {
  it('uses Teamwork Graph when enabled, Jira otherwise, and the cache for triggers', async () => {
    const meta = new MetaRepo(new MemoryStorage());
    let enabled = true;
    const composite = new CompositeTeamResolver(
      [
        new TwgTeamResolver(
          async () => teamsResponse(['t1', 'Payments']),
          () => enabled,
        ),
        new JiraFallbackResolver(),
      ],
      metaTeamCache(meta),
    );
    expect((await composite.resolve(issue, ctx)).source).toBe('twg');
    const background = await composite.resolve(issue, { ...ctx, userContext: false });
    expect(background).toMatchObject({
      source: 'twg',
      fromCache: true,
      team: { name: 'Payments' },
    });
    enabled = false;
    const off = await composite.resolve({ ...issue, jiraTeam: { name: 'Core' } }, ctx);
    expect(off).toMatchObject({ source: 'twg', fromCache: true }); // cached answer is still the graph's
    const fresh = await composite.resolve(
      { ...issue, assigneeAccountId: 'other', jiraTeam: { name: 'Core' } },
      ctx,
    );
    expect(fresh).toMatchObject({ source: 'jira-field', degraded: true, team: { name: 'Core' } });
  });
});

describe('team members', () => {
  const membersResponse = (...ids: string[]) => ({
    data: { atlassianTeamMembers: { edges: ids.map((id) => ({ node: { id } })) } },
  });
  it('fetches the members of the picked team as account ids, capped at 10', async () => {
    const calls: string[] = [];
    const query: TwgQuery = async (q) => {
      calls.push(q.includes('atlassianTeamMembers') ? 'members' : 'teams');
      return q.includes('atlassianTeamMembers')
        ? membersResponse(...Array.from({ length: 12 }, (_, i) => userAri(`m${i}`)))
        : teamsResponse(['ari:cloud:identity::team/t1', 'Payments']);
    };
    const r = await new TwgTeamResolver(query).resolve(issue);
    expect(calls).toEqual(['teams', 'members']);
    expect(r?.team?.name).toBe('Payments');
    expect(r?.members).toEqual(Array.from({ length: 10 }, (_, i) => `m${i}`));
  });
  it('keeps the team when the members call fails', async () => {
    const query: TwgQuery = async (q) => {
      if (q.includes('atlassianTeamMembers')) throw new Error('boom');
      return teamsResponse(['t1', 'Payments']);
    };
    const r = await new TwgTeamResolver(query).resolve(issue);
    expect(r).toMatchObject({ team: { name: 'Payments' }, source: 'twg' });
    expect(r?.members).toBeUndefined();
  });
  it('caches members with the team so background jobs can use them', async () => {
    const cache = metaTeamCache(new MetaRepo(new MemoryStorage()));
    await cache.put(
      issue,
      { team: { id: 't1', name: 'Payments' }, members: ['a', 'b'], source: 'twg', degraded: false },
      ctx.nowMs,
    );
    expect(await cache.get(issue, ctx.nowMs + 1000)).toMatchObject({
      team: { name: 'Payments' },
      members: ['a', 'b'],
    });
  });
  it('the composite passes members through', async () => {
    const query: TwgQuery = async (q) =>
      q.includes('atlassianTeamMembers')
        ? membersResponse(userAri('x'))
        : teamsResponse(['t1', 'Payments']);
    const r = await new CompositeTeamResolver([
      new TwgTeamResolver(query),
      new JiraFallbackResolver(),
    ]).resolve(issue, ctx);
    expect(r).toMatchObject({ source: 'twg', members: ['x'], degraded: false });
  });
});

describe('Teamwork Graph query names', () => {
  it('names every operation company_operation, as the Teamwork Graph API requires', async () => {
    const { ECHO_QUERY, USER_TEAMS_QUERY, TEAM_MEMBERS_QUERY } =
      await import('../../src/teams/twg');
    for (const q of [ECHO_QUERY, USER_TEAMS_QUERY, TEAM_MEMBERS_QUERY]) {
      const name = /^query\s+([A-Za-z0-9]+)_([A-Za-z0-9]+)\b/.exec(q);
      expect(name, q).not.toBeNull();
      expect(name![1]!.length).toBeGreaterThanOrEqual(3);
      expect(name![2]!.length).toBeGreaterThanOrEqual(4);
      expect(`${name![1]}_${name![2]}`.length).toBeLessThanOrEqual(100);
    }
  });
});
