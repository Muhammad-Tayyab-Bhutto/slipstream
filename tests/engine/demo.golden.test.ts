import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  alertKey,
  buildGraph,
  detectSlip,
  evaluateAll,
  resolveEta,
  snapshotOf,
  walkImpactChain,
} from '../../src/engine';
import type { EdgeResult, IssueFacts } from '../../src/engine';
import { DEMO_DAY0, buildDemo, demoTeamOf, idOf } from '../fixtures/demo';
import type { Plat1Sprint } from '../fixtures/demo';
import { addDays } from '../../src/engine/dates';

const D = (n: number) => addDays(DEMO_DAY0, n);

function run(step: Plat1Sprint) {
  const demo = buildDemo(step);
  const g = buildGraph(demo.edges, demo.issues);
  const keyOf = (id: string) => g.facts.get(id)?.key as string;
  const byEdge = new Map<string, EdgeResult>(
    evaluateAll(g, DEFAULT_CONFIG).map((r) => [`${keyOf(r.blockerId)}>${keyOf(r.dependentId)}`, r]),
  );
  return { demo, g, byEdge, sev: (b: string, d: string) => byEdge.get(`${b}>${d}`)?.severity };
}

const snapshotOfIssue = (step: Plat1Sprint, key: string) => {
  const facts = buildDemo(step).issues.find((i) => i.key === key) as IssueFacts;
  return snapshotOf(facts, resolveEta(facts));
};

describe('demo scenario golden test', () => {
  it('has 11 issues and 8 links, 7 of them cross-team', () => {
    const { demo, g } = run('S1');
    expect(demo.issues).toHaveLength(11);
    expect(demo.edges).toHaveLength(8);
    const cross = demo.edges.filter((e) => {
      const a = g.facts.get(e.blockerId) as IssueFacts;
      const b = g.facts.get(e.dependentId) as IssueFacts;
      return demoTeamOf(a)?.id !== demoTeamOf(b)?.id;
    });
    expect(cross).toHaveLength(7);
  });

  it('baseline: every edge is none', () => {
    const { byEdge } = run('S1');
    expect(byEdge.size).toBe(8);
    for (const r of byEdge.values())
      expect(r.severity, `${r.blockerId}>${r.dependentId}`).toBe('none');
  });

  it('step 1 (SLIPPLAT-1 to S3): critical, high, and two watch', () => {
    const { sev, byEdge } = run('S3');
    expect(sev('SLIPPLAT-1', 'SLIPPAY-1')).toBe('critical');
    expect(sev('SLIPPLAT-1', 'SLIPPAY-3')).toBe('high');
    expect(sev('SLIPPLAT-1', 'SLIPMOB-2')).toBe('watch');
    expect(sev('SLIPPAY-1', 'SLIPMOB-1')).toBe('watch');
    const counts = { critical: 0, high: 0, watch: 0, 'no-eta': 0, none: 0 };
    for (const r of byEdge.values()) counts[r.severity]++;
    expect(counts).toEqual({ critical: 1, high: 1, watch: 2, 'no-eta': 0, none: 4 });
    // Untouched edges stay quiet, including the same-team link.
    expect(sev('SLIPPLAT-2', 'SLIPPLAT-4')).toBe('none');
    expect(sev('SLIPPAY-2', 'SLIPMOB-4')).toBe('none');
  });

  it('step 1: SLIPMOB-1 is flagged through the chain, via SLIPPLAT-1', () => {
    const { byEdge } = run('S3');
    expect(byEdge.get('SLIPPAY-1>SLIPMOB-1')).toMatchObject({
      blockerProjectedEta: D(21),
      blockerProjectedVia: 'SLIPPLAT-1',
      marginDays: 0,
    });
    expect(byEdge.get('SLIPPLAT-1>SLIPPAY-1')?.blockerProjectedVia).toBeUndefined();
  });

  it('step 2 (SLIPPLAT-1 to S4): the two watch edges rise to high', () => {
    const { sev } = run('S4');
    expect(sev('SLIPPLAT-1', 'SLIPPAY-1')).toBe('critical');
    expect(sev('SLIPPLAT-1', 'SLIPPAY-3')).toBe('high');
    expect(sev('SLIPPLAT-1', 'SLIPMOB-2')).toBe('high');
    expect(sev('SLIPPAY-1', 'SLIPMOB-1')).toBe('high');
  });

  it('rewind (back to S1) restores the baseline exactly', () => {
    const baseline = run('S1');
    run('S4');
    const rewound = run('S1');
    expect([...rewound.byEdge.entries()]).toEqual([...baseline.byEdge.entries()]);
    for (const r of rewound.byEdge.values()) expect(r.severity).toBe('none');
  });

  it('detects the slip at each step and no slip on rewind', () => {
    const s1 = detectSlip(snapshotOfIssue('S1', 'SLIPPLAT-1'), snapshotOfIssue('S3', 'SLIPPLAT-1'));
    expect(s1).toMatchObject({ kind: 'later', fromEta: D(7), toEta: D(21), fields: ['sprint'] });
    const s2 = detectSlip(snapshotOfIssue('S3', 'SLIPPLAT-1'), snapshotOfIssue('S4', 'SLIPPLAT-1'));
    expect(s2).toMatchObject({ kind: 'later', fromEta: D(21), toEta: D(28) });
    expect(
      detectSlip(snapshotOfIssue('S4', 'SLIPPLAT-1'), snapshotOfIssue('S1', 'SLIPPLAT-1')),
    ).toBeUndefined();
  });

  it('each press produces a new alert key, repeating a state does not', () => {
    const key = (step: Plat1Sprint) => {
      const r = run(step).byEdge.get('SLIPPLAT-1>SLIPMOB-2') as EdgeResult;
      return alertKey(r.blockerId, r.dependentId, r.blockerProjectedEta, r.severity);
    };
    expect(key('S3')).toBe(`${idOf('SLIPPLAT-1')}:${idOf('SLIPMOB-2')}:${D(21)}:watch`);
    expect(key('S4')).toBe(`${idOf('SLIPPLAT-1')}:${idOf('SLIPMOB-2')}:${D(28)}:high`);
    expect(key('S3')).toBe(key('S3'));
    expect(key('S3')).not.toBe(key('S4'));
  });

  it('impact chain from SLIPPLAT-1 reports 4 downstream issues across 2 teams', () => {
    const { g } = run('S3');
    const chain = walkImpactChain(g, idOf('SLIPPLAT-1'), DEFAULT_CONFIG, { teamOf: demoTeamOf });
    expect(chain.nodes.map((n) => [n.key, n.depth, n.severity])).toEqual([
      ['SLIPPAY-1', 1, 'critical'],
      ['SLIPPAY-3', 1, 'high'],
      ['SLIPMOB-2', 1, 'watch'],
      ['SLIPMOB-1', 2, 'watch'],
    ]);
    expect(chain.nodes.find((n) => n.key === 'SLIPMOB-1')?.path).toEqual([
      'SLIPPLAT-1',
      'SLIPPAY-1',
      'SLIPMOB-1',
    ]);
    expect(chain.affectedTeams).toEqual(['Mobile', 'Payments']);
    expect(chain.nodes.every((n) => n.crossTeam)).toBe(true);
    expect(chain.cycleDetected).toBe(false);
  });

  it('the same-team link is not cross-team', () => {
    const { g } = run('S3');
    const chain = walkImpactChain(g, idOf('SLIPPLAT-2'), DEFAULT_CONFIG, { teamOf: demoTeamOf });
    expect(chain.nodes.find((n) => n.key === 'SLIPPLAT-4')?.crossTeam).toBe(false);
    expect(chain.nodes.find((n) => n.key === 'SLIPPAY-2')?.crossTeam).toBe(true);
  });
});
