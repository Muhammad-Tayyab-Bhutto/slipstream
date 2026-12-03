import { describe, expect, it } from 'vitest';
import { changeItems, isRelevantChange, planEvent } from '../../src/triggers/plan';
import { changelog, linkCreatedEvent } from '../fixtures/jira-payloads';

const settings = {
  projects: ['MOBL', 'PLAT'],
  linkTypes: [{ name: 'Blocks', blockerSide: 'outward' as const }],
};
const ctx = { settings, sprintFieldId: 'customfield_10020' };
const updated = (items: unknown[], project: string | undefined = 'MOBL') => ({
  eventType: 'avi:jira:updated:issue',
  issue: { id: '66401', key: 'MOBL-58', fields: project ? { project: { key: project } } : {} },
  changelog: { items },
});

describe('planEvent: issue updates', () => {
  it.each([
    ['due date', changelog.duedate],
    ['sprint', changelog.sprint],
    ['status', changelog.status],
    ['fix version', changelog.fixVersion],
  ])('queues an analysis for a %s change (live changelog shapes)', (_name, item) => {
    expect(planEvent(updated([item]), ctx).actions).toEqual([
      { type: 'analyze-issue', issueId: '66401', issueKey: 'MOBL-58' },
    ]);
  });

  it('ignores edits to other fields', () => {
    expect(planEvent(updated([changelog.summary]), ctx)).toEqual({
      actions: [],
      skipped: 'irrelevant-change',
    });
    expect(planEvent(updated([]), ctx).skipped).toBe('irrelevant-change');
    expect(planEvent({ ...updated([]), changelog: null }, ctx).skipped).toBe('irrelevant-change');
  });

  it('recognises the sprint by name when its field id is not known yet', () => {
    expect(planEvent(updated([changelog.sprint]), { settings }).actions).toHaveLength(1);
    expect(
      isRelevantChange(
        [{ fieldId: 'customfield_999', field: 'Other', fieldtype: 'custom' }],
        undefined,
      ),
    ).toBe(false);
    expect(
      isRelevantChange(
        [{ fieldId: 'customfield_777', field: 'Sprint', fieldtype: 'custom' }],
        'customfield_777',
      ),
    ).toBe(true);
  });

  it('skips projects that are not watched, and everything when no project is watched', () => {
    expect(planEvent(updated([changelog.duedate], 'PAY'), ctx)).toEqual({
      actions: [],
      skipped: 'unwatched-project',
    });
    expect(
      planEvent(updated([changelog.duedate]), { ...ctx, settings: { ...settings, projects: [] } }),
    ).toEqual({
      actions: [],
      skipped: 'no-projects-watched',
    });
  });

  it('queues when the event carries no project (the consumer re-checks after loading the issue)', () => {
    expect(planEvent(updated([changelog.duedate], undefined), ctx).actions).toHaveLength(1);
  });

  it('reads changelog items without touching toString (absent on sprint items)', () => {
    const items = changeItems(updated([changelog.sprint, changelog.status]) as never);
    expect(items).toEqual([
      { field: 'Sprint', fieldId: 'customfield_10020', fieldtype: 'custom' },
      { field: 'status', fieldId: 'status', fieldtype: 'jira' },
    ]);
    expect(changeItems({} as never)).toEqual([]);
  });
});

describe('planEvent: links, deletes and junk', () => {
  it('maps link events to edges, with the source as the blocker for Blocks', () => {
    const created = planEvent(linkCreatedEvent, ctx);
    expect(created.actions).toEqual([
      {
        type: 'link-created',
        edge: { blockerId: '66401', dependentId: '66400', linkId: '59301', linkType: 'Blocks' },
      },
    ]);
    expect(
      planEvent({ ...linkCreatedEvent, eventType: 'avi:jira:deleted:issuelink' }, ctx).actions[0]
        ?.type,
    ).toBe('link-deleted');
  });

  it('ignores unconfigured link types', () => {
    expect(
      planEvent({ ...linkCreatedEvent, issueLinkType: { name: 'Relates' } }, ctx).skipped,
    ).toBe('unconfigured-link-type');
  });

  it('maps issue deletion', () => {
    expect(
      planEvent({ eventType: 'avi:jira:deleted:issue', issue: { id: '5' } }, ctx).actions,
    ).toEqual([{ type: 'issue-deleted', issueId: '5' }]);
  });

  it('ignores unknown events and malformed payloads without throwing', () => {
    expect(planEvent({ eventType: 'avi:jira:commented:issue' }, ctx).skipped).toBe('unknown-event');
    for (const bad of [
      null,
      undefined,
      'x',
      3,
      {},
      { eventType: 7 },
      { eventType: 'avi:jira:updated:issue' },
    ]) {
      expect(planEvent(bad, ctx).actions).toEqual([]);
    }
  });
});
