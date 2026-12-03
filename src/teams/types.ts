import type { TeamSource } from '../storage/records';

/** What a resolver needs to know about an issue. */
export interface TeamIssue {
  id: string;
  key: string;
  project: string;
  assigneeAccountId?: string;
  /** Value of the Jira Team field, when the field is on the issue. */
  jiraTeam?: { id?: string; name: string };
}

export interface ResolveContext {
  /** True when a signed-in user's identity is available (panel, dashboard, Rovo action). False in triggers and schedules. */
  userContext: boolean;
  nowMs: number;
  /** Admin-entered team label per project key. */
  projectTeamLabels: Record<string, string>;
  /** Project lead account id per project key, when known. */
  projectLeads?: Record<string, string>;
}

export type DegradedReason = 'no-user-context' | 'no-scope-or-empty' | 'error' | 'not-found';

export interface TeamResult {
  /** The team, when one is known. Absent for the project fallback without a label: the engine then compares projects. */
  team?: { id?: string; name: string };
  /** Which tier produced the answer. */
  source: TeamSource;
  owner?: { accountId?: string; role: 'assignee' | 'lead' | 'project-lead' };
  /** Team members (Teamwork Graph only). */
  members?: string[];
  /** True when Teamwork Graph was not used (so the UI shows "Jira fallback"). */
  degraded: boolean;
  reason?: DegradedReason;
  /** True when a cached Teamwork Graph answer was used instead of a live call. */
  fromCache?: boolean;
}

export interface TeamResolver {
  readonly source: TeamSource;
  /** Cheap check, for example "do we have a user context". */
  isAvailable(ctx: ResolveContext): Promise<boolean>;
  /** Returns undefined when this resolver has nothing for the issue. May throw; the composite catches. */
  resolve(issue: TeamIssue, ctx: ResolveContext): Promise<TeamResult | undefined>;
}
