/**
 * Shapes captured from a live Jira Cloud site (dev site, 2026-12), with personal data removed.
 * Keep these in step with docs/VERIFIED.md.
 */
export const SPRINT_FIELD = 'customfield_10020';
export const TEAM_FIELD = 'customfield_10001';

/** GET /rest/api/3/issue/MOBL-58 after: sprint 2, status In Progress, fixVersion, and one Blocks link. */
export const issueMobl58 = {
  expand: 'renderedFields,names,schema,operations,editmeta,changelog,versionedRepresentations',
  id: '66401',
  key: 'MOBL-58',
  fields: {
    summary: '[Slipstream spike] dependent B',
    issuetype: { id: '10002', name: 'Task', subtask: false, hierarchyLevel: 0 },
    duedate: null,
    project: { id: '10010', key: 'MOBL', name: 'Mobile Dev', projectTypeKey: 'software' },
    customfield_10020: [
      {
        id: 2,
        name: 'MOBL Sprint 2',
        state: 'future',
        boardId: 2,
        goal: '',
        startDate: '2023-03-11T21:19:00.000Z',
        endDate: '2023-04-08T21:19:00.000Z',
      },
    ],
    issuelinks: [
      {
        id: '59301',
        type: { id: '10000', name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        outwardIssue: {
          id: '66400',
          key: 'PLAT-33510',
          fields: { summary: '[Slipstream spike] blocker A' },
        },
      },
    ],
    assignee: {
      accountId: 'acct-1',
      active: true,
      timeZone: 'America/New_York',
      accountType: 'atlassian',
    },
    fixVersions: [
      {
        id: '10100',
        name: 'spike-4.2',
        archived: false,
        released: false,
        releaseDate: '2027-01-10',
      },
    ],
    resolution: null,
    updated: '2026-12-02T11:44:05.494-0500',
    status: {
      id: '3',
      name: 'In Progress',
      statusCategory: { id: 4, key: 'indeterminate', colorName: 'yellow', name: 'In Progress' },
    },
  },
};

/** GET /rest/api/3/issue/PLAT-33510: blocker side of the same link (inwardIssue entry), no sprint. */
export const issuePlat33510 = {
  id: '66400',
  key: 'PLAT-33510',
  fields: {
    summary: '[Slipstream spike] blocker A',
    duedate: '2026-12-20',
    project: { id: '10008', key: 'PLAT', name: 'Platform Development' },
    customfield_10020: null,
    issuelinks: [
      {
        id: '59301',
        type: { id: '10000', name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        inwardIssue: {
          id: '66401',
          key: 'MOBL-58',
          fields: { summary: '[Slipstream spike] dependent B' },
        },
      },
    ],
    assignee: null,
    fixVersions: [],
    updated: '2026-12-02T11:43:47.349-0500',
    status: { id: '10000', name: 'To Do', statusCategory: { id: 2, key: 'new', name: 'To Do' } },
  },
};

/** avi:jira:created:issuelink payload (selected fields). Source is the blocker for Blocks. */
export const linkCreatedEvent = {
  eventType: 'avi:jira:created:issuelink',
  id: '59301',
  sourceIssueId: '66401',
  destinationIssueId: '66400',
  sourceProjectId: '10010',
  destinationProjectId: '10008',
  issueLinkType: { id: '10000', name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
};

/** Changelog items seen live (fieldId is the stable key; `toString` is absent on sprint items). */
export const changelog = {
  duedate: {
    field: 'duedate',
    fieldId: 'duedate',
    fieldtype: 'jira',
    from: '2026-12-30',
    to: '2026-12-31',
    fromString: '2026-12-30 00:00:00.0',
    toString: '2026-12-31 00:00:00.0',
  },
  sprint: {
    field: 'Sprint',
    fieldId: 'customfield_10020',
    fieldtype: 'custom',
    from: '1',
    to: '2',
    fromString: '',
  },
  status: {
    field: 'status',
    fieldId: 'status',
    fieldtype: 'jira',
    from: '10000',
    to: '3',
    fromString: 'To Do',
    toString: 'In Progress',
  },
  fixVersion: {
    field: 'Fix Version',
    fieldId: 'fixVersions',
    fieldtype: 'jira',
    to: '10100',
    toString: 'spike-4.2',
  },
  summary: {
    field: 'summary',
    fieldId: 'summary',
    fieldtype: 'jira',
    fromString: 'a',
    toString: 'b',
  },
};
