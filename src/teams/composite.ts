import type { DegradedReason, ResolveContext, TeamIssue, TeamResolver, TeamResult } from './types';

/** Remembers Teamwork Graph answers so triggers (which have no user) can reuse them. */
export interface TeamCache {
  get(issue: TeamIssue, nowMs: number): Promise<TeamResult | undefined>;
  put(issue: TeamIssue, result: TeamResult, nowMs: number): Promise<void>;
}

/**
 * Tries resolvers in order (Teamwork Graph first, then the Jira fallback) and never throws.
 * - Teamwork Graph unavailable (no user context): use the cache, else fall back.
 * - Teamwork Graph returns nothing (missing scopes look like empty results) or fails: fall back.
 * Teamwork Graph answers are cached; the answer says whether it was degraded and why.
 */
export class CompositeTeamResolver {
  constructor(
    private readonly resolvers: TeamResolver[],
    private readonly cache?: TeamCache,
  ) {}

  async resolve(issue: TeamIssue, ctx: ResolveContext): Promise<TeamResult> {
    let reason: DegradedReason | undefined;

    for (const resolver of this.resolvers) {
      const isTwg = resolver.source === 'twg';
      try {
        if (!(await resolver.isAvailable(ctx))) {
          reason ??= isTwg ? 'no-user-context' : undefined;
          if (isTwg) {
            const cached = await this.safeCache(() => this.cache?.get(issue, ctx.nowMs));
            if (cached?.team) return { ...cached, degraded: false, fromCache: true };
          }
          continue;
        }
        const result = await resolver.resolve(issue, ctx);
        if (result?.team) {
          if (isTwg) await this.safeCache(() => this.cache?.put(issue, result, ctx.nowMs));
          return { ...result, degraded: !isTwg, ...(isTwg || !reason ? {} : { reason }) };
        }
        if (isTwg) reason ??= 'no-scope-or-empty';
        else if (result) return { ...result, degraded: true, ...(reason ? { reason } : {}) };
      } catch {
        if (isTwg) reason ??= 'error';
      }
    }
    return {
      source: 'project',
      degraded: true,
      ...(reason ? { reason } : { reason: 'not-found' as const }),
    };
  }

  private async safeCache<T>(fn: () => Promise<T> | undefined): Promise<T | undefined> {
    try {
      return await fn();
    } catch {
      return undefined; // a broken cache must never break resolution
    }
  }
}
