import { describe, expect, it } from 'vitest';
import { buildAlertComment, buildNotifyOwnerComment } from '../../src/alerts/comment';
import type { AlertItem } from '../../src/alerts/comment';

const item = (over: Partial<AlertItem> = {}): AlertItem => ({
  blockerKey: 'SLIPPLAT-1',
  blockerSummary: 'Auth token service v2',
  blockerOwner: { accountId: 'owner-1' },
  dependentKey: 'SLIPPAY-1',
  severity: 'critical',
  blockerEta: '2026-12-31',
  fromEta: '2026-12-17',
  dependentEta: '2026-12-24',
  release: '2026-12-28',
  ...over,
});
const flat = (n: unknown): string => JSON.stringify(n);
const nodes = (doc: unknown, type: string): Record<string, unknown>[] => {
  const out: Record<string, unknown>[] = [];
  const walk = (n: unknown) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (n && typeof n === 'object') {
      if ((n as { type?: string }).type === type) out.push(n as Record<string, unknown>);
      Object.values(n).forEach(walk);
    }
  };
  walk(doc);
  return out;
};
const plain = (doc: unknown) =>
  nodes(doc, 'text')
    .map((t) => t.text)
    .join('');

describe('buildAlertComment', () => {
  it('produces a valid ADF document that states what changed, the risk, the owner and a link', () => {
    const doc = buildAlertComment({
      items: [item()],
      notify: { accountId: 'assignee-1' },
      baseUrl: 'https://x.atlassian.net/',
    });
    expect(doc).toMatchObject({ type: 'doc', version: 1 });
    const text = plain(doc);
    expect(text).toContain('🔴 Critical');
    expect(text).toContain('now projected 2026-12-31 (was 2026-12-17)');
    expect(text).toContain('planned 2026-12-24, release 2026-12-28');
    expect(text).toContain('Owner of the blocker: ');
    expect(nodes(doc, 'mention').map((m) => (m.attrs as { id: string }).id)).toEqual([
      'assignee-1',
      'owner-1',
    ]);
    expect(flat(doc)).toContain('"href":"https://x.atlassian.net/browse/SLIPPLAT-1"');
  });

  it('says "slipped" only when a blocker date moved, and "puts this issue at risk" for a new link', () => {
    expect(plain(buildAlertComment({ items: [item()] }))).toContain(
      'a blocker of this issue slipped',
    );
    const newLink = plain(
      buildAlertComment({ items: [item({ fromEta: undefined, severity: 'high' })] }),
    );
    expect(newLink).toContain('a blocker puts this issue at risk');
    expect(newLink).not.toContain('slipped');
    const sameDate = plain(buildAlertComment({ items: [item({ fromEta: '2026-12-31' })] }));
    expect(sameDate).toContain('a blocker puts this issue at risk');
  });

  it('shows severity as a word as well as an emoji', () => {
    for (const [s, word] of [
      ['critical', 'Critical'],
      ['high', 'High'],
      ['watch', 'Watch'],
    ] as const) {
      expect(plain(buildAlertComment({ items: [item({ severity: s })] }))).toContain(word);
    }
  });

  it('copes with no assignee, no owner, no base URL and an unknown ETA', () => {
    const doc = buildAlertComment({
      items: [
        item({
          blockerOwner: undefined,
          blockerEta: undefined,
          fromEta: undefined,
          dependentEta: undefined,
          release: undefined,
        }),
      ],
    });
    expect(nodes(doc, 'mention')).toEqual([]);
    expect(plain(doc)).toContain('unassigned');
    expect(plain(doc)).toContain('no date yet');
    expect(nodes(doc, 'mark').length).toBe(0);
    expect(flat(doc)).not.toContain('href');
  });

  it('names the upstream issue that sets a projected date', () => {
    const doc = buildAlertComment({
      items: [item({ projectedVia: 'SLIPPLAT-9' })],
      baseUrl: 'https://x.atlassian.net',
    });
    expect(plain(doc)).toContain('Its date follows SLIPPLAT-9.');
  });

  it('lists the carry-over after the alerts, capped, with "and N more"', () => {
    const doc = buildAlertComment({ items: [item()], carryOver: { lines: ['a', 'b'], more: 3 } });
    expect(plain(doc)).toContain('Also changed since last alert');
    expect(nodes(doc, 'listItem')).toHaveLength(3);
    expect(plain(doc)).toContain('and 3 more');
    expect(
      plain(buildAlertComment({ items: [item()], carryOver: { lines: [], more: 0 } })),
    ).not.toContain('Also changed');
  });

  it('caps the number of blockers and truncates long text', () => {
    const many = Array.from({ length: 8 }, (_, i) =>
      item({ blockerKey: `B-${i}`, blockerSummary: 'x'.repeat(500) }),
    );
    const text = plain(buildAlertComment({ items: many }));
    expect(text).toContain('and 3 more blockers.');
    expect(text).not.toContain('x'.repeat(200));
  });

  it('puts user text in text nodes only, so markup in a summary stays inert', () => {
    const doc = buildAlertComment({
      items: [item({ blockerSummary: '{code}<b>*boom*</b> [x](http://evil)' })],
    });
    expect(flat(doc)).not.toContain('"type":"b"');
    expect(plain(doc)).toContain('<b>*boom*</b>');
  });
});

describe('buildNotifyOwnerComment', () => {
  it('mentions the owner and links the blocked issues', () => {
    const doc = buildNotifyOwnerComment({
      owner: { accountId: 'o1' },
      blockerKey: 'SLIPPLAT-1',
      dependentKeys: ['A-1', 'A-2'],
      baseUrl: 'https://x.atlassian.net',
    });
    expect(nodes(doc, 'mention')).toHaveLength(1);
    expect(plain(doc)).toContain('A-1, A-2.');
    expect(plain(doc)).toContain('Please confirm the date');
  });
  it('works without an owner and caps the list', () => {
    const doc = buildNotifyOwnerComment({
      blockerKey: 'B-1',
      dependentKeys: Array.from({ length: 12 }, (_, i) => `D-${i}`),
      note: 'y'.repeat(900),
    });
    expect(nodes(doc, 'mention')).toEqual([]);
    expect(plain(doc)).toContain('and 4 more.');
    expect(plain(doc).length).toBeLessThan(900);
  });
});
