import type { MetaRepo } from '../storage';
import type { TeamCache } from './composite';
import type { TeamIssue, TeamResult } from './types';

/**
 * Teamwork Graph answers by assignee, kept for 24 hours so triggers and schedules (which have no
 * user and so cannot call the graph) can still show the graph's team. Stores team names, team ids and member account ids only.
 */
export function metaTeamCache(meta: Pick<MetaRepo, 'userTeamCache'>): TeamCache {
  return {
    async get(issue: TeamIssue, nowMs: number): Promise<TeamResult | undefined> {
      if (!issue.assigneeAccountId) return undefined;
      const hit = await meta.userTeamCache.get(issue.assigneeAccountId, nowMs);
      if (!hit) return undefined;
      return {
        team: { id: hit.id, name: hit.name },
        ...(hit.members?.length ? { members: hit.members } : {}),
        source: 'twg',
        owner: { accountId: issue.assigneeAccountId, role: 'assignee' },
        degraded: false,
        fromCache: true,
      };
    },
    async put(issue: TeamIssue, result: TeamResult, nowMs: number): Promise<void> {
      if (!issue.assigneeAccountId || !result.team) return;
      await meta.userTeamCache.set(
        issue.assigneeAccountId,
        {
          id: result.team.id,
          name: result.team.name,
          ...(result.members?.length ? { members: result.members } : {}),
          fetchedAt: nowMs,
        },
        nowMs,
      );
    },
  };
}
