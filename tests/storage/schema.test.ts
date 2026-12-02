import { describe, expect, it } from 'vitest';
import { ENTITIES, toManifestEntities, validateEntityDef } from '../../src/storage';

describe('entity schema', () => {
  it('stays within the Forge custom entity limits', () => {
    expect(Object.keys(ENTITIES).length).toBeLessThanOrEqual(20);
    for (const def of Object.values(ENTITIES)) expect(validateEntityDef(def), def.name).toEqual([]);
  });

  it('catches violations', () => {
    const bad = {
      name: 'x',
      attributes: { a: 'any', b: 'string' },
      indexes: [
        { name: 'ab', range: ['b'] },
        { name: 'by-any', range: ['a'] },
        { name: 'two-ranges', range: ['a', 'b'] },
        { name: 'ghost', range: ['missing'] },
        { name: 'by-any', partition: ['b'] },
      ],
    } as const;
    const problems = validateEntityDef(bad as never).join('\n');
    expect(problems).toContain('invalid entity name');
    expect(problems).toContain('invalid index name');
    expect(problems).toContain('has type any');
    expect(problems).toContain('more than one range');
    expect(problems).toContain('unknown attribute');
    expect(problems).toContain('duplicate index');
  });

  it('renders the manifest block', () => {
    const edge = toManifestEntities().find((e) => e.name === 'edge');
    expect(edge?.attributes.severityRank).toEqual({ type: 'integer' });
    expect(edge?.indexes).toContainEqual({
      name: 'by-severity',
      partition: ['crossTeam'],
      range: ['severityRank'],
    });
  });

  it('keeps timestamp attributes as 32-bit integers (epoch seconds)', () => {
    for (const [entity, attrs] of [
      ['edge', ['lastSlipAt', 'evaluatedAt']],
      ['snapshot', ['checkedAt']],
      ['slip', ['at']],
      ['alert', ['at', 'updatedAt', 'sentAt']],
    ] as const) {
      for (const a of attrs)
        expect(ENTITIES[entity].attributes[a], `${entity}.${a}`).toBe('integer');
    }
  });
});
