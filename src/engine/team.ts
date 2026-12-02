import type { IssueFacts, TeamRef } from './types';

/**
 * Two issues are in different teams when their resolved teams differ. When neither has a
 * team, different projects count as different teams. When only one has a team, they differ.
 */
export function isCrossTeam(
  a: { team?: TeamRef; project: string },
  b: { team?: TeamRef; project: string },
): boolean {
  if (!a.team && !b.team) return a.project !== b.project;
  if (!a.team || !b.team) return true;
  if (a.team.id && b.team.id) return a.team.id !== b.team.id;
  return a.team.name.trim().toLowerCase() !== b.team.name.trim().toLowerCase();
}

export function teamLabel(team: TeamRef | undefined, facts: Pick<IssueFacts, 'project'>): string {
  return team?.name ?? `project ${facts.project}`;
}
