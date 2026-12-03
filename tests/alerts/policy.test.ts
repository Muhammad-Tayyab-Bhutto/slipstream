import { describe, expect, it } from 'vitest';
import type { EdgeChange } from '../../src/analysis/analyze';
import { decideAlert, isWorse, keyOf, summaryLine } from '../../src/alerts/policy';
import type { PolicyInput } from '../../src/alerts/policy';
import type { Severity } from '../../src/engine';
import { edge, T0 } from '../storage/helpers';

const settings = {
  alertSeverities: ['critical', 'high'] as ('critical' | 'high' | 'watch')[],
  cooldownMinutes: 15,
};
const change = (
  kind: EdgeChange['kind'],
  after: Severity,
  before?: Severity,
  extra: { aEta?: string; bEta?: string; accepted?: string } = {},
): EdgeChange => ({
  key: 'k',
  kind,
  after: edge('B', 'D', after, { blockerEta: extra.aEta ?? '2026-12-21' }),
  before: before
    ? edge('B', 'D', before, {
        blockerEta: extra.bEta ?? '2026-12-20',
        acceptedEta: extra.accepted,
      })
    : undefined,
});
const input = (c: EdgeChange, over: Partial<PolicyInput> = {}): PolicyInput => ({
  change: c,
  settings,
  trigger: 'slip',
  nowMs: T0,
  ...over,
});

describe('decideAlert', () => {
  it('queues a worsened edge', () => {
    expect(decideAlert(input(change('severity', 'critical', 'none')))).toEqual({ action: 'queue' });
    expect(decideAlert(input(change('severity', 'high', 'watch')))).toEqual({ action: 'queue' });
  });

  it('ignores edges that are not at risk, including No ETA', () => {
    expect(decideAlert(input(change('severity', 'none', 'high')))).toEqual({
      action: 'none',
      reason: 'not-at-risk',
    });
    expect(decideAlert(input(change('severity', 'no-eta', 'none')))).toEqual({
      action: 'none',
      reason: 'not-at-risk',
    });
    expect(decideAlert(input(change('new', 'no-eta'), { trigger: 'link-created' }))).toEqual({
      action: 'none',
      reason: 'not-at-risk',
    });
  });

  it('never alerts for no-eta even if the admin lists every at-risk severity', () => {
    const all = {
      ...settings,
      alertSeverities: ['watch', 'high', 'critical'] as ('critical' | 'high' | 'watch')[],
    };
    expect(
      decideAlert(input(change('severity', 'no-eta', 'watch'), { settings: all })).action,
    ).toBe('none');
  });

  it('treats a first-seen edge as a baseline unless the link was just created', () => {
    expect(decideAlert(input(change('new', 'critical'), { trigger: 'slip' }))).toEqual({
      action: 'none',
      reason: 'baseline',
    });
    expect(decideAlert(input(change('new', 'critical'), { trigger: 'refresh' }))).toEqual({
      action: 'none',
      reason: 'baseline',
    });
    expect(decideAlert(input(change('new', 'critical'), { trigger: 'link-created' }))).toEqual({
      action: 'queue',
    });
  });

  it('ignores improvements and lateral moves', () => {
    expect(decideAlert(input(change('severity', 'high', 'critical')))).toEqual({
      action: 'none',
      reason: 'improved',
    });
    expect(
      decideAlert(input(change('eta', 'high', 'high', { aEta: '2026-12-19', bEta: '2026-12-20' }))),
    ).toEqual({ action: 'none', reason: 'improved' });
    expect(
      decideAlert(input(change('eta', 'high', 'high', { aEta: '2026-12-20', bEta: '2026-12-20' }))),
    ).toEqual({ action: 'none', reason: 'improved' });
  });

  it('alerts again when the same severity moves later', () => {
    expect(
      decideAlert(input(change('eta', 'high', 'high', { aEta: '2026-12-28', bEta: '2026-12-21' }))),
    ).toEqual({ action: 'queue' });
    expect(
      isWorse(change('eta', 'critical', 'critical', { aEta: '2026-12-28', bEta: '2026-12-21' })),
    ).toBe(true);
  });

  it('records, but does not post, severities the admin turned off', () => {
    expect(decideAlert(input(change('severity', 'watch', 'none')))).toEqual({
      action: 'record',
      outcome: 'suppressed:severity',
    });
  });

  it('suppresses an accepted risk while the blocker ETA is unchanged, not after it moves', () => {
    expect(
      decideAlert(input(change('severity', 'high', 'none', { accepted: '2026-12-21' }))),
    ).toEqual({ action: 'record', outcome: 'suppressed:accepted' });
    expect(
      decideAlert(
        input(change('eta', 'high', 'high', { aEta: '2026-12-28', accepted: '2026-12-21' })),
      ),
    ).toEqual({ action: 'queue' });
  });

  it('does not repeat an alert that is already sent, queued, being posted, or given up', () => {
    for (const outcome of ['sent', 'queued', 'pending'] as const) {
      expect(
        decideAlert(
          input(change('severity', 'high', 'none'), { existing: { outcome, attempts: 1 } }),
        ),
      ).toEqual({ action: 'none', reason: 'already-handled' });
    }
    expect(
      decideAlert(
        input(change('severity', 'high', 'none'), { existing: { outcome: 'failed', attempts: 5 } }),
      ),
    ).toEqual({ action: 'none', reason: 'already-handled' });
    expect(
      decideAlert(
        input(change('severity', 'high', 'none'), {
          existing: { outcome: 'suppressed:cooldown', attempts: 0 },
        }),
      ).action,
    ).toBe('queue');
  });

  it('holds an alert during the dependent cooldown, and the demo bypasses it', () => {
    const last = Math.floor(T0 / 1000) - 5 * 60;
    expect(decideAlert(input(change('severity', 'high', 'none'), { lastSentAtSec: last }))).toEqual(
      { action: 'cooldown', endsAtMs: last * 1000 + 15 * 60_000 },
    );
    expect(
      decideAlert(
        input(change('severity', 'high', 'none'), { lastSentAtSec: last, bypassCooldown: true }),
      ),
    ).toEqual({ action: 'queue' });
    expect(
      decideAlert(input(change('severity', 'high', 'none'), { lastSentAtSec: last - 20 * 60 })),
    ).toEqual({ action: 'queue' });
    expect(
      decideAlert(
        input(change('severity', 'high', 'none'), {
          settings: { ...settings, cooldownMinutes: 0 },
          lastSentAtSec: last,
        }),
      ),
    ).toEqual({ action: 'queue' });
  });

  it('bypassing the cooldown does not bypass the duplicate check', () => {
    expect(
      decideAlert(
        input(change('severity', 'high', 'none'), {
          bypassCooldown: true,
          existing: { outcome: 'sent', attempts: 1 },
        }),
      ),
    ).toEqual({ action: 'none', reason: 'already-handled' });
  });

  it('ignores restricted edges', () => {
    const c = change('severity', 'high', 'none');
    c.after = { ...c.after, restricted: true };
    expect(decideAlert(input(c))).toEqual({ action: 'none', reason: 'restricted' });
  });

  it('builds the dedupe key and a personal-data-free summary line', () => {
    const c = change('severity', 'high', 'none');
    expect(keyOf(c)).toBe('B:D:2026-12-21:high');
    expect(summaryLine(c)).toBe('K-D is blocked by K-B, now projected 2026-12-21 (High)');
  });
});
