import { buildNotifyOwnerComment } from '../alerts/comment';
import { evaluateAround } from '../analysis/evaluate';
import type { EvaluateDeps } from '../analysis/evaluate';
import type { JiraClient } from '../jira/client';
import { jiraPath } from '../jira/path';
import type { ActionResult } from '../shared/dto';
import type { Repos } from '../storage';
import { isAtRisk } from '../engine';

export interface ActionDeps extends EvaluateDeps {
  repos: Pick<Repos, 'edges'>;
  /** Client that posts as the person who clicked (falls back to the app). */
  poster: JiraClient;
  baseUrl?: string;
}

/** "Mark accepted risk": alerts for this edge stay off until its blocker ETA changes again. */
export async function acceptRisk(
  blockerId: string,
  dependentId: string,
  deps: Pick<ActionDeps, 'repos'>,
): Promise<ActionResult> {
  const ok = await deps.repos.edges.acceptRisk(blockerId, dependentId);
  return ok
    ? {
        ok: true,
        message: 'Accepted. No more alerts for this dependency until the blocker date changes.',
      }
    : {
        ok: false,
        message:
          'This dependency is not tracked as at risk (or its project is not watched), so there is nothing to accept.',
      };
}

/** "Notify blocker owner": a structured comment on the blocker that mentions its assignee. */
export async function notifyOwner(
  blockerKey: string,
  note: string | undefined,
  deps: ActionDeps,
): Promise<ActionResult> {
  const out = await evaluateAround(blockerKey, deps);
  if (!out.ok)
    return {
      ok: false,
      message:
        out.reason === 'not-found'
          ? 'That issue could not be found.'
          : 'Jira did not answer. Try again.',
    };
  const ev = out.evaluation;
  const blockerId = ev.focus.facts.id;
  const dependents = ev.results
    .filter((r) => r.blockerId === blockerId && isAtRisk(r.severity))
    .map((r) => ev.issues.get(r.dependentId)?.facts.key)
    .filter((k): k is string => !!k);
  if (dependents.length === 0)
    return {
      ok: false,
      message: `Nothing is at risk because of ${ev.focus.facts.key} right now, so there is nobody to notify about.`,
    };
  const body = buildNotifyOwnerComment({
    owner: ev.focus.assigneeAccountId ? { accountId: ev.focus.assigneeAccountId } : undefined,
    blockerKey: ev.focus.facts.key,
    dependentKeys: dependents,
    baseUrl: deps.baseUrl,
    note,
  });
  const res = await deps.poster.post(jiraPath`/rest/api/3/issue/${blockerId}/comment`, { body });
  if (res.ok)
    return {
      ok: true,
      message: ev.focus.assigneeName
        ? `Comment posted on ${ev.focus.facts.key}, mentioning ${ev.focus.assigneeName}.`
        : `Comment posted on ${ev.focus.facts.key}. It has no assignee, so nobody was mentioned.`,
    };
  if (res.error.kind === 'forbidden')
    return { ok: false, message: 'You or the app are not allowed to comment on that issue.' };
  return { ok: false, message: 'The comment could not be posted. Try again in a moment.' };
}
