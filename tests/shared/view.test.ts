import { describe, expect, it } from 'vitest';
import {
  SEVERITY_BADGE,
  etaText,
  explainRow,
  marginText,
  noEtaHint,
  severityOrder,
  slipText,
  worstOf,
} from '../../src/shared/view';

describe('view helpers', () => {
  it('every severity has a text label and a colour', () => {
    for (const [name, badge] of Object.entries(SEVERITY_BADGE)) {
      expect(badge.label.length, name).toBeGreaterThan(2);
      expect(badge.appearance).toBeTruthy();
    }
    expect(SEVERITY_BADGE['no-eta']).toMatchObject({ label: 'No ETA', appearance: 'default' });
    expect(new Set(Object.values(SEVERITY_BADGE).map((b) => b.label)).size).toBe(5);
  });

  it('orders severities with no-eta between none and watch', () => {
    expect(severityOrder.critical).toBeGreaterThan(severityOrder.high);
    expect(severityOrder.watch).toBeGreaterThan(severityOrder['no-eta']);
    expect(severityOrder['no-eta']).toBeGreaterThan(severityOrder.none);
    expect(worstOf('watch', 'high')).toBe('high');
    expect(worstOf('none', 'no-eta')).toBe('no-eta');
  });

  it('writes slips, dates and margins as plain text', () => {
    expect(slipText({ from: '2026-12-17', to: '2026-12-31' })).toBe(
      'slipped from 2026-12-17 to 2026-12-31',
    );
    expect(slipText({ to: '2026-12-31' })).toBe('slipped from no date to 2026-12-31');
    expect(slipText(undefined)).toBeUndefined();
    expect(etaText('2026-12-31', 'SLIPPLAT-1')).toBe('2026-12-31 (projected ETA via SLIPPLAT-1)');
    expect(etaText(undefined)).toBe('no date');
    expect(marginText(0)).toBe('0 days of margin');
    expect(marginText(1)).toBe('1 day of margin');
    expect(marginText(-1)).toBe('1 day late');
    expect(marginText(-5)).toBe('5 days late');
    expect(marginText(undefined)).toBeUndefined();
  });

  it('names the issue to fix for No ETA', () => {
    expect(noEtaHint('SLIPPLAT-3')).toContain('SLIPPLAT-3');
    expect(noEtaHint(undefined)).toContain('Add a sprint');
  });

  it('explains each severity from the numbers', () => {
    const base = {
      blockerKey: 'B-1',
      dependentKey: 'D-1',
      blockerEta: '2026-12-31',
      dependentEta: '2026-12-24',
      release: '2026-12-28',
    };
    expect(
      explainRow({ ...base, severity: 'critical', slip: { from: '2026-12-17', to: '2026-12-31' } }),
    ).toMatch(/after D-1's release date 2026-12-28 \(slipped from 2026-12-17 to 2026-12-31\)/);
    expect(explainRow({ ...base, severity: 'high' })).toContain('will be late');
    expect(explainRow({ ...base, severity: 'watch', marginDays: 0 })).toContain('0 days of margin');
    expect(explainRow({ ...base, severity: 'no-eta', missingEtaKey: 'D-1' })).toContain(
      'Set a sprint, due date or version on D-1',
    );
    expect(explainRow({ ...base, severity: 'none' })).toContain('on track');
    expect(explainRow({ ...base, severity: 'high', projectedVia: 'A-1' })).toContain(
      'projected ETA via A-1',
    );
  });
});
