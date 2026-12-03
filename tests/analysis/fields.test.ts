import { describe, expect, it } from 'vitest';
import { ensureFieldIds, pickFields } from '../../src/analysis/fields';
import { MetaRepo } from '../../src/storage';
import { createFakeJira } from '../fixtures/fake-jira';
import { MemoryStorage } from '../fixtures/memory-storage';

/** Field list shape captured from the live site (names and ids as seen there). */
const LIVE_FIELDS = [
  {
    id: 'customfield_10020',
    name: 'Sprint',
    schema: { type: 'array', custom: 'com.pyxis.greenhopper.jira:gh-sprint' },
  },
  {
    id: 'customfield_10164',
    name: 'Engineering Team',
    schema: { type: 'array', custom: 'com.atlassian.jira.plugins.cmdb:cmdb-object-cftype' },
  },
  {
    id: 'customfield_10393',
    name: 'Teams',
    schema: {
      type: 'array',
      custom: 'com.atlassian.jira.plugin.system.customfieldtypes:multicheckboxes',
    },
  },
  {
    id: 'customfield_10140',
    name: 'Team (Jira Align)',
    schema: { type: 'option', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:select' },
  },
  {
    id: 'customfield_10001',
    name: 'Team',
    schema: {
      type: 'team',
      custom: 'com.atlassian.jira.plugin.system.customfieldtypes:atlassian-team',
    },
  },
  { id: 'summary', name: 'Summary', schema: { type: 'string' } },
];

describe('pickFields', () => {
  it('finds Sprint and the real Team field among lookalikes', () => {
    expect(pickFields(LIVE_FIELDS)).toEqual({
      sprintFieldId: 'customfield_10020',
      teamFieldId: 'customfield_10001',
    });
  });
  it('also accepts the Team field type named in the docs, and copes with absent fields', () => {
    expect(
      pickFields([
        {
          id: 'customfield_9',
          schema: { custom: 'com.atlassian.teams:rm-teams-custom-field-team' },
        },
      ]).teamFieldId,
    ).toBe('customfield_9');
    expect(pickFields([])).toEqual({ sprintFieldId: undefined, teamFieldId: undefined });
    expect(pickFields([{ name: 'x' }, { id: 'a' }])).toEqual({
      sprintFieldId: undefined,
      teamFieldId: undefined,
    });
  });
});

describe('ensureFieldIds', () => {
  const setup = () => {
    const jira = createFakeJira();
    jira.routes.set('/rest/api/3/field', LIVE_FIELDS);
    jira.routes.set('/rest/api/3/serverInfo', { serverTimeZone: 'Etc/UTC' });
    const meta = new MetaRepo(new MemoryStorage());
    return { jira, meta };
  };

  it('discovers once, stores, and reuses for a day', async () => {
    const { jira, meta } = setup();
    const first = await ensureFieldIds(jira, meta, 1_000);
    expect(first).toMatchObject({
      sprintFieldId: 'customfield_10020',
      teamFieldId: 'customfield_10001',
      timeZone: 'Etc/UTC',
      checkedAt: 1_000,
    });
    const calls = jira.stats().requests;
    expect(await ensureFieldIds(jira, meta, 1_000 + 3_600_000)).toEqual(first);
    expect(jira.stats().requests).toBe(calls);
    await ensureFieldIds(jira, meta, 1_000 + 25 * 3_600_000);
    expect(jira.stats().requests).toBe(calls + 2);
  });

  it('keeps the old values when Jira cannot be reached, and never throws', async () => {
    const { jira, meta } = setup();
    await meta.fieldIds.set('', {
      sprintFieldId: 'customfield_1',
      timeZone: 'Europe/Paris',
      checkedAt: 0,
    });
    jira.failNext({ kind: 'server', status: 500, message: 'x', attempts: 4 }, 99);
    expect(await ensureFieldIds(jira, meta, 99 * 3_600_000)).toEqual({
      sprintFieldId: 'customfield_1',
      timeZone: 'Europe/Paris',
      checkedAt: 0,
    });
  });

  it('returns empty ids when the site has no Sprint or Team field', async () => {
    const jira = createFakeJira();
    jira.routes.set('/rest/api/3/field', [{ id: 'summary', schema: { type: 'string' } }]);
    jira.routes.set('/rest/api/3/serverInfo', {});
    const meta = new MetaRepo(new MemoryStorage());
    expect(await ensureFieldIds(jira, meta, 5)).toEqual({
      sprintFieldId: undefined,
      teamFieldId: undefined,
      checkedAt: 5,
    });
  });
});
