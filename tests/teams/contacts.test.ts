import { describe, expect, it } from 'vitest';
import { needsProjectLead, whoToTalkTo } from '../../src/teams';
import type { TeamResult } from '../../src/teams';
import { talkToText } from '../../src/shared/view';

const twg: TeamResult = {
  team: { id: 't1', name: 'Platform' },
  members: ['ana', 'ben', 'cy', 'dee', 'eve', 'fay', 'gus'],
  source: 'twg',
  degraded: false,
};
const jira: TeamResult = { team: { name: 'Platform' }, source: 'project', degraded: true };

describe('whoToTalkTo', () => {
  it('with Teamwork Graph: the assignee first, then team members, without duplicates', () => {
    const c = whoToTalkTo({ team: twg, assigneeAccountId: 'ben' });
    expect(c).toMatchObject({ team: 'Platform', source: 'twg' });
    expect(c.people.map((p) => [p.accountId, p.role])).toEqual([
      ['ben', 'assignee'],
      ['ana', 'member'],
      ['cy', 'member'],
      ['dee', 'member'],
      ['eve', 'member'],
      ['fay', 'member'],
    ]);
  });
  it('leaves out excluded people and caps members', () => {
    const c = whoToTalkTo({ team: twg, exclude: ['ana'], maxMembers: 2 });
    expect(c.people.map((p) => p.accountId)).toEqual(['ben', 'cy']);
  });
  it('Jira fallback: the assignee, else the project lead', () => {
    expect(
      whoToTalkTo({ team: jira, assigneeAccountId: 'ana', projectLeadAccountId: 'lead' }).people,
    ).toEqual([{ accountId: 'ana', role: 'assignee' }]);
    expect(whoToTalkTo({ team: jira, projectLeadAccountId: 'lead' })).toEqual({
      team: 'Platform',
      source: 'jira',
      people: [{ accountId: 'lead', role: 'project-lead' }],
    });
    expect(whoToTalkTo({}).people).toEqual([]);
  });
  it('members from a non-graph source are ignored', () => {
    const c = whoToTalkTo({ team: { ...jira, members: ['x'] }, assigneeAccountId: 'a' });
    expect(c.people).toEqual([{ accountId: 'a', role: 'assignee' }]);
  });
  it('looks up the project lead only when nobody else can be named', () => {
    expect(needsProjectLead(jira, undefined)).toBe(true);
    expect(needsProjectLead(jira, 'a')).toBe(false);
    expect(needsProjectLead(twg, undefined)).toBe(false);
  });
});

describe('talkToText', () => {
  it('names the team, the source and the roles', () => {
    expect(
      talkToText({
        team: 'Platform',
        source: 'Teamwork Graph',
        people: [
          { name: 'Ana', role: 'assignee' },
          { name: 'Ben', role: 'member' },
        ],
      }),
    ).toBe('Who to talk to (Platform team, from Teamwork Graph): Ana (assignee), Ben');
    expect(
      talkToText({
        team: 'Platform',
        source: 'Jira fallback',
        people: [{ name: 'Lee', role: 'project lead' }],
      }),
    ).toBe('Who to talk to (Platform team): Lee (project lead)');
    expect(talkToText({ source: 'Jira fallback', people: [] })).toBe(
      'Who to talk to: nobody is assigned and the project has no lead.',
    );
    expect(talkToText(undefined)).toBeUndefined();
  });
});
