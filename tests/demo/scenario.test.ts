import { describe, expect, it } from 'vitest';
import {
  DEMO_LINKS,
  DEMO_PROJECTS,
  DEMO_STORIES,
  RELEASE_OFFSET_DAYS,
  SLIP_TARGET,
} from '../../src/demo/scenario';
import { DEMO_DAY0, buildDemo, idOf } from '../fixtures/demo';
import { addDays } from '../../src/engine/dates';

describe('the demo scenario and the golden fixture describe the same site', () => {
  const { issues, edges } = buildDemo('S1');

  it('has the same issues, in the same projects', () => {
    expect(issues.map((i) => i.key).sort()).toEqual(DEMO_STORIES.map((s) => s.key).sort());
    for (const s of DEMO_STORIES)
      expect(DEMO_PROJECTS.map((p) => p.key)).toContain(s.key.split('-')[0]);
  });

  it('has the same planning for every issue', () => {
    for (const story of DEMO_STORIES) {
      const f = issues.find((i) => i.key === story.key)!;
      expect(
        f.sprints.length === 1 ? Number(String(f.sprints[0]?.id).slice(-1)) : undefined,
        story.key,
      ).toBe(story.sprint);
      expect(f.dueDate, story.key).toBe(
        story.dueOffset === undefined ? undefined : addDays(DEMO_DAY0, story.dueOffset),
      );
      expect(f.fixVersions.length > 0, story.key).toBe(!!story.release);
      expect(f.fixVersions[0]?.releaseDate).toBe(
        story.release ? addDays(DEMO_DAY0, RELEASE_OFFSET_DAYS) : undefined,
      );
      expect(f.statusCategory === 'indeterminate', story.key).toBe(!!story.started);
    }
  });

  it('has the same links (7 cross-team, 1 inside a team, one three-level chain)', () => {
    expect(DEMO_LINKS).toHaveLength(8);
    expect(edges.map((e) => [e.blockerId, e.dependentId]).sort()).toEqual(
      DEMO_LINKS.map(([b, d]) => [idOf(b), idOf(d)]).sort(),
    );
    const crossTeam = DEMO_LINKS.filter(([b, d]) => b.split('-')[0] !== d.split('-')[0]);
    expect(crossTeam).toHaveLength(7);
    expect(DEMO_LINKS).toContainEqual(['SLIPPLAT-1', 'SLIPPAY-1']);
    expect(DEMO_LINKS).toContainEqual(['SLIPPAY-1', 'SLIPMOB-1']);
  });

  it('numbers stories so the slip target is SLIPPLAT-1', () => {
    expect(SLIP_TARGET).toBe('SLIPPLAT-1');
    for (const p of DEMO_PROJECTS) {
      const nums = DEMO_STORIES.filter((s) => s.key.startsWith(`${p.key}-`)).map((s) =>
        Number(s.key.split('-')[1]),
      );
      expect(nums).toEqual(Array.from({ length: nums.length }, (_, i) => i + 1));
    }
  });
});
