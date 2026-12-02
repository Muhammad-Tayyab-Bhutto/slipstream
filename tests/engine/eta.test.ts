import { describe, expect, it } from 'vitest';
import { resolveEta, resolveReleaseDate } from '../../src/engine';
import { issue } from '../fixtures/make';

const sprint = (id: number, state: 'future' | 'active' | 'closed', endDate?: string) => ({
  id,
  state,
  endDate,
});

describe('resolveEta', () => {
  it('prefers the due date over everything else', () => {
    const eta = resolveEta(
      issue({
        id: '1',
        dueDate: '2026-12-20',
        sprints: [sprint(1, 'active', '2026-12-15')],
        fixVersions: [{ id: 'v', name: '1', releaseDate: '2026-12-10' }],
      }),
    );
    expect(eta).toEqual({ date: '2026-12-20', source: 'dueDate' });
  });

  it('uses the active sprint end before future sprints and versions', () => {
    const eta = resolveEta(
      issue({
        id: '1',
        sprints: [sprint(2, 'future', '2026-12-30'), sprint(1, 'active', '2026-12-15')],
        fixVersions: [{ id: 'v', name: '1', releaseDate: '2026-12-10' }],
      }),
    );
    expect(eta).toEqual({ date: '2026-12-15', source: 'sprint' });
  });

  it('uses the last end date when several sprints are active', () => {
    const eta = resolveEta(
      issue({
        id: '1',
        sprints: [sprint(1, 'active', '2026-12-15'), sprint(2, 'active', '2026-12-22')],
      }),
    );
    expect(eta.date).toBe('2026-12-22');
  });

  it('uses the earliest future sprint when none is active', () => {
    const eta = resolveEta(
      issue({
        id: '1',
        sprints: [sprint(3, 'future', '2026-12-30'), sprint(2, 'future', '2026-12-22')],
      }),
    );
    expect(eta).toEqual({ date: '2026-12-22', source: 'sprint' });
  });

  it('ignores closed sprints and sprints without an end date', () => {
    const eta = resolveEta(
      issue({
        id: '1',
        sprints: [sprint(1, 'closed', '2026-11-01'), sprint(2, 'future', undefined)],
        fixVersions: [{ id: 'v', name: '1', releaseDate: '2027-01-10' }],
      }),
    );
    expect(eta).toEqual({ date: '2027-01-10', source: 'fixVersion' });
  });

  it('uses the earliest fixVersion release date and skips versions without one', () => {
    const eta = resolveEta(
      issue({
        id: '1',
        fixVersions: [
          { id: 'a', name: 'a' },
          { id: 'b', name: 'b', releaseDate: '2027-02-01' },
          { id: 'c', name: 'c', releaseDate: '2027-01-10' },
        ],
      }),
    );
    expect(eta).toEqual({ date: '2027-01-10', source: 'fixVersion' });
  });

  it('keeps the calendar date of a sprint end datetime as written', () => {
    const eta = resolveEta(
      issue({ id: '1', sprints: [sprint(1, 'active', '2026-12-17T23:00:00.000-05:00')] }),
    );
    expect(eta.date).toBe('2026-12-17');
  });

  it('ignores an invalid due date and falls through', () => {
    const eta = resolveEta(
      issue({ id: '1', dueDate: '2026-99-99', sprints: [sprint(1, 'active', '2026-12-15')] }),
    );
    expect(eta.source).toBe('sprint');
  });

  it('falls back to the parent epic with the same rules and reports it', () => {
    const epic = issue({ id: 'e', key: 'E-1', sprints: [sprint(9, 'future', '2026-12-31')] });
    const eta = resolveEta(issue({ id: '1', parent: epic }));
    expect(eta).toEqual({ date: '2026-12-31', source: 'epic', fromKey: 'E-1' });
  });

  it('prefers the issue own ETA over its epic', () => {
    const epic = issue({ id: 'e', dueDate: '2026-12-31' });
    expect(resolveEta(issue({ id: '1', dueDate: '2026-12-20', parent: epic })).source).toBe(
      'dueDate',
    );
  });

  it('follows at most two parent hops and survives parent cycles', () => {
    const top = issue({ id: 't', key: 'T-top', dueDate: '2027-03-01' });
    const mid = issue({ id: 'm', parent: top });
    expect(resolveEta(issue({ id: '1', parent: mid })).date).toBe('2027-03-01');
    const deep = issue({ id: 'd', parent: top });
    const mid2 = issue({ id: 'm2', parent: deep });
    const low = issue({ id: 'l', parent: mid2 });
    expect(resolveEta(issue({ id: '1', parent: low })).source).toBe('unknown');

    const a = issue({ id: 'a' });
    const b = issue({ id: 'b', parent: a });
    a.parent = b;
    expect(resolveEta(a)).toEqual({ source: 'unknown' });
  });

  it('returns unknown when nothing applies', () => {
    expect(resolveEta(issue({ id: '1' }))).toEqual({ source: 'unknown' });
  });
});

describe('resolveReleaseDate', () => {
  it('uses own fixVersion, then the epic, else undefined', () => {
    const epic = issue({
      id: 'e',
      fixVersions: [{ id: 'v', name: '4.2', releaseDate: '2027-01-10' }],
    });
    expect(resolveReleaseDate(issue({ id: '1', parent: epic }))).toBe('2027-01-10');
    const own = issue({
      id: '2',
      fixVersions: [{ id: 'w', name: '4.1', releaseDate: '2027-01-01' }],
      parent: epic,
    });
    expect(resolveReleaseDate(own)).toBe('2027-01-01');
    expect(resolveReleaseDate(issue({ id: '3' }))).toBeUndefined();
  });
});
