import { describe, expect, it } from 'vitest';
import { createJiraClient } from '../../src/jira/client';
import {
  buildRecomputeQueries,
  isEdgeInScope,
  isProjectKey,
  jqlString,
  listWatchedIssues,
  watchedProjects,
} from '../../src/jira/search';
import { fakeTime, scripted } from './helpers';

const links = [{ name: 'Blocks' }];
const UNIVERSE = [
  'PLAT',
  'PAY',
  'MOBL',
  'MP',
  'MSD',
  'TD',
  'HR',
  'ITS',
  'CX',
  'DESIGN',
  'EO',
  'LEO',
];

/** Every project key that appears in a `project in (...)` clause of a JQL string. */
const projectsIn = (jql: string): string[] =>
  [...jql.matchAll(/project in \(([^)]*)\)/g)].flatMap((m) =>
    (m[1] ?? '').split(',').map((s) => s.trim()),
  );

function clientWith(pages: unknown[]) {
  const net = scripted(pages.map((body) => ({ status: 200, body })));
  const time = fakeTime();
  return {
    net,
    client: createJiraClient({ request: net.request, sleep: time.sleep, now: time.now }),
  };
}
const jqlOf = (call: { init: { body?: string } }): string =>
  JSON.parse(call.init.body ?? '{}').jql as string;

describe('recompute queries are scoped to watched projects', () => {
  it('sends no request at all when nothing is watched (an empty selection is not "everything")', async () => {
    const { client, net } = clientWith([{ issues: [] }]);
    const r = await listWatchedIssues(client, { projects: [], linkTypes: links }, ['summary']);
    expect(r).toMatchObject({ ok: true, data: { items: [], truncated: false } });
    expect(net.calls).toHaveLength(0);
    expect(buildRecomputeQueries({ projects: [], linkTypes: links })).toEqual([]);
  });

  it('sends no request when no link type is configured', async () => {
    expect(buildRecomputeQueries({ projects: ['PLAT'], linkTypes: [] })).toEqual([]);
  });

  it('only ever queries the watched projects, never the other projects on the site', async () => {
    const { client, net } = clientWith([{ issues: [{ id: '1' }], isLast: true }]);
    await listWatchedIssues(client, { projects: ['MOBL', 'PAY'], linkTypes: links }, ['summary']);
    expect(net.calls.length).toBeGreaterThan(0);
    for (const call of net.calls) {
      expect(call.path).toBe('/rest/api/3/search/jql');
      const jql = jqlOf(call);
      expect(projectsIn(jql).sort()).toEqual(['MOBL', 'PAY']);
      expect(jql).not.toMatch(/\bPLAT\b/);
      expect(jql).toContain('issueLinkType in ("Blocks")');
    }
  });

  it('holds for every subset of a large site: all queried keys are watched, none are skipped', () => {
    for (let mask = 1; mask < 1 << UNIVERSE.length; mask += 37) {
      const watched = UNIVERSE.filter((_, i) => mask & (1 << i));
      const queried = buildRecomputeQueries({ projects: watched, linkTypes: links }).flatMap(
        projectsIn,
      );
      expect(queried.sort()).toEqual([...watched].sort());
    }
  });

  it('splits many projects into several queries without overlap', () => {
    const many = Array.from(
      { length: 23 },
      (_, i) => `PRJ${String.fromCharCode(65 + (i % 26))}${i}`,
    );
    const queries = buildRecomputeQueries({ projects: many, linkTypes: links });
    expect(queries).toHaveLength(3);
    expect(queries.flatMap(projectsIn).sort()).toEqual([...many].sort());
  });

  it('drops anything that is not a plain project key, so JQL cannot be injected through settings', () => {
    const evil = ['PLAT) OR project in (', 'plat', 'P', 'A B', '"; DROP', 'OK1', 'MOBL'];
    expect(watchedProjects({ projects: evil })).toEqual(['OK1', 'MOBL']);
    expect(isProjectKey('PLAT')).toBe(true);
    expect(isProjectKey('PLAT-1')).toBe(false);
    const jql = buildRecomputeQueries({ projects: evil, linkTypes: links }).join('\n');
    expect(projectsIn(jql).sort()).toEqual(['MOBL', 'OK1']);
  });

  it('quotes link type names safely', () => {
    expect(jqlString('Blocks')).toBe('"Blocks"');
    expect(jqlString('a"b\\c')).toBe('"a\\"b\\\\c"');
    const [q] = buildRecomputeQueries({
      projects: ['PLAT'],
      linkTypes: [{ name: 'x") OR project = "SECRET' }],
    });
    expect(q).toContain('issueLinkType in ("x\\") OR project = \\"SECRET")');
    expect(projectsIn(q ?? '')).toEqual(['PLAT']);
  });

  it('pages through results with the token and stops at the cap', async () => {
    const { client, net } = clientWith([
      { issues: [{ id: '1' }, { id: '2' }], nextPageToken: 't1', isLast: false },
      { issues: [{ id: '3' }], isLast: true },
    ]);
    const r = await listWatchedIssues(client, { projects: ['MOBL'], linkTypes: links }, [
      'summary',
    ]);
    expect(r.ok && r.data.items).toHaveLength(3);
    expect(JSON.parse(net.calls[1]?.init.body ?? '{}').nextPageToken).toBe('t1');

    const big = clientWith([
      { issues: [{ id: 'a' }, { id: 'b' }, { id: 'c' }], nextPageToken: 'n', isLast: false },
    ]);
    const capped = await listWatchedIssues(
      big.client,
      { projects: ['MOBL'], linkTypes: links },
      ['summary'],
      { maxItems: 4 },
    );
    expect(capped.ok && capped.data).toMatchObject({ truncated: true });
    expect(capped.ok && capped.data.items.length).toBeLessThanOrEqual(4);
  });

  it('returns the Jira error instead of throwing', async () => {
    const net = scripted([{ status: 403, body: { errorMessages: ['no'] } }]);
    const client = createJiraClient({ request: net.request });
    expect(
      await listWatchedIssues(client, { projects: ['MOBL'], linkTypes: links }, ['summary']),
    ).toMatchObject({
      ok: false,
      error: { kind: 'forbidden' },
    });
  });
});

describe('edge scope', () => {
  it('tracks an edge only when both projects are watched', () => {
    const s = { projects: ['PLAT', 'MOBL'] };
    expect(isEdgeInScope(s, 'PLAT', 'MOBL')).toBe(true);
    expect(isEdgeInScope(s, 'PLAT', 'PAY')).toBe(false);
    expect(isEdgeInScope(s, 'PAY', 'MOBL')).toBe(false);
    expect(isEdgeInScope({ projects: [] }, 'PLAT', 'MOBL')).toBe(false);
  });
});
