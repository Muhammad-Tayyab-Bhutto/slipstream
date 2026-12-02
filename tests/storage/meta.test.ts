import { describe, expect, it } from 'vitest';
import { MetaRepo } from '../../src/storage';
import { clockedStorage } from './helpers';

describe('MetaRepo', () => {
  it('debounce: only the newest token proceeds', async () => {
    const { storage } = clockedStorage();
    const meta = new MetaRepo(storage);
    await meta.touchDebounce('10', 't1');
    await meta.touchDebounce('10', 't2');
    expect(await meta.isLatestDebounce('10', 't1')).toBe(false);
    expect(await meta.isLatestDebounce('10', 't2')).toBe(true);
    expect(await meta.isLatestDebounce('11', 'x')).toBe(true);
  });

  it('debounce tokens expire on their own', async () => {
    const c = clockedStorage();
    const meta = new MetaRepo(c.storage);
    await meta.touchDebounce('10', 't1');
    c.advance(601_000);
    expect(await meta.isLatestDebounce('10', 'old')).toBe(true);
  });

  it('locks are exclusive, releasable and expire', async () => {
    const c = clockedStorage();
    const meta = new MetaRepo(c.storage);
    expect(await meta.acquireLock('10', c.now())).toBe(true);
    expect(await meta.acquireLock('10', c.now())).toBe(false);
    await meta.releaseLock('10');
    expect(await meta.acquireLock('10', c.now())).toBe(true);
    c.advance(61_000);
    expect(await meta.acquireLock('10', c.now())).toBe(true);
  });

  it('team cache entries expire after 24 hours', async () => {
    const c = clockedStorage();
    const meta = new MetaRepo(c.storage);
    await meta.teamCache.set('t1', { name: 'Platform', fetchedAt: 1 });
    expect(await meta.teamCache.get('t1')).toMatchObject({ name: 'Platform' });
    c.advance(24 * 3600 * 1000 + 1000);
    expect(await meta.teamCache.get('t1')).toBeUndefined();
  });

  it('keeps one pending re-evaluation marker per dependent', async () => {
    const { storage } = clockedStorage();
    const meta = new MetaRepo(storage);
    expect(await meta.getReevalMarker('D1')).toBeUndefined();
    await meta.setReevalMarker('D1', 123);
    expect(await meta.getReevalMarker('D1')).toEqual({ firesAtMs: 123 });
    await meta.clearReevalMarker('D1');
    expect(await meta.getReevalMarker('D1')).toBeUndefined();
  });

  it('stores status, field ids, cursor and demo state without a TTL where needed', async () => {
    const c = clockedStorage();
    const meta = new MetaRepo(c.storage);
    await meta.fieldIds.set('', { sprintFieldId: 'customfield_10020' });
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
    expect(await meta.fieldIds.get()).toEqual({ sprintFieldId: 'customfield_10020' });
    expect((await meta.demo.get())?.slipStep).toBe('S1');
  });
});
