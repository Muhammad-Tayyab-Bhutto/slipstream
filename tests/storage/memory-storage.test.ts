import { describe, expect, it } from 'vitest';
import { MAX_BATCH, StorageError } from '../../src/storage';
import { MemoryStorage } from '../fixtures/memory-storage';
import { clockedStorage } from './helpers';

const slipRow = (at: number, extra: Record<string, unknown> = {}) => ({
  issueId: '1',
  issueKey: 'K-1',
  kind: 'later',
  severityRank: 3,
  affectedCount: 1,
  at,
  bucket: 'all',
  ...extra,
});

describe('MemoryStorage mirrors Forge rules', () => {
  it('stores, reads copies and deletes', async () => {
    const s = new MemoryStorage();
    const value = { a: [1] };
    await s.set({ key: 'k' }, value);
    value.a.push(2);
    expect(await s.get({ key: 'k' })).toEqual({ a: [1] });
    await s.delete({ key: 'k' });
    expect(await s.get({ key: 'k' })).toBeUndefined();
  });

  it('rejects bad keys and oversize values', async () => {
    const s = new MemoryStorage();
    await expect(s.set({ key: '' }, 1)).rejects.toMatchObject({ code: 'KEY_INVALID' });
    await expect(s.set({ key: 'a b/c' }, 1)).rejects.toMatchObject({ code: 'KEY_INVALID' });
    await expect(s.set({ key: 'x'.repeat(501) }, 1)).rejects.toMatchObject({ code: 'KEY_INVALID' });
    await expect(s.set({ key: 'big' }, 'x'.repeat(250 * 1024))).rejects.toMatchObject({
      code: 'VALUE_TOO_LARGE',
    });
    await expect(s.set({ key: 'a:b-c.d_e#1' }, 1)).resolves.toBe(true);
  });

  it('honours FAIL_IF_EXISTS', async () => {
    const s = new MemoryStorage();
    expect(await s.set({ key: 'k' }, 1, { ifAbsent: true })).toBe(true);
    expect(await s.set({ key: 'k' }, 2, { ifAbsent: true })).toBe(false);
    expect(await s.get({ key: 'k' })).toBe(1);
  });

  it('ignores TTL by default, because Forge TTL is lazy (verified live), and can model a strict store', async () => {
    const lazy = clockedStorage();
    await lazy.storage.set({ key: 'k' }, 1, { ttlSeconds: 5 });
    lazy.advance(60_000);
    expect(await lazy.storage.get({ key: 'k' })).toBe(1);

    let t = 0;
    const strict = new MemoryStorage({ now: () => t, honourTtl: true });
    await strict.set({ key: 'k' }, 1, { ttlSeconds: 5 });
    t = 6000;
    expect(await strict.get({ key: 'k' })).toBeUndefined();
    expect(await strict.set({ key: 'k' }, 3, { ifAbsent: true })).toBe(true);
  });

  it('limits batches to 25 items', async () => {
    const s = new MemoryStorage();
    const items = Array.from({ length: MAX_BATCH + 1 }, (_, i) => ({
      ref: { key: `k${i}` },
      value: i,
    }));
    await expect(s.batchSet(items)).rejects.toBeInstanceOf(StorageError);
    expect((await s.batchSet(items.slice(0, MAX_BATCH))).failed).toEqual([]);
  });

  it('enforces strict entity attribute types', async () => {
    const s = new MemoryStorage();
    const ref = { key: 's1', entity: 'slip' };
    await expect(s.set(ref, slipRow(1_800_000_000))).resolves.toBe(true);
    await expect(s.set(ref, slipRow(1_800_000_000_000))).rejects.toMatchObject({ code: 'SCHEMA' }); // epoch ms is not a 32-bit int
    await expect(s.set(ref, slipRow(1.5))).rejects.toMatchObject({ code: 'SCHEMA' });
    await expect(s.set(ref, slipRow(1, { fromEta: null }))).rejects.toMatchObject({
      code: 'SCHEMA',
    });
    await expect(s.set(ref, slipRow(1, { fromEta: undefined }))).rejects.toMatchObject({
      code: 'SCHEMA',
    });
    await expect(s.set(ref, slipRow(1, { fromEta: '' }))).rejects.toMatchObject({ code: 'SCHEMA' });
    await expect(s.set(ref, slipRow(1, { nope: 'x' }))).rejects.toMatchObject({ code: 'SCHEMA' });
    await expect(s.set({ key: 'x', entity: 'ghost' }, {})).rejects.toMatchObject({
      code: 'SCHEMA',
    });
  });

  it('reports per-item failures from batchSet', async () => {
    const s = new MemoryStorage();
    const out = await s.batchSet([
      { ref: { key: 'ok', entity: 'slip' }, value: slipRow(1) },
      { ref: { key: 'bad', entity: 'slip' }, value: slipRow(1.5) },
    ]);
    expect(out.failed.map((f) => f.ref.key)).toEqual(['bad']);
  });
});

describe('MemoryStorage index queries', () => {
  async function seeded() {
    const s = new MemoryStorage();
    for (let i = 1; i <= 5; i++) await s.set({ key: `s${i}`, entity: 'slip' }, slipRow(i * 100));
    await s.set({ key: 'other', entity: 'slip' }, slipRow(250, { issueId: '2', bucket: 'other' }));
    return s;
  }
  const q = { entity: 'slip', index: 'by-time', partition: ['all'] };

  it('filters by partition and sorts by the range attribute', async () => {
    const s = await seeded();
    const asc = await s.query<{ at: number }>(q);
    expect(asc.items.map((i) => i.value.at)).toEqual([100, 200, 300, 400, 500]);
    const desc = await s.query<{ at: number }>({ ...q, sort: 'DESC' });
    expect(desc.items.map((i) => i.value.at)).toEqual([500, 400, 300, 200, 100]);
  });

  it.each([
    [{ op: 'eq', value: 300 }, [300]],
    [{ op: 'lt', value: 300 }, [100, 200]],
    [{ op: 'lte', value: 300 }, [100, 200, 300]],
    [{ op: 'gt', value: 300 }, [400, 500]],
    [{ op: 'gte', value: 300 }, [300, 400, 500]],
    [{ op: 'between', from: 200, to: 400 }, [200, 300, 400]],
  ] as const)('range %j', async (range, expected) => {
    const s = await seeded();
    const r = await s.query<{ at: number }>({ ...q, range });
    expect(r.items.map((i) => i.value.at)).toEqual(expected);
  });

  it('pages with a cursor', async () => {
    const s = await seeded();
    const p1 = await s.query<{ at: number }>({ ...q, limit: 2 });
    expect(p1.items).toHaveLength(2);
    const p2 = await s.query<{ at: number }>({ ...q, limit: 2, cursor: p1.nextCursor });
    const p3 = await s.query<{ at: number }>({ ...q, limit: 2, cursor: p2.nextCursor });
    expect([...p1.items, ...p2.items, ...p3.items].map((i) => i.value.at)).toEqual([
      100, 200, 300, 400, 500,
    ]);
    expect(p3.nextCursor).toBeUndefined();
    await expect(s.query({ ...q, cursor: 'garbage' })).rejects.toMatchObject({ code: 'CURSOR' });
  });

  it('rejects queries that do not match the index definition', async () => {
    const s = await seeded();
    await expect(s.query({ ...q, index: 'nope' })).rejects.toMatchObject({ code: 'INDEX' });
    await expect(s.query({ ...q, partition: [] })).rejects.toMatchObject({ code: 'INDEX' });
    await expect(
      s.query({
        entity: 'snapshot',
        index: 'by-project',
        partition: ['P'],
        range: { op: 'eq', value: 1 },
      }),
    ).rejects.toMatchObject({ code: 'INDEX' });
  });

  it('ignores expired rows when TTL is honoured', async () => {
    let t = 0;
    const s = new MemoryStorage({ now: () => t, honourTtl: true });
    await s.set({ key: 's1', entity: 'slip' }, slipRow(5), { ttlSeconds: 10 });
    t = 11_000;
    expect((await s.query({ ...q })).items).toEqual([]);
  });
});
