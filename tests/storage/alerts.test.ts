import { describe, expect, it } from 'vitest';
import { buildCarryOver, formatCarryOver } from '../../src/alerts/carryover';
import { AlertRepo, CLAIM_STALE_SECONDS, MAX_ALERT_ATTEMPTS } from '../../src/storage';
import type { AlertBase } from '../../src/storage';
import { MemoryStorage } from '../fixtures/memory-storage';
import { T0 } from './helpers';

const base: AlertBase = {
  dependentId: 'D1',
  dependentKey: 'PAY-1',
  blockerId: 'B1',
  blockerKey: 'PLAT-1',
  severity: 'high',
};
const KEY = 'B1:D1:2026-12-21:high';
const setup = () => {
  const storage = new MemoryStorage();
  return { storage, alerts: new AlertRepo(storage) };
};

describe('AlertRepo.claim', () => {
  it('lets exactly one of two concurrent claimers post', async () => {
    const { alerts } = setup();
    const [a, b] = await Promise.all([alerts.claim(KEY, base, T0), alerts.claim(KEY, base, T0)]);
    expect([a.claimed, b.claimed].sort()).toEqual([false, true]);
    expect(a.claimed ? b : a).toMatchObject({ reason: 'in-progress' });
  });

  it('records sent and refuses to post the same key again', async () => {
    const { alerts } = setup();
    await alerts.claim(KEY, base, T0);
    await alerts.markSent(KEY, '10001', T0 + 1000);
    expect(await alerts.claim(KEY, base, T0 + 5000)).toMatchObject({
      claimed: false,
      reason: 'already-sent',
    });
    expect(await alerts.get(KEY)).toMatchObject({
      outcome: 'sent',
      commentId: '10001',
      sentAt: Math.floor((T0 + 1000) / 1000),
    });
  });

  it('takes over an abandoned pending claim after the stale period', async () => {
    const { alerts } = setup();
    await alerts.claim(KEY, base, T0);
    const soon = await alerts.claim(KEY, base, T0 + (CLAIM_STALE_SECONDS - 1) * 1000);
    expect(soon.claimed).toBe(false);
    const later = await alerts.claim(KEY, base, T0 + (CLAIM_STALE_SECONDS + 1) * 1000);
    expect(later).toMatchObject({ claimed: true, record: { attempts: 2 } });
  });

  it('retries failed posts a bounded number of times', async () => {
    const { alerts } = setup();
    let now = T0;
    for (let i = 1; i <= MAX_ALERT_ATTEMPTS; i++) {
      const c = await alerts.claim(KEY, base, now);
      expect(c.claimed).toBe(true);
      await alerts.markFailed(KEY, 'permission denied', now);
      now += 1000;
    }
    expect(await alerts.claim(KEY, base, now)).toMatchObject({ claimed: false, reason: 'gave-up' });
  });

  it('treats severity and accepted-risk suppressions as final, cooldown and resolved as claimable', async () => {
    const { alerts } = setup();
    await alerts.markSuppressed('k1', base, 'suppressed:severity', T0);
    await alerts.markSuppressed('k2', base, 'suppressed:accepted', T0);
    await alerts.markSuppressed('k3', base, 'suppressed:cooldown', T0, { summary: 'x' });
    expect(await alerts.claim('k1', base, T0)).toMatchObject({
      claimed: false,
      reason: 'suppressed',
    });
    expect(await alerts.claim('k2', base, T0)).toMatchObject({
      claimed: false,
      reason: 'suppressed',
    });
    expect((await alerts.claim('k3', base, T0)).claimed).toBe(true);
    await alerts.markSuppressed('k4', base, 'suppressed:cooldown', T0);
    await alerts.markResolved(['k4'], T0);
    expect((await alerts.claim('k4', base, T0)).claimed).toBe(true);
  });

  it('never downgrades a sent alert', async () => {
    const { alerts } = setup();
    await alerts.claim(KEY, base, T0);
    await alerts.markSent(KEY, 'c1', T0);
    await alerts.markSuppressed(KEY, base, 'suppressed:cooldown', T0 + 1);
    await alerts.markFailed(KEY, 'late', T0 + 2);
    await alerts.markResolved([KEY], T0 + 3);
    expect((await alerts.get(KEY))?.outcome).toBe('sent');
  });
});

describe('cooldown carry-over flow', () => {
  it('stores suppressed changes and finds them for the next alert', async () => {
    const { alerts } = setup();
    expect(await alerts.lastSentAt('D1')).toBeUndefined();
    await alerts.claim('k0', base, T0);
    await alerts.markSent('k0', 'c0', T0);
    expect(await alerts.lastSentAt('D1')).toBe(Math.floor(T0 / 1000));

    await alerts.markSuppressed('k1', base, 'suppressed:cooldown', T0 + 60_000, {
      summary: 'PLAT-2: 2026-12-18 to 2026-12-21, High',
    });
    await alerts.markSuppressed(
      'k2',
      { ...base, dependentId: 'D2' },
      'suppressed:cooldown',
      T0 + 61_000,
      { summary: 'other dependent' },
    );
    const pending = await alerts.pendingCooldown('D1');
    expect(pending.map((p) => p.key)).toEqual(['k1']);
    expect(await alerts.dependentsWithPendingCooldown()).toEqual(
      expect.arrayContaining(['D1', 'D2']),
    );

    await alerts.markIncluded(['k1'], T0 + 900_000);
    expect(await alerts.pendingCooldown('D1')).toEqual([]);
    expect(await alerts.dependentsWithPendingCooldown()).toEqual(['D2']);
  });

  it('truncates long summaries and keeps the summary when a row is re-suppressed', async () => {
    const { alerts } = setup();
    await alerts.markSuppressed('k1', base, 'suppressed:cooldown', T0, {
      summary: 'x'.repeat(500),
    });
    expect((await alerts.get('k1'))?.summary).toHaveLength(200);
    await alerts.markSuppressed('k1', base, 'suppressed:cooldown', T0 + 1);
    expect((await alerts.get('k1'))?.summary).toHaveLength(200);
  });

  it('lists recent alerts newest first and prunes old ones', async () => {
    const { alerts } = setup();
    for (let i = 0; i < 3; i++)
      await alerts.markSuppressed(`k${i}`, base, 'suppressed:severity', T0 + i * 10_000);
    const recent = await alerts.listRecent(10);
    expect(recent.items.map((r) => r.key)).toEqual(['k2', 'k1', 'k0']);
    expect(await alerts.prune(Math.floor((T0 + 15_000) / 1000))).toBe(2);
    expect((await alerts.listRecent(10)).items.map((r) => r.key)).toEqual(['k2']);
  });

  it('clears the alert state of dependents for the demo rewind', async () => {
    const { alerts } = setup();
    await alerts.markSuppressed('k1', base, 'suppressed:severity', T0);
    await alerts.markSuppressed('k2', { ...base, dependentId: 'D2' }, 'suppressed:severity', T0);
    expect(await alerts.clearForDependents(['D1'])).toBe(1);
    expect(await alerts.get('k1')).toBeUndefined();
    expect(await alerts.get('k2')).toBeDefined();
  });
});

describe('buildCarryOver', () => {
  const rows = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ key: `k${i}`, summary: `change ${i}`, at: i }));

  it('lists newest first, capped at 5 with "and N more"', () => {
    const c = buildCarryOver(rows(8));
    expect(c.lines).toEqual(['change 7', 'change 6', 'change 5', 'change 4', 'change 3']);
    expect(c.more).toBe(3);
    expect(formatCarryOver(c)).toBe(
      [
        'Also changed since last alert:',
        '- change 7',
        '- change 6',
        '- change 5',
        '- change 4',
        '- change 3',
        '- and 3 more',
      ].join('\n'),
    );
  });

  it('excludes the alert being posted and rows without a summary', () => {
    const c = buildCarryOver(
      [...rows(3), { key: 'blank', summary: '  ', at: 99 }, { key: 'none', at: 98 }],
      { excludeKeys: ['k2'] },
    );
    expect(c.lines).toEqual(['change 1', 'change 0']);
    expect(c.more).toBe(0);
  });

  it('produces nothing when there is nothing to show', () => {
    expect(formatCarryOver(buildCarryOver([]))).toBe('');
    expect(buildCarryOver(rows(2), { max: 1 })).toEqual({ lines: ['change 1'], more: 1 });
  });
});
