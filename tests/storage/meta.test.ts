import { describe, expect, it } from 'vitest';
import { MetaRepo } from '../../src/storage';
import { clockedStorage } from './helpers';

describe('MetaRepo (explicit expiry; the fake ignores TTL like live Forge does)', () => {
  it('debounce: only the newest token proceeds', async () => {
    const c = clockedStorage();
    const meta = new MetaRepo(c.storage);
    await meta.touchDebounce('10', 't1', c.now());
    await meta.touchDebounce('10', 't2', c.now());
    expect(await meta.isLatestDebounce('10', 't1', c.now())).toBe(false);
    expect(await meta.isLatestDebounce('10', 't2', c.now())).toBe(true);
    expect(await meta.isLatestDebounce('11', 'x', c.now())).toBe(true);
  });

  it('debounce tokens expire by their own timestamp, not by TTL', async () => {
    const c = clockedStorage();
    const meta = new MetaRepo(c.storage);
    await meta.touchDebounce('10', 't1', c.now());
    c.advance(601_000);
    // The row is still in storage (TTL is lazy), but it no longer counts.
    expect(c.storage.dump().some((r) => r.key === 'debounce:10')).toBe(true);
    expect(await meta.isLatestDebounce('10', 'old', c.now())).toBe(true);
  });

  it('locks are exclusive, releasable only by the holder, and expire on their own clock', async () => {
    const c = clockedStorage();
    const meta = new MetaRepo(c.storage);
    expect(await meta.acquireLock('10', c.now(), 'a')).toBe(true);
    expect(await meta.acquireLock('10', c.now(), 'b')).toBe(false);
    await meta.releaseLock('10', 'b'); // not the holder: no effect
    expect(await meta.acquireLock('10', c.now(), 'c')).toBe(false);
    await meta.releaseLock('10', 'a');
    expect(await meta.acquireLock('10', c.now(), 'b')).toBe(true);

    c.advance(61_000); // expired but the row is still stored
    expect(await meta.acquireLock('10', c.now(), 'd')).toBe(true);
    expect(await meta.acquireLock('10', c.now(), 'e')).toBe(false);
  });

  it('two takers racing for an expired lock: exactly one wins', async () => {
    const c = clockedStorage();
    const meta = new MetaRepo(c.storage);
    await meta.acquireLock('10', c.now(), 'old');
    c.advance(61_000);
    const results = await Promise.all([
      meta.acquireLock('10', c.now(), 'x'),
      meta.acquireLock('10', c.now(), 'y'),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('team cache entries expire after 24 hours by their own clock', async () => {
    const c = clockedStorage();
    const meta = new MetaRepo(c.storage);
    await meta.teamCache.set('t1', { name: 'Platform', fetchedAt: 1 }, c.now());
    expect(await meta.teamCache.get('t1', c.now())).toMatchObject({ name: 'Platform' });
    c.advance(24 * 3600 * 1000 + 1000);
    expect(await meta.teamCache.get('t1', c.now())).toBeUndefined();
  });

  it('keeps one pending re-evaluation marker per dependent and expires lost ones', async () => {
    const c = clockedStorage();
    const meta = new MetaRepo(c.storage);
    expect(await meta.getReevalMarker('D1', c.now())).toBeUndefined();
    await meta.setReevalMarker('D1', 123, c.now());
    expect(await meta.getReevalMarker('D1', c.now())).toEqual({ firesAtMs: 123 });
    await meta.clearReevalMarker('D1');
    expect(await meta.getReevalMarker('D1', c.now())).toBeUndefined();
    await meta.setReevalMarker('D1', 123, c.now());
    c.advance(2 * 3600 * 1000 + 1);
    expect(await meta.getReevalMarker('D1', c.now())).toBeUndefined();
  });

  it('stores field ids and demo state without expiry', async () => {
    const c = clockedStorage();
    const meta = new MetaRepo(c.storage);
    await meta.fieldIds.set('', { sprintFieldId: 'customfield_10020', timeZone: 'Etc/UTC' });
    await meta.demo.set('', {
      projectIds: ['1'],
      projectKeys: ['SLIPPLAT'],
      issueIds: [],
      sprintIds: [],
      versionIds: [],
      loadedAt: 1,
      slipStep: 'S1',
      status: 'ready',
    });
    c.advance(7 * 24 * 3600 * 1000);
    expect(await meta.fieldIds.get()).toEqual({
      sprintFieldId: 'customfield_10020',
      timeZone: 'Etc/UTC',
    });
    expect((await meta.demo.get())?.slipStep).toBe('S1');
  });
});
