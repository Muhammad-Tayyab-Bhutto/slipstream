import type { ResolveContext, TeamIssue, TeamResolver, TeamResult } from './types';

/**
 * Jira-only resolver: the Jira Team field first, then the admin's project label. Without either,
 * `team` stays empty and the engine treats issues in different projects as different teams.
 * Owner: the assignee, else the project lead.
 */
export class JiraFallbackResolver implements TeamResolver {
  readonly source = 'jira-field' as const;

  async isAvailable(): Promise<boolean> {
    return true;
  }

  async resolve(issue: TeamIssue, ctx: ResolveContext): Promise<TeamResult> {
    const owner = issue.assigneeAccountId
      ? { accountId: issue.assigneeAccountId, role: 'assignee' as const }
      : ctx.projectLeads?.[issue.project]
        ? { accountId: ctx.projectLeads[issue.project], role: 'project-lead' as const }
        : undefined;

    if (issue.jiraTeam?.name) {
      return { team: issue.jiraTeam, source: 'jira-field', owner, degraded: true };
    }
    const label = ctx.projectTeamLabels[issue.project]?.trim();
    if (label) return { team: { name: label }, source: 'project', owner, degraded: true };
    return { source: 'project', owner, degraded: true };
  }
}
