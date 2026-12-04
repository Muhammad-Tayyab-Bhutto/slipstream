import { describe, expect, it } from 'vitest';
import { handleMessage } from '../../src/triggers/consumer';
import { BACKOFF_SECONDS, MAX_ALERT_ATTEMPTS } from '../../src/storage';
import { buildDemo, idOf } from '../fixtures/demo';
import { setup, updateIssue } from '../analysis/setup';
import { consumer } from '../triggers/helpers';

const msg = (key: string) => ({ type: 'analyze-issue' as const, issueId: idOf(key) });
const slipTo = (site: ReturnType<typeof setup>, step: 'S1' | 'S3' | 'S4') =>
  updateIssue(
    site.jira,
    buildDemo(step).issues.find((i) => i.key === 'SLIPPLAT-1')!,
  );
const text = (body: unknown) => JSON.stringify(body);
const commentsOn = (site: ReturnType<typeof setup>, key: string) =>
  site.jira.comments.filter((c) => c.issueId === idOf(key));
const MIN = 60_000;

async function slipOnce() {
  const c = consumer();
  await handleMessage(msg('SLIPPLAT-1'), c.deps);
  slipTo(c.site, 'S3');
  c.site.clock.now += MIN;
  await handleMessage(msg('SLIPPLAT-1'), c.deps);
  return c;
}

describe('alerts: the demo slip', () => {
  it('comments on the critical and the high dependent, mentions their people, and skips watch edges', async () => {
    const { site } = await slipOnce();
    expect(site.jira.comments).toHaveLength(2);
    const pay1 = commentsOn(site, 'SLIPPAY-1')[0]!;
    expect(text(pay1.body)).toContain('Critical');
    expect(text(pay1.body)).toContain('acct-SLIPPAY-1'); // dependent's assignee
    expect(text(pay1.body)).toContain('acct-SLIPPLAT-1'); // blocker owner
    expect(text(pay1.body)).toContain('"href":"https://example.atlassian.net/browse/SLIPPLAT-1"');
    expect(text(commentsOn(site, 'SLIPPAY-3')[0]!.body)).toContain('High');
    expect(commentsOn(site, 'SLIPMOB-2')).toEqual([]); // watch is not an alert severity by default
    expect(
      (await site.repos.alerts.listRecent(20)).items.map((i) => i.value.outcome).sort(),
    ).toEqual(['sent', 'sent', 'suppressed:severity', 'suppressed:severity']);
  });

  it('is idempotent: the same state never comments twice', async () => {
    const { site, deps } = await slipOnce();
    await handleMessage(msg('SLIPPLAT-1'), deps);
    await handleMessage(msg('SLIPPLAT-1'), deps);
    expect(site.jira.comments).toHaveLength(2);
  });

  it('a baseline analysis of an already risky site posts nothing', async () => {
    const c = consumer();
    slipTo(c.site, 'S3'); // risky from the start
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    expect(c.site.jira.comments).toEqual([]);
    expect((await c.site.repos.edges.queryAtRisk()).items.length).toBe(4); // still visible on the dashboard
  });

  it('alerts when a risky link is created', async () => {
    const c = consumer();
    slipTo(c.site, 'S3');
    await handleMessage(msg('SLIPPLAT-1'), c.deps); // baseline, silent
    await c.site.repos.edges.deleteForIssue(idOf('SLIPPLAT-1'));
    await handleMessage(
      {
        type: 'link-created',
        edge: { blockerId: idOf('SLIPPLAT-1'), dependentId: idOf('SLIPPAY-1'), linkType: 'Blocks' },
      },
      c.deps,
    );
    expect(commentsOn(c.site, 'SLIPPAY-1')).toHaveLength(1);
  });

  it('records a risk the admin accepted instead of posting it', async () => {
    const c = consumer();
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    slipTo(c.site, 'S3');
    await handleMessage(
      {
        type: 'link-created',
        edge: { blockerId: idOf('SLIPPLAT-1'), dependentId: idOf('SLIPPAY-1'), linkType: 'Blocks' },
      },
      c.deps,
    ); // refresh stores the risk, silently
    c.site.jira.comments.length = 0;
    await c.site.repos.edges.acceptRisk(idOf('SLIPPLAT-1'), idOf('SLIPPAY-1'));
    slipTo(c.site, 'S3');
    expect(c.site.jira.comments).toEqual([]);
  });
});

describe('alerts: the outbox', () => {
  it('writes the alert before the edges, so a crash while storing edges cannot lose it', async () => {
    const c = consumer();
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    slipTo(c.site, 'S3');
    const original = c.site.repos.edges.upsertMany.bind(c.site.repos.edges);
    c.site.repos.edges.upsertMany = async () => {
      throw new Error('crash while storing edges');
    };
    await expect(handleMessage(msg('SLIPPLAT-1'), c.deps)).rejects.toThrow('crash');
    const queued = (await c.site.repos.alerts.due(c.site.clock.now + MIN))
      .map((r) => r.value.dependentKey)
      .sort();
    expect(queued).toEqual(['SLIPPAY-1', 'SLIPPAY-3']);
    expect(c.site.jira.comments).toEqual([]);

    c.site.repos.edges.upsertMany = original; // the retry of the same message
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    expect(c.site.jira.comments).toHaveLength(2); // posted once each, not duplicated
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    expect(c.site.jira.comments).toHaveLength(2);
  });

  it('keeps a failed post in the outbox, retries it with backoff through the queue, and then posts it', async () => {
    const c = consumer();
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    slipTo(c.site, 'S3');
    c.site.jira.failComments({ kind: 'server', status: 503, message: 'x', attempts: 4 }, 2);
    const out = await handleMessage(msg('SLIPPLAT-1'), c.deps);
    expect(out.drained).toMatchObject({ commentsPosted: 0, retried: 2 });
    const drainEvent = c.pushed.find((e) => (e.body as { type: string }).type === 'drain-outbox');
    expect(drainEvent?.delayInSeconds).toBe(BACKOFF_SECONDS[0]! + 1);

    c.site.clock.now += 20_000; // too early: nothing is due
    expect((await handleMessage({ type: 'drain-outbox' }, c.deps)).drained?.commentsPosted).toBe(0);
    c.site.clock.now += 20_000;
    expect((await handleMessage({ type: 'drain-outbox' }, c.deps)).drained?.commentsPosted).toBe(2);
    expect(c.site.jira.comments).toHaveLength(2);
    expect((await c.site.repos.alerts.due(c.site.clock.now + 10 * 3_600_000)).length).toBe(0);
  });

  it('backs off longer each time and gives up after the attempt limit', async () => {
    const c = consumer();
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    slipTo(c.site, 'S3');
    c.site.jira.failComments({ kind: 'server', status: 503, message: 'x', attempts: 4 }, 999);
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    const waits: number[] = [];
    for (let i = 1; i < MAX_ALERT_ATTEMPTS; i++) {
      const next = await c.site.repos.alerts.nextDueAt();
      waits.push(next! - Math.floor(c.site.clock.now / 1000));
      c.site.clock.now = next! * 1000 + 1000;
      await handleMessage({ type: 'drain-outbox' }, c.deps);
    }
    expect(waits).toEqual([30, 120, 600, 1800]);
    const rows = (await c.site.repos.alerts.listRecent(20)).items.map((i) => i.value.outcome);
    expect(rows.filter((o) => o === 'failed')).toHaveLength(2);
    expect(c.site.jira.comments).toEqual([]);
    expect(await c.site.repos.alerts.nextDueAt()).toBeUndefined();
  });

  it('a permission failure is final, not retried', async () => {
    const c = consumer();
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    slipTo(c.site, 'S3');
    c.site.jira.failComments({ kind: 'forbidden', status: 403, message: 'x', attempts: 1 }, 99);
    const out = await handleMessage(msg('SLIPPLAT-1'), c.deps);
    expect(out.drained).toMatchObject({ failed: 2, retried: 0 });
    expect(await c.site.repos.alerts.nextDueAt()).toBeUndefined();
  });

  it('rows queued by a crashed drain (stuck in pending) are picked up again', async () => {
    const c = consumer();
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    slipTo(c.site, 'S3');
    c.site.jira.failComments({ kind: 'server', status: 503, message: 'x', attempts: 4 }, 2);
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    const [row] = await c.site.repos.alerts.due(c.site.clock.now + 3_600_000);
    await c.site.repos.alerts.claim(row!.key, row!.value, c.site.clock.now + 3_600_000); // taken, never finished
    c.site.clock.now += 3_700_000;
    const out = await handleMessage({ type: 'drain-outbox' }, c.deps);
    expect(out.drained?.commentsPosted).toBeGreaterThan(0);
  });

  it('groups several due edges of one dependent into a single comment', async () => {
    const c = consumer();
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    const dep = idOf('SLIPPAY-1');
    // Two outbox rows for the same dependent (one more blocker).
    await c.site.repos.alerts.enqueue(
      'x:1',
      {
        dependentId: dep,
        dependentKey: 'SLIPPAY-1',
        blockerId: idOf('SLIPPLAT-1'),
        blockerKey: 'SLIPPLAT-1',
        severity: 'high',
      },
      { change: 'severity', blockerEta: '2026-12-31' },
      c.site.clock.now,
    );
    await c.site.repos.alerts.enqueue(
      'x:2',
      {
        dependentId: dep,
        dependentKey: 'SLIPPAY-1',
        blockerId: idOf('SLIPPLAT-2'),
        blockerKey: 'SLIPPLAT-2',
        severity: 'critical',
      },
      { change: 'severity', blockerEta: '2027-01-10' },
      c.site.clock.now,
    );
    await handleMessage({ type: 'drain-outbox' }, c.deps);
    expect(commentsOn(c.site, 'SLIPPAY-1')).toHaveLength(1);
    expect(text(commentsOn(c.site, 'SLIPPAY-1')[0]!.body)).toContain('SLIPPLAT-2');
  });
});

describe('alerts: cooldown with carry-over', () => {
  async function twoMoreSlips() {
    const c = await slipOnce(); // alert 1 posted on PAY-1
    c.site.clock.now += MIN;
    slipTo(c.site, 'S4'); // blocker moves again, inside the 15 minute cooldown
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    return c;
  }

  it('holds a second alert on the same dependent during the cooldown and schedules one re-evaluation', async () => {
    const c = await twoMoreSlips();
    expect(commentsOn(c.site, 'SLIPPAY-1')).toHaveLength(1);
    const held = await c.site.repos.alerts.pendingCooldown(idOf('SLIPPAY-1'));
    expect(held.map((h) => h.value.summary)).toEqual([
      'SLIPPAY-1 is blocked by SLIPPLAT-1, now projected 2027-01-07 (Critical)',
    ]);
    const events = c.pushed.filter(
      (e) => (e.body as { type: string }).type === 'reevaluate-dependent',
    );
    expect(
      events.filter((e) => (e.body as { dependentId: string }).dependentId === idOf('SLIPPAY-1')),
    ).toHaveLength(1);
    expect(events[0]!.delayInSeconds).toBeLessThanOrEqual(900);
    // a third change does not add a second pending event for the same dependent
    slipTo(c.site, 'S3');
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    expect(
      c.pushed.filter(
        (e) =>
          (e.body as { dependentId?: string }).dependentId === idOf('SLIPPAY-1') &&
          (e.body as { type: string }).type === 'reevaluate-dependent',
      ),
    ).toHaveLength(1);
  });

  it('after the cooldown, posts the alert for what is still at risk, with the held changes as "Also changed"', async () => {
    const c = await twoMoreSlips();
    slipTo(c.site, 'S1');
    await handleMessage(msg('SLIPPLAT-1'), c.deps); // improved: nothing new
    slipTo(c.site, 'S4');
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    c.site.clock.now += 16 * MIN;
    const out = await handleMessage(
      { type: 'reevaluate-dependent', dependentId: idOf('SLIPPAY-1') },
      c.deps,
    );
    expect(out.handled).toBe('reevaluated');
    expect(commentsOn(c.site, 'SLIPPAY-1')).toHaveLength(2);
    expect(text(commentsOn(c.site, 'SLIPPAY-1')[1]!.body)).toContain('2027-01-07');
    expect(await c.site.repos.alerts.pendingCooldown(idOf('SLIPPAY-1'))).toEqual([]);
  });

  it('lists superseded held changes as carry-over in the next comment', async () => {
    const c = await slipOnce();
    c.site.clock.now += MIN;
    slipTo(c.site, 'S4');
    await handleMessage(msg('SLIPPLAT-1'), c.deps); // held: key ...2027-01-07
    c.site.clock.now += MIN;
    updateIssue(c.site.jira, {
      ...buildDemo('S4').issues.find((i) => i.key === 'SLIPPLAT-1')!,
      dueDate: '2027-01-20',
    });
    await handleMessage(msg('SLIPPLAT-1'), c.deps); // held: key ...2027-01-20, the earlier one is superseded
    c.site.clock.now += 16 * MIN;
    await handleMessage({ type: 'reevaluate-dependent', dependentId: idOf('SLIPPAY-1') }, c.deps);
    const last = text(commentsOn(c.site, 'SLIPPAY-1').at(-1)!.body);
    expect(last).toContain('2027-01-20');
    expect(last).toContain('Also changed since last alert');
    expect(last).toContain('now projected 2027-01-07');
  });

  it('posts nothing when the risk went away during the cooldown', async () => {
    const c = await twoMoreSlips();
    slipTo(c.site, 'S1');
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    c.site.clock.now += 16 * MIN;
    await handleMessage({ type: 'reevaluate-dependent', dependentId: idOf('SLIPPAY-1') }, c.deps);
    expect(commentsOn(c.site, 'SLIPPAY-1')).toHaveLength(1);
    expect(
      (await c.site.repos.alerts.listForDependent(idOf('SLIPPAY-1'))).map((r) => r.value.outcome),
    ).toContain('resolved');
  });

  it('re-schedules itself when the cooldown has not ended yet', async () => {
    const c = await twoMoreSlips();
    const before = c.pushed.length;
    await handleMessage({ type: 'reevaluate-dependent', dependentId: idOf('SLIPPAY-1') }, c.deps);
    expect(c.pushed.length).toBe(before + 1);
    expect(commentsOn(c.site, 'SLIPPAY-1')).toHaveLength(1);
  });

  it('the demo bypasses the cooldown but not the duplicate check', async () => {
    const c = await slipOnce();
    c.site.clock.now += MIN;
    slipTo(c.site, 'S4');
    c.deps.bypassCooldown = true;
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    expect(commentsOn(c.site, 'SLIPPAY-1')).toHaveLength(2);
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    expect(commentsOn(c.site, 'SLIPPAY-1')).toHaveLength(2);
  });
});

describe('alerts: who to talk to', () => {
  async function slipWith(prepare: (c: ReturnType<typeof consumer>) => Promise<void> | void) {
    const c = consumer();
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    await prepare(c);
    slipTo(c.site, 'S3');
    c.site.clock.now += MIN;
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    return c;
  }
  it('names the blocking team and mentions up to 3 Teamwork Graph members from the cache', async () => {
    const { site } = await slipWith(async (c) => {
      await c.site.repos.meta.userTeamCache.set(
        'acct-SLIPPLAT-1',
        {
          id: 't-plat',
          name: 'Platform Core',
          members: ['acct-SLIPPLAT-1', 'm1', 'acct-SLIPPAY-1', 'm2', 'm3', 'm4'],
          fetchedAt: c.site.clock.now,
        },
        c.site.clock.now,
      );
    });
    const body = text(commentsOn(site, 'SLIPPAY-1')[0]!.body);
    expect(body).toContain('(Platform Core team)');
    expect(body).toContain('Also on the team: ');
    for (const m of ['m1', 'm2', 'm3']) expect(body).toContain(`"id":"${m}"`);
    expect(body).not.toContain('"id":"m4"');
    // The dependent's assignee is mentioned once (at the top), not again as a team member.
    expect(body.split('"id":"acct-SLIPPAY-1"')).toHaveLength(2);
  });
  it('without Teamwork Graph: the Jira team name, and no member mentions', async () => {
    const { site } = await slipWith(() => undefined);
    const body = text(commentsOn(site, 'SLIPPAY-1')[0]!.body);
    expect(body).toContain('(Platform team)');
    expect(body).not.toContain('Also on the team');
  });
  it('an unassigned blocker points at the project lead', async () => {
    const c = consumer();
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    slipTo(c.site, 'S3');
    const raw = c.site.jira.issues.get(idOf('SLIPPLAT-1'))!;
    raw.fields.assignee = null;
    c.site.jira.routes.set('/rest/api/3/project/SLIPPLAT', { lead: { accountId: 'lead-plat' } });
    c.site.clock.now += MIN;
    await handleMessage(msg('SLIPPLAT-1'), c.deps);
    const body = text(commentsOn(c.site, 'SLIPPAY-1')[0]!.body);
    expect(body).toContain('unassigned');
    expect(body).toContain('Project lead: ');
    expect(body).toContain('"id":"lead-plat"');
  });
});
