import type { TeamResult } from './types';

/**
 * "Who to talk to" about a blocker. Pure.
 * - Teamwork Graph connected: the blocker's assignee, then other members of the assignee's team.
 * - Otherwise (Jira fallback): the assignee, else the blocker project's lead.
 */
export interface Contact {
  accountId: string;
  role: 'assignee' | 'member' | 'project-lead';
}
export interface Contacts {
  /** Team name, when one is known. */
  team?: string;
  source: 'twg' | 'jira';
  people: Contact[];
}

export function whoToTalkTo(input: {
  team?: TeamResult;
  assigneeAccountId?: string;
  projectLeadAccountId?: string;
  /** People to leave out, for example whoever is already mentioned. */
  exclude?: string[];
  maxMembers?: number;
}): Contacts {
  const max = input.maxMembers ?? 5;
  const skip = new Set(input.exclude ?? []);
  const people: Contact[] = [];
  const add = (accountId: string | undefined, role: Contact['role']) => {
    if (!accountId || skip.has(accountId) || people.some((p) => p.accountId === accountId)) return;
    people.push({ accountId, role });
  };
  add(input.assigneeAccountId, 'assignee');
  const members = input.team?.source === 'twg' ? (input.team.members ?? []) : [];
  for (const m of members) {
    if (people.filter((p) => p.role === 'member').length >= max) break;
    add(m, 'member');
  }
  if (people.length === 0) add(input.projectLeadAccountId, 'project-lead');
  return {
    team: input.team?.team?.name,
    source: input.team?.source === 'twg' ? 'twg' : 'jira',
    people,
  };
}

/** Whether the project lead is worth looking up: only when nobody else can be named. */
export const needsProjectLead = (team: TeamResult | undefined, assigneeAccountId?: string) =>
  !assigneeAccountId && !(team?.source === 'twg' && team.members?.length);
