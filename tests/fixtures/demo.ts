import { addDays } from '../../src/engine/dates';
import type { Edge, IssueFacts, SprintFacts, TeamRef } from '../../src/engine';

/** The demo scenario from design.md section 9. Dates are offsets from day 0 ("D"). */
export const DEMO_DAY0 = '2026-12-10';
export type Plat1Sprint = 'S1' | 'S3' | 'S4';

const PROJECT_BASE = { SLIPPLAT: 1000, SLIPPAY: 2000, SLIPMOB: 3000 } as const;
type Proj = keyof typeof PROJECT_BASE;

export const idOf = (key: string): string => {
  const [proj, n] = key.split('-') as [Proj, string];
  return String(PROJECT_BASE[proj] + Number(n));
};

/** Sprint n (1..4) of a project: id = projectBase/100 * 10 + n, ends at D + 7n. S1 is active. */
export function sprint(project: Proj, n: 1 | 2 | 3 | 4, day0 = DEMO_DAY0): SprintFacts {
  return {
    id: PROJECT_BASE[project] / 100 + n,
    state: n === 1 ? 'active' : 'future',
    endDate: `${addDays(day0, 7 * n)}T17:00:00.000+00:00`,
  };
}

const TEAMS: Record<string, TeamRef> = {
  SLIPPLAT: { id: 'team-platform', name: 'Platform' },
  SLIPPAY: { id: 'team-payments', name: 'Payments' },
  SLIPMOB: { id: 'team-mobile', name: 'Mobile' },
};
export const demoTeamOf = (f: { project: string }): TeamRef | undefined => TEAMS[f.project];

export interface Demo {
  issues: IssueFacts[];
  edges: Edge[];
}

export function buildDemo(plat1: Plat1Sprint = 'S1', day0 = DEMO_DAY0): Demo {
  const mk = (key: string, extra: Partial<IssueFacts>): IssueFacts => ({
    id: idOf(key),
    key,
    project: key.split('-')[0] as string,
    statusCategory: 'new',
    sprints: [],
    fixVersions: [],
    updatedAt: '2026-12-09T09:00:00.000Z',
    ...extra,
  });
  const release42 = {
    id: 'v42',
    name: '4.2',
    releaseDate: addDays(day0, 18),
  };
  const plat1Sprint = plat1 === 'S1' ? 1 : plat1 === 'S3' ? 3 : 4;
  const issues: IssueFacts[] = [
    mk('SLIPPLAT-1', {
      statusCategory: 'indeterminate',
      sprints: [sprint('SLIPPLAT', plat1Sprint, day0)],
    }),
    mk('SLIPPLAT-2', { sprints: [sprint('SLIPPLAT', 1, day0)] }),
    mk('SLIPPLAT-3', { sprints: [sprint('SLIPPLAT', 1, day0)] }),
    mk('SLIPPLAT-4', { sprints: [sprint('SLIPPLAT', 2, day0)] }),
    mk('SLIPPAY-1', { sprints: [sprint('SLIPPAY', 2, day0)], fixVersions: [release42] }),
    mk('SLIPPAY-2', { sprints: [sprint('SLIPPAY', 2, day0)] }),
    mk('SLIPPAY-3', { dueDate: addDays(day0, 17) }),
    mk('SLIPMOB-1', { sprints: [sprint('SLIPMOB', 3, day0)] }),
    mk('SLIPMOB-2', { sprints: [sprint('SLIPMOB', 3, day0)] }),
    mk('SLIPMOB-3', { sprints: [sprint('SLIPMOB', 2, day0)] }),
    mk('SLIPMOB-4', { sprints: [sprint('SLIPMOB', 3, day0)] }),
  ];
  const links: [string, string][] = [
    ['SLIPPLAT-1', 'SLIPPAY-1'],
    ['SLIPPLAT-1', 'SLIPPAY-3'],
    ['SLIPPLAT-1', 'SLIPMOB-2'],
    ['SLIPPAY-1', 'SLIPMOB-1'],
    ['SLIPPLAT-2', 'SLIPPAY-2'],
    ['SLIPPLAT-3', 'SLIPMOB-3'],
    ['SLIPPAY-2', 'SLIPMOB-4'],
    ['SLIPPLAT-2', 'SLIPPLAT-4'],
  ];
  const edges = links.map(([b, d]) => ({ blockerId: idOf(b), dependentId: idOf(d) }));
  return { issues, edges };
}
