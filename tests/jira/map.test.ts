import { describe, expect, it } from 'vitest';
import { resolveEta } from '../../src/engine';
import type { LinkTypeConfig } from '../../src/engine';
import { normalizeOffset, normalizeTimestamp, toSiteDate } from '../../src/jira/dates';
import {
  attachParent,
  edgeFromLinkEvent,
  edgesFromLinks,
  issueFieldList,
  mapIssue,
} from '../../src/jira/map';
import {
  SPRINT_FIELD,
  TEAM_FIELD,
  issueMobl58,
  issuePlat33510,
  linkCreatedEvent,
} from '../fixtures/jira-payloads';

const ctx = {
  sprintFieldId: SPRINT_FIELD,
  teamFieldId: TEAM_FIELD,
  timeZone: 'Etc/UTC',
  nowIso: '2026-12-03T00:00:00.000Z',
};
const BLOCKS: LinkTypeConfig[] = [{ name: 'Blocks', blockerSide: 'outward' }];

describe('toSiteDate / normalizeTimestamp', () => {
  it('converts a UTC instant to the calendar date in the site time zone', () => {
    expect(toSiteDate('2024-04-30T00:00:00.000Z', 'Etc/UTC')).toBe('2024-04-30');
    expect(toSiteDate('2024-04-30T00:00:00.000Z', 'America/New_York')).toBe('2024-04-29');
    expect(toSiteDate('2024-04-29T20:00:00.000Z', 'Asia/Tokyo')).toBe('2024-04-30');
    expect(toSiteDate('2024-04-30T00:00:00.000Z')).toBe('2024-04-30');
  });
  it('accepts offsets without a colon, date-only values, and rejects junk', () => {
    expect(toSiteDate('2026-12-02T23:30:00.000-0500', 'Etc/UTC')).toBe('2026-12-03');
    expect(toSiteDate('2026-12-20', 'America/New_York')).toBe('2026-12-20');
    expect(toSiteDate('2026-13-40')).toBeUndefined();
    expect(toSiteDate('soon')).toBeUndefined();
    expect(toSiteDate(null)).toBeUndefined();
    expect(toSiteDate(42)).toBeUndefined();
  });
  it('falls back to UTC for an unknown time zone', () => {
    expect(toSiteDate('2024-04-30T00:00:00.000Z', 'Not/AZone')).toBe('2024-04-30');
  });
  it('normalises Jira timestamps', () => {
    expect(normalizeOffset('2026-12-02T11:44:05.494-0500')).toBe('2026-12-02T11:44:05.494-05:00');
    expect(normalizeTimestamp('2026-12-02T11:44:05.494-0500', 'x')).toBe(
      '2026-12-02T16:44:05.494Z',
    );
    expect(normalizeTimestamp('garbage', 'fallback')).toBe('fallback');
    expect(normalizeTimestamp(undefined, 'fallback')).toBe('fallback');
  });
});

describe('mapIssue (live payload shapes)', () => {
  it('maps a sprint, status, version and link-bearing issue', () => {
    const m = mapIssue(issueMobl58, ctx);
    expect(m?.facts).toEqual({
      id: '66401',
      key: 'MOBL-58',
      project: 'MOBL',
      statusCategory: 'indeterminate',
      dueDate: undefined,
      sprints: [{ id: 2, state: 'future', endDate: '2023-04-08' }],
      fixVersions: [{ id: '10100', name: 'spike-4.2', releaseDate: '2027-01-10' }],
      updatedAt: '2026-12-02T16:44:05.494Z',
    });
    expect(m).toMatchObject({
      summary: '[Slipstream spike] dependent B',
      assigneeAccountId: 'acct-1',
    });
    expect(m?.links).toEqual([
      {
        linkId: '59301',
        typeName: 'Blocks',
        direction: 'outward',
        other: { id: '66400', key: 'PLAT-33510' },
      },
    ]);
  });

  it('resolves the ETA the way the engine expects (sprint end converted to a date)', () => {
    const m = mapIssue(issueMobl58, ctx);
    expect(resolveEta(m!.facts)).toEqual({ date: '2023-04-08', source: 'sprint' });
  });

  it('maps a due-date issue with no sprint, no assignee and a to-do status', () => {
    const m = mapIssue(issuePlat33510, ctx);
    expect(m?.facts).toMatchObject({
      statusCategory: 'new',
      dueDate: '2026-12-20',
      sprints: [],
      fixVersions: [],
    });
    expect(m?.assigneeAccountId).toBeUndefined();
    expect(resolveEta(m!.facts).source).toBe('dueDate');
  });

  it('uses the site time zone for sprint ends', () => {
    const m = mapIssue(issueMobl58, { ...ctx, timeZone: 'America/New_York' });
    expect(m?.facts.sprints[0]?.endDate).toBe('2023-04-08');
    const edge = mapIssue(
      {
        id: '1',
        key: 'A-1',
        fields: {
          [SPRINT_FIELD]: [{ id: 7, state: 'active', endDate: '2026-12-10T02:00:00.000Z' }],
        },
      },
      { ...ctx, timeZone: 'America/New_York' },
    );
    expect(edge?.facts.sprints[0]?.endDate).toBe('2026-12-09');
  });

  it('reads the Team field when present and ignores it when absent or malformed', () => {
    const withTeam = {
      ...issueMobl58,
      fields: {
        ...issueMobl58.fields,
        [TEAM_FIELD]: { id: 'team-1', name: 'Mobile', isVisible: true },
      },
    };
    expect(mapIssue(withTeam, ctx)?.team).toEqual({ id: 'team-1', name: 'Mobile' });
    expect(mapIssue(issueMobl58, ctx)?.team).toBeUndefined();
    expect(
      mapIssue({ ...issueMobl58, fields: { ...issueMobl58.fields, [TEAM_FIELD]: 'x' } }, ctx)?.team,
    ).toBeUndefined();
  });

  it('keeps a parent reference for the epic fallback and attaches parent facts', () => {
    const raw = {
      id: '5',
      key: 'A-5',
      fields: { project: { key: 'A' }, parent: { id: '9', key: 'A-9' } },
    };
    const m = mapIssue(raw, ctx);
    expect(m?.parentRef).toEqual({ id: '9', key: 'A-9' });
    const epic = mapIssue({ id: '9', key: 'A-9', fields: { duedate: '2027-01-15' } }, ctx)!.facts;
    expect(resolveEta(attachParent(m!.facts, epic))).toEqual({
      date: '2027-01-15',
      source: 'epic',
      fromKey: 'A-9',
    });
    expect(attachParent(m!.facts, undefined)).toBe(m!.facts);
  });

  it('treats the "undefined" status category as not started and unknown sprint states as absent', () => {
    const raw = {
      id: '1',
      key: 'A-1',
      fields: {
        status: { statusCategory: { key: 'undefined' } },
        [SPRINT_FIELD]: [
          { id: 1, state: 'weird', endDate: '2026-12-01' },
          { id: 'x', state: 'active' },
          'junk',
          { id: 2, state: 'ACTIVE', endDate: '2026-12-09' },
        ],
      },
    };
    const m = mapIssue(raw, ctx);
    expect(m?.facts.statusCategory).toBe('new');
    expect(m?.facts.sprints).toEqual([{ id: 2, state: 'active', endDate: '2026-12-09' }]);
  });

  it('never throws on garbage and falls back to now for a missing updated time', () => {
    expect(mapIssue(null, ctx)).toBeUndefined();
    expect(mapIssue('x', ctx)).toBeUndefined();
    expect(mapIssue({ key: 'A-1' }, ctx)).toBeUndefined();
    const bare = mapIssue({ id: 1, key: 'ABC-1' }, ctx);
    expect(bare?.facts).toMatchObject({
      id: '1',
      project: 'ABC',
      updatedAt: ctx.nowIso,
      sprints: [],
      fixVersions: [],
    });
    expect(
      mapIssue(
        {
          id: '1',
          key: 'A-1',
          fields: {
            fixVersions: [{ name: 'no id' }, null],
            issuelinks: [{}, { id: '1', type: {} }],
          },
        },
        ctx,
      )?.links,
    ).toEqual([]);
  });

  it('lists the fields to request, adding the discovered custom fields', () => {
    expect(issueFieldList({})).not.toContain(SPRINT_FIELD);
    expect(issueFieldList({ sprintFieldId: SPRINT_FIELD, teamFieldId: TEAM_FIELD })).toEqual(
      expect.arrayContaining(['issuelinks', 'fixVersions', 'parent', SPRINT_FIELD, TEAM_FIELD]),
    );
  });
});

describe('edgesFromLinks', () => {
  it('outwardIssue entry on a Blocks link means this issue is the blocker', () => {
    const m = mapIssue(issueMobl58, ctx)!;
    const edges = edgesFromLinks({ id: m.facts.id, key: m.facts.key }, m.links, BLOCKS);
    // MOBL-58 carries an outwardIssue entry (it "blocks" PLAT-33510): the reverse of what the spike meant to create.
    expect(edges).toEqual([
      {
        blockerId: '66401',
        dependentId: '66400',
        blockerKey: 'MOBL-58',
        dependentKey: 'PLAT-33510',
        linkId: '59301',
        linkType: 'Blocks',
      },
    ]);
  });

  it('inwardIssue entry means this issue is blocked by the other', () => {
    const m = mapIssue(issuePlat33510, ctx)!;
    expect(edgesFromLinks({ id: '66400', key: 'PLAT-33510' }, m.links, BLOCKS)).toEqual([
      {
        blockerId: '66401',
        dependentId: '66400',
        blockerKey: 'MOBL-58',
        dependentKey: 'PLAT-33510',
        linkId: '59301',
        linkType: 'Blocks',
      },
    ]);
  });

  it('both sides of one link produce the same edge', () => {
    const a = edgesFromLinks(
      { id: '66401', key: 'MOBL-58' },
      mapIssue(issueMobl58, ctx)!.links,
      BLOCKS,
    )[0];
    const b = edgesFromLinks(
      { id: '66400', key: 'PLAT-33510' },
      mapIssue(issuePlat33510, ctx)!.links,
      BLOCKS,
    )[0];
    expect([a?.blockerId, a?.dependentId]).toEqual([b?.blockerId, b?.dependentId]);
  });

  it('honours the configured blocker side, ignores other link types, self links and duplicates', () => {
    const links = [
      {
        linkId: '1',
        typeName: 'Blocks',
        direction: 'outward' as const,
        other: { id: '2', key: 'B-2' },
      },
      {
        linkId: '2',
        typeName: 'blocks',
        direction: 'outward' as const,
        other: { id: '2', key: 'B-2' },
      },
      {
        linkId: '3',
        typeName: 'Relates',
        direction: 'outward' as const,
        other: { id: '3', key: 'B-3' },
      },
      {
        linkId: '4',
        typeName: 'Blocks',
        direction: 'outward' as const,
        other: { id: '1', key: 'A-1' },
      },
    ];
    const self = { id: '1', key: 'A-1' };
    expect(edgesFromLinks(self, links, BLOCKS)).toHaveLength(1);
    const inwardBlocker: LinkTypeConfig[] = [{ name: 'Blocks', blockerSide: 'inward' }];
    expect(edgesFromLinks(self, links, inwardBlocker)[0]).toMatchObject({
      blockerId: '2',
      dependentId: '1',
    });
    expect(edgesFromLinks(self, links, [])).toEqual([]);
  });
});

describe('edgeFromLinkEvent', () => {
  it('source is the blocker for Blocks (verified live)', () => {
    expect(edgeFromLinkEvent(linkCreatedEvent, BLOCKS)).toEqual({
      blockerId: '66401',
      dependentId: '66400',
      linkId: '59301',
      linkType: 'Blocks',
    });
  });
  it('flips for a configured inward blocker side', () => {
    expect(
      edgeFromLinkEvent(linkCreatedEvent, [{ name: 'Blocks', blockerSide: 'inward' }]),
    ).toMatchObject({ blockerId: '66400', dependentId: '66401' });
  });
  it('ignores unconfigured types and malformed events', () => {
    expect(
      edgeFromLinkEvent({ ...linkCreatedEvent, issueLinkType: { name: 'Relates' } }, BLOCKS),
    ).toBeUndefined();
    expect(edgeFromLinkEvent({}, BLOCKS)).toBeUndefined();
    expect(
      edgeFromLinkEvent({ ...linkCreatedEvent, destinationIssueId: '66401' }, BLOCKS),
    ).toBeUndefined();
  });
});
