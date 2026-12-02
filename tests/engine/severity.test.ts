import { describe, expect, it } from 'vitest';
import {
  AT_RISK_SEVERITIES,
  DEFAULT_CONFIG,
  alertKey,
  compareSeverity,
  evaluateEdgeInput,
  isAtRisk,
  isCrossTeam,
  isStale,
  maxSeverity,
} from '../../src/engine';
import type { EdgeInput } from '../../src/engine';
import { issue } from '../fixtures/make';

const base: EdgeInput = { blockerDone: false, dependentDone: false };
const ev = (input: Partial<EdgeInput>, cfg = DEFAULT_CONFIG) =>
  evaluateEdgeInput({ ...base, ...input }, cfg);

describe('evaluateEdgeInput', () => {
  it('is critical when the blocker finishes after the dependent release date', () => {
    expect(
      ev({ blockerEta: '2027-01-12', dependentEta: '2027-01-05', dependentRelease: '2027-01-10' }),
    ).toMatchObject({ severity: 'critical', reason: 'after-release' });
  });

  it('is critical even if the dependent has no ETA', () => {
    expect(ev({ blockerEta: '2027-01-12', dependentRelease: '2027-01-10' }).severity).toBe(
      'critical',
    );
  });

  it('is not critical when the blocker ETA equals the release date', () => {
    expect(
      ev({ blockerEta: '2027-01-10', dependentEta: '2027-01-10', dependentRelease: '2027-01-10' })
        .severity,
    ).toBe('watch');
  });

  it('is high when the blocker finishes after the dependent ETA', () => {
    expect(ev({ blockerEta: '2026-12-21', dependentEta: '2026-12-20' })).toMatchObject({
      severity: 'high',
      reason: 'after-dependent-eta',
      marginDays: -1,
    });
  });

  it('is watch for margins under the threshold, inclusive of zero', () => {
    expect(ev({ blockerEta: '2026-12-20', dependentEta: '2026-12-20' }).severity).toBe('watch');
    expect(ev({ blockerEta: '2026-12-18', dependentEta: '2026-12-20' }).severity).toBe('watch');
  });

  it('is none at exactly the threshold margin', () => {
    expect(ev({ blockerEta: '2026-12-17', dependentEta: '2026-12-20' })).toMatchObject({
      severity: 'none',
      reason: 'ok',
      marginDays: 3,
    });
  });

  it('honours a custom margin', () => {
    const cfg = { ...DEFAULT_CONFIG, watchMarginDays: 5 };
    expect(ev({ blockerEta: '2026-12-17', dependentEta: '2026-12-20' }, cfg).severity).toBe(
      'watch',
    );
    const zero = { ...DEFAULT_CONFIG, watchMarginDays: 0 };
    expect(ev({ blockerEta: '2026-12-20', dependentEta: '2026-12-20' }, zero).severity).toBe(
      'none',
    );
  });

  it('is no-eta (not watch) when the blocker ETA is unknown but the dependent has one', () => {
    expect(ev({ dependentEta: '2026-12-20' })).toMatchObject({
      severity: 'no-eta',
      reason: 'blocker-eta-unknown',
    });
  });

  it('is no-eta when the blocker ETA is malformed', () => {
    expect(ev({ blockerEta: 'later', dependentEta: '2026-12-20' }).severity).toBe('no-eta');
  });

  it('still reports critical when only the blocker is dated and the release passed', () => {
    expect(ev({ blockerEta: '2027-02-01', dependentRelease: '2027-01-10' }).severity).toBe(
      'critical',
    );
  });

  it('is none when neither side has an ETA', () => {
    expect(ev({})).toMatchObject({ severity: 'none', reason: 'both-eta-unknown' });
  });

  it('is no-eta when the dependent has no ETA but the blocker does, naming the dependent side', () => {
    expect(ev({ blockerEta: '2026-12-20' })).toMatchObject({
      severity: 'no-eta',
      reason: 'dependent-eta-unknown',
      missing: 'dependent',
    });
    expect(ev({ dependentEta: '2026-12-20' }).missing).toBe('blocker');
    expect(ev({ blockerEta: '2026-12-20', dependentEta: 'tbd' }).severity).toBe('no-eta');
  });

  it('stays none for resolved issues even when a date is missing', () => {
    expect(ev({ blockerEta: '2026-12-20', dependentDone: true }).severity).toBe('none');
    expect(ev({ blockerDone: true, dependentEta: '2026-12-20' }).severity).toBe('none');
  });

  it('is none when either side is resolved', () => {
    expect(
      ev({ blockerDone: true, blockerEta: '2030-01-01', dependentEta: '2026-12-20' }).severity,
    ).toBe('none');
    expect(
      ev({ dependentDone: true, blockerEta: '2030-01-01', dependentEta: '2026-12-20' }).severity,
    ).toBe('none');
  });
});

describe('severity helpers', () => {
  it('orders severities', () => {
    expect(compareSeverity('critical', 'high')).toBeGreaterThan(0);
    expect(compareSeverity('no-eta', 'none')).toBeGreaterThan(0);
    expect(compareSeverity('watch', 'no-eta')).toBeGreaterThan(0);
    expect(maxSeverity('no-eta', 'watch')).toBe('watch');
    expect(maxSeverity('watch', 'high')).toBe('high');
    expect(maxSeverity('none', 'none')).toBe('none');
  });
});

describe('isAtRisk and alerting', () => {
  it('counts only watch, high and critical as risk', () => {
    expect(AT_RISK_SEVERITIES).toEqual(['watch', 'high', 'critical']);
    expect(isAtRisk('critical') && isAtRisk('high') && isAtRisk('watch')).toBe(true);
    expect(isAtRisk('no-eta')).toBe(false);
    expect(isAtRisk('none')).toBe(false);
  });
});

describe('isStale', () => {
  const now = new Date('2026-12-20T00:00:00.000Z');
  it('flags unresolved issues untouched for at least N days', () => {
    expect(isStale(issue({ id: '1', updatedAt: '2026-12-10T00:00:00.000Z' }), now, 10)).toBe(true);
    expect(isStale(issue({ id: '1', updatedAt: '2026-12-11T00:00:00.000Z' }), now, 10)).toBe(false);
  });
  it('never flags resolved issues or bad timestamps; 0 days flags everything open', () => {
    expect(
      isStale(
        issue({ id: '1', statusCategory: 'done', updatedAt: '2020-01-01T00:00:00Z' }),
        now,
        10,
      ),
    ).toBe(false);
    expect(isStale(issue({ id: '1', updatedAt: 'garbage' }), now, 10)).toBe(false);
    expect(isStale(issue({ id: '1', updatedAt: '2026-12-20T00:00:00.000Z' }), now, 0)).toBe(true);
  });
});

describe('isCrossTeam', () => {
  const t = (id: string, name: string) => ({ id, name });
  it('compares team ids, then names', () => {
    expect(
      isCrossTeam({ team: t('a', 'A'), project: 'X' }, { team: t('b', 'B'), project: 'X' }),
    ).toBe(true);
    expect(
      isCrossTeam({ team: t('a', 'A'), project: 'X' }, { team: t('a', 'A'), project: 'Y' }),
    ).toBe(false);
    expect(
      isCrossTeam(
        { team: { name: ' Core ' }, project: 'X' },
        { team: { name: 'core' }, project: 'Y' },
      ),
    ).toBe(false);
  });
  it('falls back to projects when no team is known, and differs when only one has a team', () => {
    expect(isCrossTeam({ project: 'X' }, { project: 'Y' })).toBe(true);
    expect(isCrossTeam({ project: 'X' }, { project: 'X' })).toBe(false);
    expect(isCrossTeam({ team: t('a', 'A'), project: 'X' }, { project: 'X' })).toBe(true);
  });
});

describe('alertKey', () => {
  it('is stable and distinguishes ETA and severity', () => {
    expect(alertKey('1', '2', '2026-12-20', 'high')).toBe('1:2:2026-12-20:high');
    expect(alertKey('1', '2', undefined, 'watch')).toBe('1:2:unknown:watch');
    expect(alertKey('1', '2', '2026-12-20', 'high')).toBe(alertKey('1', '2', '2026-12-20', 'high'));
    expect(alertKey('1', '2', '2026-12-21', 'high')).not.toBe(
      alertKey('1', '2', '2026-12-20', 'high'),
    );
  });
});
