import type { ResolveContext, TeamIssue, TeamResolver, TeamResult } from './types';

/**
 * Teamwork Graph team resolver. Uses only curated queries (no raw Cypher, nothing to register):
 * `atlassianUserInTeams(userId)` for the assignee's teams and `atlassianTeamMembers(teamAri)` for
 * members. Calls run as the signed-in user, so this resolver is unavailable in triggers and
 * schedules, and missing scopes show up as empty results: both make the composite fall back to Jira.
 */

export interface TwgResponse {
  data?: Record<string, unknown> | null;
  errors?: unknown[];
}

/** One GraphQL call. Implementations may throw. */
export type TwgQuery = (query: string, variables?: Record<string, unknown>) => Promise<TwgResponse>;

export const USER_TEAMS_QUERY = `query slip_userTeams($userId: ID!) {
  atlassianUserInTeams(userId: $userId, first: 25) {
    edges { node { ... on AtlassianTeam { id displayName } } }
  }
}`;

export const TEAM_MEMBERS_QUERY = `query slip_teamMembers($teamAri: ID!) {
  atlassianTeamMembers(teamAri: $teamAri, first: 25) {
    edges { node { ... on AtlassianUser { id } } }
  }
}`;

/** Operation names must look like company_operation (company >= 3 chars, operation >= 4). */
export const ECHO_QUERY = 'query slip_echoCheck { echo(myString: "slipstream") }';

export const userAri = (accountId: string) => `ari:cloud:identity::user/${accountId}`;
/** Account id from a user ARI (`ari:cloud:identity::user/<accountId>`); a bare id is returned as is. */
export const accountIdOf = (ari: string): string => ari.slice(ari.lastIndexOf('/') + 1);
/** How many members are kept per team (enough for "who to talk to", small enough to cache). */
export const MAX_MEMBERS = 10;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

export interface TwgTeam {
  id: string;
  name: string;
}

/** Pull `{id, displayName}` nodes out of a connection. Anything unexpected yields fewer teams, never an exception. */
export function parseTeams(res: TwgResponse): TwgTeam[] {
  const conn = isObj(res.data) ? res.data.atlassianUserInTeams : undefined;
  const edges = isObj(conn) && Array.isArray(conn.edges) ? conn.edges : [];
  const out: TwgTeam[] = [];
  for (const e of edges) {
    const node = isObj(e) ? e.node : undefined;
    if (
      isObj(node) &&
      typeof node.id === 'string' &&
      typeof node.displayName === 'string' &&
      node.displayName.trim()
    ) {
      out.push({ id: node.id, name: node.displayName.trim() });
    }
  }
  return out;
}

export function parseMembers(res: TwgResponse): string[] {
  const conn = isObj(res.data) ? res.data.atlassianTeamMembers : undefined;
  const edges = isObj(conn) && Array.isArray(conn.edges) ? conn.edges : [];
  return edges
    .map((e) =>
      isObj(e) && isObj(e.node) && typeof e.node.id === 'string' ? e.node.id : undefined,
    )
    .filter((id): id is string => !!id);
}

/** Prefer the team the Jira Team field names (the ids share a suffix), else the first one the graph lists. */
export function pickTeam(teams: TwgTeam[], jiraTeamId?: string): TwgTeam | undefined {
  if (jiraTeamId) {
    const match = teams.find((t) => t.id === jiraTeamId || t.id.endsWith(`/${jiraTeamId}`));
    if (match) return match;
  }
  return teams[0];
}

export class TwgTeamResolver implements TeamResolver {
  readonly source = 'twg' as const;

  constructor(
    private readonly query: TwgQuery,
    /** Only true once the settings check proved the connection works. Until then the Jira fallback runs. */
    private readonly enabled: () => Promise<boolean> | boolean = () => true,
  ) {}

  async isAvailable(ctx: ResolveContext): Promise<boolean> {
    return ctx.userContext && (await this.enabled());
  }

  async resolve(issue: TeamIssue): Promise<TeamResult | undefined> {
    if (!issue.assigneeAccountId) return undefined;
    const res = await this.query(USER_TEAMS_QUERY, { userId: userAri(issue.assigneeAccountId) });
    if (res.errors?.length && !res.data) throw new Error('teamwork graph query failed');
    const team = pickTeam(parseTeams(res), issue.jiraTeam?.id);
    if (!team) return undefined;
    // Members are a bonus: a failure here keeps the team and leaves members out.
    let members: string[] | undefined;
    try {
      members = (await this.members(team.id)).map(accountIdOf).slice(0, MAX_MEMBERS);
    } catch {
      members = undefined;
    }
    return {
      team: { id: team.id, name: team.name },
      source: 'twg',
      owner: { accountId: issue.assigneeAccountId, role: 'assignee' },
      ...(members?.length ? { members } : {}),
      degraded: false,
    };
  }

  /** Member account ids of a team. Empty when the graph returns nothing. */
  async members(teamAri: string): Promise<string[]> {
    const res = await this.query(TEAM_MEMBERS_QUERY, { teamAri });
    return parseMembers(res);
  }
}

export type TwgState = 'connected' | 'empty-or-no-scope' | 'no-user-context' | 'error';

/**
 * Check the connection as the signed-in user: the echo query proves the API is reachable, the
 * user's own teams prove the scopes work (a missing scope returns an empty list, not an error).
 */
export async function probeTwg(
  query: TwgQuery,
  accountId: string | undefined,
): Promise<{ state: TwgState; teams: number; detail?: string }> {
  if (!accountId) return { state: 'no-user-context', teams: 0 };
  // Short reason for the settings page and logs; GraphQL error text never carries user data here.
  const reason = (e: unknown) =>
    String((e as { message?: unknown })?.message ?? e ?? 'unknown').slice(0, 160);
  try {
    const echo = await query(ECHO_QUERY);
    if (!echo.data || echo.errors?.length)
      return { state: 'error', teams: 0, detail: reason(echo.errors?.[0] ?? 'no data returned') };
    const res = await query(USER_TEAMS_QUERY, { userId: userAri(accountId) });
    if (res.errors?.length) return { state: 'error', teams: 0, detail: reason(res.errors[0]) };
    const teams = parseTeams(res);
    return teams.length > 0
      ? { state: 'connected', teams: teams.length }
      : { state: 'empty-or-no-scope', teams: 0 };
  } catch (e) {
    return { state: 'error', teams: 0, detail: reason(e) };
  }
}
