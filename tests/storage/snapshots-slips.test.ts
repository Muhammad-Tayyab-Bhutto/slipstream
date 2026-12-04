import { describe, expect, it } from 'vitest';
import {
  SlipRepo,
  SnapshotRepo,
  buildTimeline,
  slipKey,
  toEngineSnapshot,
  toRecord,
  toSlipRecord,
} from '../../src/storage';
import type { SlipRecord } from '../../src/storage';
import { MemoryStorage } from '../fixtures/memory-storage';
import { T0 } from './helpers';

const snap = {
  issueId: '10',
  key: 'PLAT-1',
  eta: undefined,
  etaSource: 'unknown' as const,
  statusCategory: 'indeterminate' as const,
  dueDate: undefined,
  sprintIds: [3],
  versionIds: [],
};

describe('SnapshotRepo', () => {
  it('round-trips the engine snapshot and omits undefined fields', async () => {
    const repo = new SnapshotRepo(new MemoryStorage());
    const rec = toRecord(snap, {
      project: 'PLAT',
      issueUpdatedAt: '2026-12-09T10:00:00.000Z',
      nowMs: T0,
    });
    await repo.put('10', rec);
    const stored = await repo.get('10');
    expect(stored).toMatchObject({ project: 'PLAT', checkedAt: Math.floor(T0 / 1000) });
    expect(toEngineSnapshot('10', stored as never)).toEqual({
      ...snap,
      eta: undefined,
      dueDate: undefined,
    });
    expect(stored && 'eta' in stored).toBe(false);
  });

  it('stores the team and lists a project in pages', async () => {
    const repo = new SnapshotRepo(new MemoryStorage());
    for (let i = 0; i < 7; i++) {
      const team =
        i === 0 ? { id: 't1', name: 'Platform', source: 'jira-field' as const } : undefined;
      await repo.put(
        `${i}`,
        toRecord(
          { ...snap, issueId: `${i}` },
          { project: 'PLAT', issueUpdatedAt: 'x', nowMs: T0, team },
        ),
      );
    }
    await repo.put('other', toRecord(snap, { project: 'PAY', issueUpdatedAt: 'x', nowMs: T0 }));
    const p1 = await repo.listByProject('PLAT', 5);
    expect(p1.items).toHaveLength(5);
    const p2 = await repo.listByProject('PLAT', 5, p1.nextCursor);
    expect(p2.items).toHaveLength(2);
    expect((await repo.allForProject('PLAT')).items).toHaveLength(7);
    expect((await repo.get('0'))?.teamName).toBe('Platform');
    await repo.delete('0');
    await repo.deleteMany(['1', '2']);
    expect((await repo.allForProject('PLAT')).items).toHaveLength(4);
  });
});

const slip = (at: number, rank = 3): SlipRecord => ({
  issueId: '10',
  issueKey: 'PLAT-1',
  kind: 'later',
  fields: ['sprint'],
  maxSeverity: 'high',
  severityRank: rank,
  affectedCount: 2,
  at,
  bucket: 'all',
});

describe('SlipRepo', () => {
  it('converts an engine slip to a record with epoch seconds', () => {
    const { key, record } = toSlipRecord(
      {
        issueId: '10',
        key: 'PLAT-1',
        kind: 'later',
        fromEta: '2026-12-17',
        toEta: '2026-12-31',
        fields: ['sprint'],
      },
      { nowMs: T0, maxSeverity: 'critical', affectedCount: 3 },
    );
    expect(key).toBe(slipKey('10', '2026-12-31', 'later', Math.floor(T0 / 1000)));
    expect(record).toMatchObject({
      severityRank: 4,
      at: Math.floor(T0 / 1000),
      bucket: 'all',
      affectedCount: 3,
    });
  });

  it('is idempotent per key and lists newest first', async () => {
    const repo = new SlipRepo(new MemoryStorage());
    expect(await repo.record('a', slip(100))).toBe(true);
    expect(await repo.record('a', slip(100))).toBe(false);
    await repo.record('b', slip(300));
    await repo.record('c', slip(200));
    const rows = await repo.listSince(150);
    expect(rows.items.map((i) => i.value.at)).toEqual([300, 200]);
    expect((await repo.latestForIssue('10'))?.at).toBe(300);
    expect(await repo.latestForIssue('nope')).toBeUndefined();
  });

  it('builds a zero-filled 14 day timeline', async () => {
    const now = Math.floor(Date.parse('2026-12-14T12:00:00Z') / 1000);
    const day = (d: number, h = 9) =>
      Math.floor(
        Date.parse(`2026-12-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00Z`) /
          1000,
      );
    const repo = new SlipRepo(new MemoryStorage());
    await repo.record('1', slip(day(14)));
    await repo.record('2', slip(day(14, 10), 1)); // no-eta rank: counted, not at risk
    await repo.record('3', slip(day(10)));
    await repo.record('4', slip(day(1))); // outside the window
    const { days, truncated } = await repo.timeline(now, 14);
    expect(days).toHaveLength(14);
    expect(days[0]?.day).toBe('2026-12-01');
    expect(days[13]).toEqual({ day: '2026-12-14', count: 2, atRisk: 1 });
    expect(days.find((d) => d.day === '2026-12-10')?.count).toBe(1);
    expect(days.reduce((n, d) => n + d.count, 0)).toBe(4); // day 1 is the first day of the window
    expect(truncated).toBe(false);
  });

  it('buildTimeline ignores rows outside the window', () => {
    const now = Math.floor(Date.parse('2026-12-14T12:00:00Z') / 1000);
    const out = buildTimeline([{ at: 1, severityRank: 4 }], now, 3);
    expect(out.map((d) => d.count)).toEqual([0, 0, 0]);
  });

  it('prunes old slips only', async () => {
    const repo = new SlipRepo(new MemoryStorage());
    for (const at of [10, 20, 30]) await repo.record(`k${at}`, slip(at));
    expect(await repo.prune(25)).toBe(2);
    expect((await repo.listSince(0)).items.map((i) => i.value.at)).toEqual([30]);
  });
  it('prunes more than one storage page (Forge allows 100 rows per page)', async () => {
    const repo = new SlipRepo(new MemoryStorage());
    for (let at = 1; at <= 250; at++) await repo.record(`k${at}`, slip(at));
    expect(await repo.prune(1000)).toBe(200);
    expect(await repo.prune(1000)).toBe(50);
  });
});
