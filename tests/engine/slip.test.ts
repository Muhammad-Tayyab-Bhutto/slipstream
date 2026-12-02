import { describe, expect, it } from 'vitest';
import { detectSlip } from '../../src/engine';
import type { Snapshot } from '../../src/engine';

const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  issueId: '1',
  key: 'T-1',
  eta: '2026-12-15',
  etaSource: 'sprint',
  statusCategory: 'indeterminate',
  sprintIds: [1],
  versionIds: [],
  ...over,
});

describe('detectSlip', () => {
  it('returns nothing on first sight', () => {
    expect(detectSlip(undefined, snap())).toBeUndefined();
  });

  it('detects an ETA moved later', () => {
    const slip = detectSlip(snap(), snap({ eta: '2026-12-29', sprintIds: [3] }));
    expect(slip).toMatchObject({
      kind: 'later',
      fromEta: '2026-12-15',
      toEta: '2026-12-29',
      fields: ['sprint'],
    });
  });

  it('ignores unchanged, earlier and newly known ETAs', () => {
    expect(detectSlip(snap(), snap())).toBeUndefined();
    expect(detectSlip(snap(), snap({ eta: '2026-12-10', sprintIds: [0] }))).toBeUndefined();
    expect(detectSlip(snap({ eta: undefined, sprintIds: [] }), snap())).toBeUndefined();
  });

  it('treats known to unknown as later', () => {
    const slip = detectSlip(
      snap({ dueDate: '2026-12-15' }),
      snap({ eta: undefined, dueDate: undefined }),
    );
    expect(slip).toMatchObject({ kind: 'later', toEta: undefined, fields: ['dueDate'] });
  });

  it('detects a punt when the sprint is removed and the ETA is unknown', () => {
    const slip = detectSlip(snap(), snap({ eta: undefined, sprintIds: [] }));
    expect(slip).toMatchObject({ kind: 'punt', fields: ['sprint'] });
  });

  it('detects a punt when the version is removed and ETA moves later', () => {
    const prev = snap({ sprintIds: [], versionIds: ['v1'], etaSource: 'fixVersion' });
    const next = snap({ sprintIds: [], versionIds: [], eta: '2027-02-01', dueDate: '2027-02-01' });
    expect(detectSlip(prev, next)).toMatchObject({
      kind: 'punt',
      fields: ['fixVersions', 'dueDate'],
    });
  });

  it('does not call a removal a punt when the ETA improved', () => {
    const next = snap({ sprintIds: [], eta: '2026-12-10', dueDate: '2026-12-10' });
    expect(detectSlip(snap(), next)).toBeUndefined();
  });

  it('detects a regress to not-started, from in progress or done', () => {
    expect(detectSlip(snap(), snap({ statusCategory: 'new' }))).toMatchObject({
      kind: 'regress',
      fields: ['status'],
    });
    expect(
      detectSlip(snap({ statusCategory: 'done' }), snap({ statusCategory: 'new' }))?.kind,
    ).toBe('regress');
  });

  it('does not flag progress or completion', () => {
    expect(detectSlip(snap({ statusCategory: 'new' }), snap())).toBeUndefined();
    expect(detectSlip(snap(), snap({ statusCategory: 'done', eta: '2027-01-01' }))).toBeUndefined();
  });

  it('prefers regress over punt over later', () => {
    const prev = snap();
    const next = snap({ statusCategory: 'new', sprintIds: [], eta: undefined });
    expect(detectSlip(prev, next)?.kind).toBe('regress');
    expect(detectSlip(prev, snap({ sprintIds: [], eta: '2027-01-01' }))?.kind).toBe('punt');
  });
});
