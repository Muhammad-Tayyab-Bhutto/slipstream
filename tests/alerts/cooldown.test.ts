import { describe, expect, it } from 'vitest';
import {
  LOST_EVENT_GRACE_MS,
  MAX_EVENT_DELAY_SECONDS,
  cooldownEndsAtMs,
  isCoolingDown,
  needsScheduling,
  planReevaluation,
} from '../../src/alerts/cooldown';

const T0 = 1_800_000_000_000;

describe('cooldown helpers', () => {
  it('computes the end and whether we are inside the cooldown', () => {
    expect(cooldownEndsAtMs(T0, 15)).toBe(T0 + 900_000);
    expect(isCoolingDown(T0 + 899_999, T0, 15)).toBe(true);
    expect(isCoolingDown(T0 + 900_000, T0, 15)).toBe(false);
    expect(isCoolingDown(T0, undefined, 15)).toBe(false);
    expect(isCoolingDown(T0 + 1, T0, 0)).toBe(false);
  });

  it('uses the platform maximum of 15 minutes', () => {
    expect(MAX_EVENT_DELAY_SECONDS).toBe(900);
  });

  it('schedules remaining time plus slack when it fits in one hop', () => {
    const plan = planReevaluation(T0 + 300_000, T0 + 900_000); // 10 minutes left
    expect(plan).toEqual({ delaySeconds: 605, final: true, firesAtMs: T0 + 300_000 + 605_000 });
  });

  it('caps the delay at 900 s and says another hop follows', () => {
    // A full 15 minute cooldown just started: 900 s + 5 s slack does not fit, so one extra short hop.
    const plan = planReevaluation(T0, T0 + 900_000);
    expect(plan.delaySeconds).toBe(900);
    expect(plan.final).toBe(false);
    const long = planReevaluation(T0, T0 + 60 * 60_000);
    expect(long).toMatchObject({ delaySeconds: 900, final: false });
  });

  it('never returns a delay below 1 second', () => {
    expect(planReevaluation(T0 + 10_000, T0).delaySeconds).toBe(5);
    expect(planReevaluation(T0, T0).delaySeconds).toBeGreaterThanOrEqual(1);
  });

  it('allows one pending re-evaluation per dependent and recovers from a lost one', () => {
    expect(needsScheduling(undefined, T0)).toBe(true);
    expect(needsScheduling({ firesAtMs: T0 + 60_000 }, T0)).toBe(false);
    expect(needsScheduling({ firesAtMs: T0 - 1000 }, T0)).toBe(false);
    expect(needsScheduling({ firesAtMs: T0 - LOST_EVENT_GRACE_MS - 1 }, T0)).toBe(true);
  });
});
