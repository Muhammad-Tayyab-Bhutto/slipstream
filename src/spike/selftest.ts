import { createForgeStorage } from '../storage/forge';
import { createRepos } from '../storage';
import type { EdgeRecord } from '../storage';
import { severityRank } from '../engine';
import type { Severity } from '../engine';
import { log } from './log';

type Check = { name: string; ok: boolean; detail?: unknown };

/** Runs the repositories against REAL Forge storage (entities, indexes, FAIL_IF_EXISTS, cursors) and cleans up. */
export async function storageSelfTest(): Promise<void> {
  const port = createForgeStorage();
  const repos = createRepos(port);
  const checks: Check[] = [];
  const check = async (
    name: string,
    fn: () => Promise<unknown>,
    expect?: (v: unknown) => boolean,
  ) => {
    const started = Date.now();
    try {
      const value = await fn();
      const ok = expect ? expect(value) : true;
      checks.push({ name, ok, detail: ok ? `${Date.now() - started}ms` : value });
    } catch (e) {
      checks.push({
        name,
        ok: false,
        detail: {
          threw: String((e as Error)?.message).slice(0, 200),
          code: (e as { code?: string })?.code,
        },
      });
    }
  };

  const run = `st${Date.now()}`;
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const mk = (
    b: string,
    d: string,
    severity: Severity,
    extra: Partial<EdgeRecord> = {},
  ): EdgeRecord => ({
    blockerId: `${run}-${b}`,
    dependentId: `${run}-${d}`,
    blockerKey: `K-${b}`,
    dependentKey: `K-${d}`,
    blockerProject: `${run.toUpperCase()}`,
    dependentProject: 'SLIPZ',
    severity,
    severityRank: severityRank(severity),
    blockerEta: '2026-12-20',
    dependentEta: '2026-12-18',
    restricted: false,
    crossTeam: true,
    evaluatedAt: nowSec,
    ...extra,
  });

  // plain keys
  const k = `selftest:${run}`;
  await check(
    'plain set',
    () => port.set({ key: k }, { v: 1 }),
    (v) => v === true,
  );
  await check(
    'plain ifAbsent conflict returns false',
    () => port.set({ key: k }, { v: 2 }, { ifAbsent: true }),
    (v) => v === false,
  );
  await check(
    'plain value unchanged',
    () => port.get<{ v: number }>({ key: k }),
    (v) => (v as { v: number })?.v === 1,
  );

  // entity FAIL_IF_EXISTS
  const slipKey = `${run}:unknown:later:${nowSec}`;
  const slip = {
    issueId: run,
    issueKey: 'K-1',
    kind: 'later',
    severityRank: 3,
    affectedCount: 1,
    at: nowSec,
    bucket: 'all',
    fields: ['sprint'],
  };
  await check(
    'entity ifAbsent first write',
    () => repos.slips.record(slipKey, slip as never),
    (v) => v === true,
  );
  await check(
    'entity ifAbsent conflict returns false',
    () => repos.slips.record(slipKey, slip as never),
    (v) => v === false,
  );

  // edges
  const edges = [
    mk('a', 'x', 'critical'),
    mk('a', 'y', 'high'),
    mk('b', 'z', 'watch'),
    mk('c', 'w', 'no-eta'),
    mk('d', 'v', 'none'),
  ];
  await check(
    'edge upsertMany',
    () => repos.edges.upsertMany(edges),
    (v) => (v as string[]).length === 0,
  );
  await check(
    'edge get',
    () => repos.edges.get(edges[0]!.blockerId, edges[0]!.dependentId),
    (v) => (v as EdgeRecord)?.severity === 'critical',
  );
  await check(
    'listByBlocker (simple range index)',
    () => repos.edges.listByBlocker(`${run}-a`),
    (v) => (v as { items: unknown[] }).items.length === 2,
  );
  await check(
    'listByDependent',
    () => repos.edges.listByDependent(`${run}-z`),
    (v) => (v as { items: unknown[] }).items.length === 1,
  );
  await check(
    'queryByProject (partition + range, worst first)',
    () => repos.edges.queryByProject(run.toUpperCase(), 'blocker'),
    (v) =>
      JSON.stringify(
        (v as { items: { value: EdgeRecord }[] }).items.map((i) => i.value.severity),
      ) === '["critical","high","watch"]',
  );
  await check(
    'queryByProject dependent side',
    () => repos.edges.queryByProject('SLIPZ', 'dependent', { minRank: 1 }),
    (v) =>
      (v as { items: { value: EdgeRecord }[] }).items.some((i) =>
        i.value.dependentId.startsWith(run),
      ),
  );
  await check(
    'cursor paging (limit 2)',
    async () => {
      const p1 = await repos.edges.queryByProject(run.toUpperCase(), 'blocker', { limit: 2 });
      const p2 = await repos.edges.queryByProject(run.toUpperCase(), 'blocker', {
        limit: 2,
        cursor: p1.nextCursor,
      });
      return { p1: p1.items.length, hasCursor: !!p1.nextCursor, p2: p2.items.length };
    },
    (v) =>
      (v as { p1: number; p2: number; hasCursor: boolean }).p1 === 2 &&
      (v as { p2: number }).p2 === 1 &&
      (v as { hasCursor: boolean }).hasCursor,
  );
  await check(
    'queryAtRisk (cross-team partition, no-eta excluded)',
    async () => {
      const page = await repos.edges.queryAtRisk({ limit: 100 });
      return page.items
        .filter((i) => i.value.blockerId.startsWith(run))
        .map((i) => i.value.severity);
    },
    (v) => JSON.stringify(v) === '["critical","high","watch"]',
  );
  await check(
    'accept risk then re-evaluate keeps it, new ETA clears it',
    async () => {
      await repos.edges.acceptRisk(edges[1]!.blockerId, edges[1]!.dependentId);
      await repos.edges.upsert(edges[1]!);
      const kept = (await repos.edges.get(edges[1]!.blockerId, edges[1]!.dependentId))?.acceptedEta;
      await repos.edges.upsert({ ...edges[1]!, blockerEta: '2026-12-27' });
      const cleared = (await repos.edges.get(edges[1]!.blockerId, edges[1]!.dependentId))
        ?.acceptedEta;
      return { kept, cleared };
    },
    (v) =>
      (v as { kept?: string; cleared?: string }).kept === '2026-12-20' &&
      (v as { cleared?: string }).cleared === undefined,
  );
  await check(
    'deleteForIssue',
    async () => ({
      a: await repos.edges.deleteForIssue(`${run}-a`),
      rest: (await repos.edges.listByBlocker(`${run}-a`)).items.length,
    }),
    (v) => (v as { a: number }).a === 2 && (v as { rest: number }).rest === 0,
  );

  // snapshots (partition-only index)
  await check(
    'snapshot put/get/list',
    async () => {
      await repos.snapshots.put(`${run}-s1`, {
        issueKey: 'K-S1',
        project: run.toUpperCase(),
        etaSource: 'unknown',
        statusCategory: 'new',
        sprintIds: [1],
        versionIds: [],
        issueUpdatedAt: new Date().toISOString(),
        checkedAt: nowSec,
      });
      const got = await repos.snapshots.get(`${run}-s1`);
      const list = await repos.snapshots.listByProject(run.toUpperCase(), 10);
      return { got: got?.issueKey, n: list.items.length };
    },
    (v) => (v as { got: string; n: number }).got === 'K-S1' && (v as { n: number }).n === 1,
  );

  // slips
  await check(
    'slips listSince / latestForIssue / prune',
    async () => {
      const since = await repos.slips.listSince(nowSec - 5, 50);
      const mine = since.items.filter((i) => i.value.issueId === run).length;
      const latest = (await repos.slips.latestForIssue(run))?.issueKey;
      return { mine, latest };
    },
    (v) => (v as { mine: number }).mine === 1 && (v as { latest: string }).latest === 'K-1',
  );

  // alerts: real concurrency on FAIL_IF_EXISTS
  const base = {
    dependentId: `${run}-d`,
    dependentKey: 'K-D',
    blockerId: `${run}-b`,
    blockerKey: 'K-B',
    severity: 'high' as const,
  };
  const akey = `${run}-b:${run}-d:2026-12-21:high`;
  await check(
    'alert claim: two parallel claimers, one wins',
    async () => {
      const [a, b] = await Promise.all([
        repos.alerts.claim(akey, base, nowMs),
        repos.alerts.claim(akey, base, nowMs),
      ]);
      return [a.claimed, b.claimed].sort();
    },
    (v) => JSON.stringify(v) === '[false,true]',
  );
  await check(
    'alert markSent, lastSentAt, claim refused',
    async () => {
      await repos.alerts.markSent(akey, 'c1', nowMs);
      return {
        last: await repos.alerts.lastSentAt(base.dependentId),
        again: (await repos.alerts.claim(akey, base, nowMs + 1000)).claimed,
      };
    },
    (v) => (v as { last: number }).last === nowSec && (v as { again: boolean }).again === false,
  );
  await check(
    'alert cooldown rows and carry-over lookup',
    async () => {
      await repos.alerts.markSuppressed(`${akey}-2`, base, 'suppressed:cooldown', nowMs, {
        summary: 'x',
      });
      const pending = (await repos.alerts.pendingCooldown(base.dependentId)).length;
      const deps = (await repos.alerts.dependentsWithPendingCooldown()).includes(base.dependentId);
      return { pending, deps };
    },
    (v) => (v as { pending: number }).pending === 1 && (v as { deps: boolean }).deps === true,
  );

  // locks and scheduling markers use ifAbsent + explicit expiry
  await check(
    'lock acquire / contend / release',
    async () => {
      const a = await repos.meta.acquireLock(run, nowMs, 'n1');
      const b = await repos.meta.acquireLock(run, nowMs, 'n2');
      await repos.meta.releaseLock(run, 'n1');
      const c = await repos.meta.acquireLock(run, nowMs, 'n3');
      await repos.meta.releaseLock(run, 'n3');
      return [a, b, c];
    },
    (v) => JSON.stringify(v) === '[true,false,true]',
  );
  await check(
    'scheduleOnce coalesces',
    async () => {
      const a = await repos.meta.scheduleOnce(run, nowMs);
      const b = await repos.meta.scheduleOnce(run, nowMs);
      await repos.meta.clearScheduled(run);
      return [a, b];
    },
    (v) => JSON.stringify(v) === '[true,false]',
  );

  // batch semantics against real Forge
  await check(
    'batchGet with missing keys',
    async () => (await port.batchGet([{ key: k }, { key: `${k}-nope` }])).size,
    (v) => v === 1,
  );
  await check(
    'batchDelete with missing keys reports no failure',
    async () => (await port.batchDelete([{ key: k }, { key: `${k}-nope` }])).failed.length,
    (v) => v === 0,
  );

  // cleanup
  await repos.alerts.clearForDependents([base.dependentId]);
  await repos.edges.deleteForIssue(`${run}-b`);
  await repos.edges.deleteForIssue(`${run}-c`);
  await repos.edges.deleteForIssue(`${run}-d`);
  await repos.snapshots.delete(`${run}-s1`);
  await repos.slips.prune(nowSec + 10_000, 10).catch(() => 0);

  const failed = checks.filter((c) => !c.ok);
  log('SELFTEST summary', { total: checks.length, failed: failed.length });
  for (const c of checks) log(`SELFTEST ${c.ok ? 'PASS' : 'FAIL'} ${c.name}`, c.detail ?? '');
}
