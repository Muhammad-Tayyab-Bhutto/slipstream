import { describe, expect, it } from 'vitest';
import { EdgeRepo, edgeKey, isAccepted, mergeEdge } from '../../src/storage';
import { MemoryStorage } from '../fixtures/memory-storage';
import { edge } from './helpers';

const repo = () => {
  const storage = new MemoryStorage();
  return { storage, edges: new EdgeRepo(storage) };
};

describe('EdgeRepo basics', () => {
  it('upserts and reads an edge, deriving the rank from the severity', async () => {
    const { edges } = repo();
    await edges.upsert(edge('1', '2', 'high', { severityRank: 0 }));
    expect(await edges.get('1', '2')).toMatchObject({ severity: 'high', severityRank: 3 });
    expect(edgeKey('1', '2')).toBe('1:2');
  });

  it('strips undefined optional fields so Forge accepts the write', async () => {
    const { edges } = repo();
    await edges.upsert(edge('1', '2', 'none', { blockerTeam: undefined, acceptedEta: undefined }));
    expect(await edges.get('1', '2')).toBeDefined();
  });

  it('lists by blocker and by dependent across pages', async () => {
    const { edges } = repo();
    await edges.upsertMany(Array.from({ length: 130 }, (_, i) => edge('B', `D${i}`)));
    await edges.upsertMany([edge('X', 'D1')]);
    const byBlocker = await edges.listByBlocker('B');
    expect(byBlocker.items).toHaveLength(130);
    expect(byBlocker.truncated).toBe(false);
    expect((await edges.listByDependent('D1')).items.map((i) => i.value.blockerId).sort()).toEqual([
      'B',
      'X',
    ]);
    expect((await edges.listByBlocker('B', 50)).truncated).toBe(true);
  });

  it('batches upserts in chunks of 25', async () => {
    const { storage, edges } = repo();
    const failed = await edges.upsertMany(Array.from({ length: 60 }, (_, i) => edge('B', `D${i}`)));
    expect(failed).toEqual([]);
    expect(storage.stats.batchWrites).toBe(3);
    expect(await edges.upsertMany([])).toEqual([]);
  });

  it('deletes every edge touching an issue', async () => {
    const { edges } = repo();
    await edges.upsertMany([edge('A', 'B'), edge('B', 'C'), edge('C', 'D'), edge('X', 'A')]);
    expect(await edges.deleteForIssue('B')).toBe(2);
    expect((await edges.listByBlocker('A')).items).toEqual([]);
    expect(await edges.get('C', 'D')).toBeDefined();
    expect(await edges.get('X', 'A')).toBeDefined();
  });
});

describe('EdgeRepo risk queries', () => {
  async function seeded() {
    const { edges, storage } = repo();
    await edges.upsertMany([
      edge('1', 'a', 'critical'),
      edge('1', 'b', 'high'),
      edge('1', 'c', 'high'),
      edge('2', 'd', 'watch', { blockerProject: 'PAY', dependentProject: 'MOB' }),
      edge('3', 'e', 'no-eta'),
      edge('4', 'f', 'none'),
      edge('5', 'g', 'critical', { crossTeam: false }),
    ]);
    return { edges, storage };
  }

  it('returns cross-team at-risk edges worst first, excluding none and no-eta', async () => {
    const { edges } = await seeded();
    const page = await edges.queryAtRisk();
    expect(page.items.map((i) => i.value.severity)).toEqual(['critical', 'high', 'high', 'watch']);
  });

  it('pages and can include no-eta', async () => {
    const { edges } = await seeded();
    const p1 = await edges.queryAtRisk({ limit: 2 });
    const p2 = await edges.queryAtRisk({ limit: 2, cursor: p1.nextCursor });
    expect([...p1.items, ...p2.items]).toHaveLength(4);
    const withNoEta = await edges.queryAtRisk({ minRank: 1 });
    expect(withNoEta.items.map((i) => i.value.severity)).toContain('no-eta');
    expect((await edges.queryAtRisk({ sort: 'ASC' })).items[0]?.value.severity).toBe('watch');
  });

  it('queries same-team edges separately', async () => {
    const { edges } = await seeded();
    const same = await edges.queryAtRisk({ crossTeam: false });
    expect(same.items.map((i) => i.value.severity)).toEqual(['critical']);
  });

  it('queries by blocker or dependent project', async () => {
    const { edges } = await seeded();
    const byBlocker = await edges.queryByProject('PAY', 'blocker');
    expect(byBlocker.items.map((i) => i.value.dependentKey)).toEqual(['K-d']);
    const byDependent = await edges.queryByProject('MOB', 'dependent');
    expect(byDependent.items).toHaveLength(1);
    expect((await edges.queryByProject('PLAT', 'blocker')).items.length).toBeGreaterThan(2);
  });

  it('counts no-eta separately and never as watch', async () => {
    const { edges } = await seeded();
    expect(await edges.countBySeverity()).toEqual({
      critical: 1,
      high: 2,
      watch: 1,
      noEta: 1,
      truncated: false,
    });
    expect(await edges.countBySeverity(false)).toMatchObject({ critical: 1, noEta: 0 });
  });

  it('flags truncated counts when a cap is hit', async () => {
    const { edges } = repo();
    await edges.upsertMany(Array.from({ length: 30 }, (_, i) => edge('B', `D${i}`, 'watch')));
    const c = await edges.countBySeverity(true, 10);
    expect(c.watch).toBe(10);
    expect(c.truncated).toBe(true);
  });
});

describe('accepted risk', () => {
  it('accepts the current blocker ETA only for at-risk edges', async () => {
    const { edges } = repo();
    await edges.upsertMany([
      edge('1', 'a', 'high'),
      edge('1', 'b', 'no-eta'),
      edge('1', 'c', 'none'),
    ]);
    expect(await edges.acceptRisk('1', 'a')).toBe(true);
    expect(await edges.acceptRisk('1', 'b')).toBe(false);
    expect(await edges.acceptRisk('1', 'c')).toBe(false);
    expect(await edges.acceptRisk('1', 'missing')).toBe(false);
    const a = await edges.get('1', 'a');
    expect(a?.acceptedEta).toBe('2026-12-20');
    expect(a && isAccepted(a)).toBe(true);
  });

  it('survives re-evaluation while the ETA is unchanged and clears when it changes', async () => {
    const { edges } = repo();
    await edges.upsert(edge('1', 'a', 'high'));
    await edges.acceptRisk('1', 'a');
    await edges.upsert(edge('1', 'a', 'high', { evaluatedAt: 5 }));
    expect((await edges.get('1', 'a'))?.acceptedEta).toBe('2026-12-20');
    await edges.upsertMany([edge('1', 'a', 'critical', { blockerEta: '2026-12-27' })]);
    const after = await edges.get('1', 'a');
    expect(after?.acceptedEta).toBeUndefined();
    expect(after && isAccepted(after)).toBe(false);
  });

  it('mergeEdge keeps the last slip time unless a new one is given', () => {
    const existing = edge('1', 'a', 'high', { lastSlipAt: 100, acceptedEta: '2026-12-20' });
    expect(mergeEdge(existing, edge('1', 'a', 'high')).lastSlipAt).toBe(100);
    expect(mergeEdge(existing, edge('1', 'a', 'high', { lastSlipAt: 200 })).lastSlipAt).toBe(200);
  });

  it('clearAccepted removes the acceptance', async () => {
    const { edges } = repo();
    await edges.upsert(edge('1', 'a', 'high'));
    await edges.acceptRisk('1', 'a');
    await edges.clearAccepted('1', 'a');
    expect((await edges.get('1', 'a'))?.acceptedEta).toBeUndefined();
    await edges.clearAccepted('1', 'nope');
  });
});
