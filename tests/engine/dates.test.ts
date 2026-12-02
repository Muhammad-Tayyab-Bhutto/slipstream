import { describe, expect, it } from 'vitest';
import { addDays, compareDates, daysBetween, laterOf, toDateOnly } from '../../src/engine';

describe('dates', () => {
  it('normalises dates and datetimes as written', () => {
    expect(toDateOnly('2026-12-17')).toBe('2026-12-17');
    expect(toDateOnly('2026-12-17T23:00:00.000-05:00')).toBe('2026-12-17');
  });
  it('rejects invalid input', () => {
    expect(toDateOnly('2026-13-01')).toBeUndefined();
    expect(toDateOnly('2026-02-30')).toBeUndefined();
    expect(toDateOnly('soon')).toBeUndefined();
    expect(toDateOnly('')).toBeUndefined();
    expect(toDateOnly(undefined)).toBeUndefined();
    expect(toDateOnly(null)).toBeUndefined();
  });
  it('does arithmetic across month and year ends', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(daysBetween('2026-12-30', '2027-01-02')).toBe(3);
    expect(daysBetween('2027-01-02', '2026-12-30')).toBe(-3);
    expect(compareDates('2026-12-01', '2026-12-02')).toBeLessThan(0);
    expect(laterOf('2026-12-01', '2026-12-02')).toBe('2026-12-02');
  });
});
