import { describe, expect, it } from 'vitest';
import { EdgeRepo, AlertRepo, StorageError, createRepos } from '../../src/storage';
import { createForgeStorage } from '../../src/storage/forge';
import { createFakeKvs, fakeSort, fakeWhere } from '../fixtures/fake-kvs';
import { edge } from './helpers';

function adapter() {
  const fake = createFakeKvs();
  return { ...fake, port: createForgeStorage(fake.kvs, fakeWhere, fakeSort) };
}

describe('Forge adapter: plain keys', () => {
  it('gets, sets, deletes; a missing key is undefined', async () => {
    const { port } = adapter();
    expect(await port.get({ key: 'a' })).toBeUndefined();
    expect(await port.set({ key: 'a' }, { v: 1 })).toBe(true);
    expect(await port.get({ key: 'a' })).toEqual({ v: 1 });
    await port.delete({ key: 'a' });
    await port.delete({ key: 'never-existed' });
    expect(await port.get({ key: 'a' })).toBeUndefined();
  });

  it('turns KEY_CONFLICT from FAIL_IF_EXISTS into false, without throwing', async () => {
    const { port } = adapter();
    expect(await port.set({ key: 'k' }, 1, { ifAbsent: true })).toBe(true);
    expect(await port.set({ key: 'k' }, 2, { ifAbsent: true })).toBe(false);
    expect(await port.get({ key: 'k' })).toBe(1);
    expect(await port.set({ key: 'k' }, 3)).toBe(true); // plain set overwrites
  });

  it('passes the policy and TTL the way @forge/kvs expects', async () => {
    const seen: unknown[] = [];
    const fake = createFakeKvs();
    const original = fake.kvs.set;
    fake.kvs.set = (k, v, o) => (seen.push(o), original(k, v, o));
    const port = createForgeStorage(fake.kvs, fakeWhere, fakeSort);
    await port.set({ key: 'k' }, 1, { ifAbsent: true, ttlSeconds: 90 });
    await port.set({ key: 'j' }, 1);
    expect(seen).toEqual([
      { ttl: { value: 90, unit: 'SECONDS' }, keyPolicy: 'FAIL_IF_EXISTS' },
      undefined,
    ]);
  });

  it('maps Forge error codes to StorageError codes', async () => {
    const { port } = adapter();
    await expect(port.set({ key: 'bad key/slash' }, 1)).rejects.toMatchObject({
      name: 'StorageError',
      code: 'KEY_INVALID',
    });
    await expect(port.set({ key: 'big' }, 'x'.repeat(250 * 1024))).rejects.toMatchObject({
      code: 'VALUE_TOO_LARGE',
    });
    const items = Array.from({ length: 26 }, (_, i) => ({ ref: { key: `k${i}` }, value: i }));
    await expect(port.batchSet(items)).rejects.toMatchObject({ code: 'BATCH_TOO_LARGE' });
    await expect(port.batchSet(items)).rejects.toBeInstanceOf(StorageError);
  });

  it('wraps unknown failures as UNAVAILABLE', async () => {
    const fake = createFakeKvs();
    fake.kvs.get = async () => {
      throw new Error('socket hang up');
    };
    const port = createForgeStorage(fake.kvs, fakeWhere, fakeSort);
    await expect(port.get({ key: 'a' })).rejects.toMatchObject({
      code: 'UNAVAILABLE',
      message: 'socket hang up',
    });
  });
});

describe('Forge adapter: batches', () => {
  it('batchGet returns found keys and treats KEY_NOT_FOUND as absent', async () => {
    const { port } = adapter();
    await port.set({ key: 'a' }, 1);
    const got = await port.batchGet<number>([{ key: 'a' }, { key: 'missing' }]);
    expect([...got]).toEqual([['a', 1]]);
  });

  it('batchGet surfaces other per-key failures instead of hiding them', async () => {
    const fake = createFakeKvs();
    fake.kvs.batchGet = async () => ({
      successfulKeys: [],
      failedKeys: [{ key: 'a', error: { code: 'INTERNAL', message: 'x' } }],
    });
    const port = createForgeStorage(fake.kvs, fakeWhere, fakeSort);
    await expect(port.batchGet([{ key: 'a' }])).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });

  it('batchDelete ignores keys that were already gone', async () => {
    const { port } = adapter();
    await port.set({ key: 'a' }, 1);
    expect(await port.batchDelete([{ key: 'a' }, { key: 'gone' }])).toEqual({ failed: [] });
    expect(await port.get({ key: 'a' })).toBeUndefined();
  });

  it('batchSet reports per-item failures with their entity', async () => {
    const { port } = adapter();
    const out = await port.batchSet([
      {
        ref: { key: 'ok', entity: 'slip' },
        value: {
          issueId: '1',
          issueKey: 'K-1',
          kind: 'later',
          severityRank: 1,
          affectedCount: 1,
          at: 1,
          bucket: 'all',
        },
      },
      { ref: { key: 'bad', entity: 'slip' }, value: { at: 1.5 } },
    ]);
    expect(out.failed).toHaveLength(1);
    expect(out.failed[0]).toMatchObject({ ref: { key: 'bad', entity: 'slip' } });
  });
});

describe('Forge adapter: entity queries', () => {
  it('translates index, partition, range, sort, limit and cursor', async () => {
    const { port } = adapter();
    for (let i = 1; i <= 5; i++) {
      await port.set(
        { key: `s${i}`, entity: 'slip' },
        {
          issueId: '1',
          issueKey: 'K-1',
          kind: 'later',
          severityRank: 1,
          affectedCount: 1,
          at: i * 100,
          bucket: 'all',
        },
      );
    }
    const q = { entity: 'slip', index: 'by-time', partition: ['all'] };
    const asc = await port.query<{ at: number }>({
      ...q,
      range: { op: 'gte', value: 200 },
      limit: 2,
    });
    expect(asc.items.map((i) => i.value.at)).toEqual([200, 300]);
    const next = await port.query<{ at: number }>({
      ...q,
      range: { op: 'gte', value: 200 },
      limit: 2,
      cursor: asc.nextCursor,
    });
    expect(next.items.map((i) => i.value.at)).toEqual([400, 500]);
    const desc = await port.query<{ at: number }>({ ...q, sort: 'DESC', limit: 1 });
    expect(desc.items[0]?.value.at).toBe(500);
    for (const [range, expected] of [
      [{ op: 'eq', value: 300 }, [300]],
      [{ op: 'lt', value: 200 }, [100]],
      [{ op: 'lte', value: 200 }, [100, 200]],
      [{ op: 'gt', value: 400 }, [500]],
      [{ op: 'between', from: 200, to: 300 }, [200, 300]],
    ] as const) {
      const r = await port.query<{ at: number }>({ ...q, range });
      expect(r.items.map((i) => i.value.at)).toEqual(expected);
    }
  });

  it('maps index errors to StorageError', async () => {
    const { port } = adapter();
    await expect(
      port.query({ entity: 'slip', index: 'nope', partition: ['all'] }),
    ).rejects.toBeInstanceOf(StorageError);
  });
});

describe('repositories over the Forge adapter', () => {
  it('runs the edge and alert flows end to end', async () => {
    const { port } = adapter();
    const edges = new EdgeRepo(port);
    await edges.upsertMany([
      edge('1', 'a', 'critical'),
      edge('1', 'b', 'high'),
      edge('2', 'c', 'no-eta'),
    ]);
    expect((await edges.queryAtRisk()).items.map((i) => i.value.severity)).toEqual([
      'critical',
      'high',
    ]);
    expect(await edges.countBySeverity()).toMatchObject({ critical: 1, high: 1, noEta: 1 });
    expect(await edges.deleteForIssue('1')).toBe(2);
    expect(await edges.deleteForIssue('1')).toBe(0);

    const alerts = new AlertRepo(port);
    const base = {
      dependentId: 'D',
      dependentKey: 'K-D',
      blockerId: 'B',
      blockerKey: 'K-B',
      severity: 'high' as const,
    };
    const [x, y] = await Promise.all([
      alerts.claim('B:D:2026-12-21:high', base, 1_800_000_000_000),
      alerts.claim('B:D:2026-12-21:high', base, 1_800_000_000_000),
    ]);
    expect([x.claimed, y.claimed].sort()).toEqual([false, true]);
    expect(createRepos(port).settings).toBeDefined();
  });
});
