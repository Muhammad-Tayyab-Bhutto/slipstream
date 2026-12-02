import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  buildGraph,
  evaluateAll,
  projectEta,
  walkImpactChain,
} from '../../src/engine';
import type { Edge, IssueFacts } from '../../src/engine';
import { due, issue } from '../fixtures/make';

const e = (b: string, d: string): Edge => ({ blockerId: b, dependentId: d });
const named = (id: string, dueDate?: string, extra: Partial<IssueFacts> = {}) =>
  issue({ id, key: id, dueDate, ...extra });
const cfg = DEFAULT_CONFIG;

describe('projectEta', () => {
  it('takes the latest of own and upstream ETAs and names the origin', () => {
    const g = buildGraph([e('A', 'B')], [named('A', '2026-12-20'), named('B', '2026-12-18')]);
    expect(projectEta(g, 'B')).toEqual({ eta: '2026-12-20', originId: 'A', uncertain: false });
    expect(projectEta(g, 'A')).toEqual({ eta: '2026-12-20', originId: 'A', uncertain: false });
  });

  it('keeps its own ETA when it is the latest', () => {
    const g = buildGraph([e('A', 'B')], [named('A', '2026-12-10'), named('B', '2026-12-18')]);
    expect(projectEta(g, 'B').originId).toBe('B');
  });

  it('takes the max over several blockers', () => {
    const g = buildGraph(
      [e('A', 'C'), e('B', 'C')],
      [named('A', '2026-12-20'), named('B', '2026-12-25'), named('C', '2026-12-18')],
    );
    expect(projectEta(g, 'C')).toMatchObject({ eta: '2026-12-25', originId: 'B' });
  });

  it('ignores resolved blockers', () => {
    const g = buildGraph(
      [e('A', 'B')],
      [named('A', '2027-06-01', { statusCategory: 'done' }), named('B', '2026-12-18')],
    );
    expect(projectEta(g, 'B').eta).toBe('2026-12-18');
  });

  it('becomes unknown when an open blocker has no ETA', () => {
    const g = buildGraph([e('A', 'B')], [named('A'), named('B', '2026-12-18')]);
    expect(projectEta(g, 'B')).toMatchObject({ eta: undefined, uncertain: true, originId: 'A' });
  });

  it('adopts the upstream ETA when its own is unknown', () => {
    const g = buildGraph([e('A', 'B')], [named('A', '2026-12-20'), named('B')]);
    expect(projectEta(g, 'B')).toMatchObject({ eta: '2026-12-20', originId: 'A' });
  });

  it('looks at most three hops upstream', () => {
    const ids = ['A', 'B', 'C', 'D', 'E'];
    const edges = ids.slice(0, -1).map((id, i) => e(id, ids[i + 1] as string));
    const issues = ids.map((id, i) => named(id, i === 0 ? '2027-01-31' : '2026-12-01'));
    const g = buildGraph(edges, issues);
    expect(projectEta(g, 'D').eta).toBe('2027-01-31'); // 3 hops: A reaches D
    expect(projectEta(g, 'E').eta).toBe('2026-12-01'); // 4 hops: A does not reach E
  });

  it('terminates on cycles', () => {
    const g = buildGraph(
      [e('A', 'B'), e('B', 'C'), e('C', 'A')],
      [named('A', '2026-12-20'), named('B', '2026-12-18'), named('C', '2026-12-19')],
    );
    expect(projectEta(g, 'A').eta).toBe('2026-12-20');
  });
});

describe('dependents without an ETA', () => {
  it('flags the dependent as no-eta, names it, and never counts it as at risk', () => {
    const g = buildGraph([e('A', 'B')], [named('A', '2026-12-20'), named('B')]);
    const [edge] = evaluateAll(g, cfg);
    expect(edge).toMatchObject({
      severity: 'no-eta',
      reason: 'dependent-eta-unknown',
      missingEtaKey: 'B',
    });
    const r = walkImpactChain(g, 'A', cfg);
    expect(r.nodes[0]).toMatchObject({ key: 'B', severity: 'no-eta', missingEtaKey: 'B' });
    expect(r.affected).toEqual([]);
    expect(r.noEta.map((n) => n.key)).toEqual(['B']);
    expect(r.affectedTeams).toEqual([]);
  });

  it('names the blocker when the blocker is the one without a date', () => {
    const g = buildGraph([e('A', 'B')], [named('A'), named('B', '2026-12-20')]);
    expect(evaluateAll(g, cfg)[0]).toMatchObject({ severity: 'no-eta', missingEtaKey: 'A' });
  });

  it('leaves two undated issues alone', () => {
    const g = buildGraph([e('A', 'B')], [named('A'), named('B')]);
    expect(evaluateAll(g, cfg)[0]).toMatchObject({ severity: 'none' });
    expect(evaluateAll(g, cfg)[0]?.missingEtaKey).toBeUndefined();
  });

  it('still judges later hops when an undated dependent adopts its upstream ETA', () => {
    const g = buildGraph(
      [e('A', 'B'), e('B', 'C')],
      [named('A', '2026-12-20'), named('B'), named('C', '2026-12-18')],
    );
    const r = walkImpactChain(g, 'A', cfg);
    expect(r.nodes.map((n) => [n.key, n.severity])).toEqual([
      ['B', 'no-eta'],
      ['C', 'high'],
    ]);
  });
});

describe('walkImpactChain', () => {
  it('walks to depth 3 and no further', () => {
    const ids = ['A', 'B', 'C', 'D', 'E'];
    const edges = ids.slice(0, -1).map((id, i) => e(id, ids[i + 1] as string));
    const issues = [
      named('A', '2026-12-20'),
      named('B', '2026-12-18'),
      named('C', '2026-12-19'),
      named('D', '2026-12-30'),
      named('E', '2026-12-01'),
    ];
    const r = walkImpactChain(buildGraph(edges, issues), 'A', cfg);
    expect(r.nodes.map((n) => n.key)).toEqual(['B', 'C', 'D']);
    expect(r.nodes.map((n) => n.depth)).toEqual([1, 2, 3]);
    expect(r.nodes[2]?.path).toEqual(['A', 'B', 'C', 'D']);
    expect(r.truncated).toBe(false);
  });

  it('shows which upstream issue sets a projected ETA', () => {
    const g = buildGraph(
      [e('A', 'B'), e('B', 'C')],
      [named('A', '2026-12-20'), named('B', '2026-12-18'), named('C', '2026-12-20')],
    );
    const r = walkImpactChain(g, 'A', cfg);
    const b = r.nodes.find((n) => n.key === 'B');
    const c = r.nodes.find((n) => n.key === 'C');
    expect(b).toMatchObject({ severity: 'high', blockerProjectedVia: undefined });
    expect(c).toMatchObject({
      severity: 'watch',
      blockerKey: 'B',
      blockerProjectedEta: '2026-12-20',
      blockerProjectedVia: 'A',
    });
  });

  it('terminates on a three-issue cycle and flags it', () => {
    const g = buildGraph(
      [e('A', 'B'), e('B', 'C'), e('C', 'A')],
      [named('A', '2026-12-20'), named('B', '2026-12-18'), named('C', '2026-12-18')],
    );
    const r = walkImpactChain(g, 'A', cfg);
    expect(r.cycleDetected).toBe(true);
    expect(r.nodes.map((n) => n.key)).toEqual(['B', 'C']);
  });

  it('handles mutual blocking and self links', () => {
    const g = buildGraph(
      [e('A', 'B'), e('B', 'A'), e('A', 'A')],
      [named('A', '2026-12-20'), named('B', '2026-12-18')],
    );
    const r = walkImpactChain(g, 'A', cfg);
    expect(r.cycleDetected).toBe(true);
    expect(r.nodes.map((n) => n.key)).toEqual(['B']);
    expect(evaluateAll(g, cfg)).toHaveLength(2);
  });

  it('lists a diamond node once with its worst severity', () => {
    const g = buildGraph(
      [e('A', 'B'), e('A', 'C'), e('B', 'D'), e('C', 'D')],
      [
        named('A', '2026-12-20'),
        named('B', '2026-12-25'),
        named('C', '2026-12-18'),
        named('D', '2026-12-19'),
      ],
    );
    const r = walkImpactChain(g, 'A', cfg);
    expect(r.nodes.filter((n) => n.key === 'D')).toHaveLength(1);
    expect(r.nodes.find((n) => n.key === 'D')?.severity).toBe('high');
  });

  it('does not expand through resolved issues', () => {
    const g = buildGraph(
      [e('A', 'B'), e('B', 'C')],
      [
        named('A', '2026-12-20'),
        named('B', '2026-12-18', { statusCategory: 'done' }),
        named('C', '2026-12-18'),
      ],
    );
    const r = walkImpactChain(g, 'A', cfg);
    expect(r.nodes.map((n) => n.key)).toEqual(['B']);
    expect(r.nodes[0]?.severity).toBe('none');
  });

  it('propagates an unknown ETA downstream as no-eta and names the issue to fix', () => {
    const g = buildGraph(
      [e('A', 'B'), e('B', 'C')],
      [named('A'), named('B', '2026-12-18'), named('C', '2026-12-20')],
    );
    const r = walkImpactChain(g, 'A', cfg);
    expect(r.nodes.map((n) => n.severity)).toEqual(['no-eta', 'no-eta']);
    expect(r.nodes.map((n) => n.missingEtaKey)).toEqual(['A', 'A']);
    expect(r.affected).toEqual([]);
    expect(r.noEta.map((n) => n.key)).toEqual(['B', 'C']);
    expect(r.affectedTeams).toEqual([]);
  });

  it('stops at the expansion limit and says so', () => {
    const deps = ['B1', 'B2', 'B3', 'B4', 'B5', 'B6'];
    const g = buildGraph(
      deps.map((d) => e('A', d)),
      [named('A', '2026-12-20'), ...deps.map((d) => named(d, '2026-12-10'))],
    );
    const r = walkImpactChain(g, 'A', cfg, { maxExpansions: 3 });
    expect(r.truncated).toBe(true);
    expect(r.nodes.length).toBeLessThanOrEqual(3);
  });

  it('returns an empty result for an unknown root', () => {
    const r = walkImpactChain(buildGraph([], []), 'nope', cfg);
    expect(r).toMatchObject({ nodes: [], affected: [], affectedTeams: [], cycleDetected: false });
  });

  it('aggregates affected teams and falls back to projects', () => {
    const g = buildGraph(
      [e('A', 'B'), e('A', 'C'), e('A', 'D')],
      [
        due('A', '2026-12-20', { key: 'A', project: 'P1' }),
        due('B', '2026-12-10', { key: 'B', project: 'P2' }),
        due('C', '2026-12-10', { key: 'C', project: 'P3' }),
        due('D', '2027-02-10', { key: 'D', project: 'P1' }),
      ],
    );
    const teamOf = (f: IssueFacts) =>
      f.project === 'P2' ? { id: 't2', name: 'Payments' } : undefined;
    const r = walkImpactChain(g, 'A', cfg, { teamOf });
    expect(r.affectedTeams).toEqual(['Payments', 'project P3']);
    expect(r.nodes.find((n) => n.key === 'D')).toMatchObject({
      severity: 'none',
      crossTeam: false,
    });
    expect(r.nodes.find((n) => n.key === 'B')?.crossTeam).toBe(true);
  });
});
