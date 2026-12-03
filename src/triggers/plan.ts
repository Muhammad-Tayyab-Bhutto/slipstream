import type { LinkTypeConfig } from '../engine';
import { edgeFromLinkEvent } from '../jira/map';
import type { EdgeRef } from '../jira/map';
import { isProjectWatched, watchedProjects } from '../jira/search';
import type { WatchScope } from '../jira/search';

/**
 * Decides what an incoming Jira event means. Pure: no I/O. Payload shapes were verified live
 * (docs/VERIFIED.md): changelog items carry `fieldId`; sprint items have `field: "Sprint"` and the
 * custom field id; link events carry `sourceIssueId` (the blocker for Blocks) and `destinationIssueId`.
 */

export type EventAction =
  | { type: 'analyze-issue'; issueId: string; issueKey?: string }
  | { type: 'link-created'; edge: EdgeRef }
  | { type: 'link-deleted'; edge: EdgeRef }
  | { type: 'issue-deleted'; issueId: string };

export interface Plan {
  actions: EventAction[];
  /** Why nothing was queued, for logs. */
  skipped?:
    | 'no-projects-watched'
    | 'unwatched-project'
    | 'irrelevant-change'
    | 'unknown-event'
    | 'unconfigured-link-type'
    | 'malformed';
}

export interface PlanContext {
  settings: WatchScope & { linkTypes: LinkTypeConfig[] };
  sprintFieldId?: string;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const idString = (v: unknown): string | undefined =>
  typeof v === 'string' && v !== '' ? v : typeof v === 'number' ? String(v) : undefined;

export interface ChangeItem {
  field?: string;
  fieldId?: string;
  fieldtype?: string;
}

/** Changelog items reduced to identity fields. Avoids `item.toString`, which is absent on sprint items and then resolves to Object.prototype.toString. */
export function changeItems(event: Obj): ChangeItem[] {
  const changelog = isObj(event.changelog) ? event.changelog : undefined;
  const items = changelog && Array.isArray(changelog.items) ? changelog.items : [];
  return items.filter(isObj).map((i) => ({
    field: typeof i.field === 'string' ? i.field : undefined,
    fieldId: typeof i.fieldId === 'string' ? i.fieldId : undefined,
    fieldtype: typeof i.fieldtype === 'string' ? i.fieldtype : undefined,
  }));
}

/** Fields whose change can move an ETA or a status. Sprint is matched by its discovered field id, else by name. */
export function isRelevantChange(items: ChangeItem[], sprintFieldId: string | undefined): boolean {
  return items.some(
    (i) =>
      i.fieldId === 'duedate' ||
      i.fieldId === 'status' ||
      i.fieldId === 'fixVersions' ||
      (sprintFieldId !== undefined && i.fieldId === sprintFieldId) ||
      (i.fieldtype === 'custom' && i.field === 'Sprint'),
  );
}

export function planEvent(event: unknown, ctx: PlanContext): Plan {
  if (!isObj(event) || typeof event.eventType !== 'string')
    return { actions: [], skipped: 'malformed' };
  if (watchedProjects(ctx.settings).length === 0)
    return { actions: [], skipped: 'no-projects-watched' };

  switch (event.eventType) {
    case 'avi:jira:updated:issue': {
      const issue = isObj(event.issue) ? event.issue : undefined;
      const issueId = issue ? idString(issue.id) : undefined;
      if (!issue || !issueId) return { actions: [], skipped: 'malformed' };
      if (!isRelevantChange(changeItems(event), ctx.sprintFieldId))
        return { actions: [], skipped: 'irrelevant-change' };
      const fields = isObj(issue.fields) ? issue.fields : undefined;
      const project =
        fields && isObj(fields.project) && typeof fields.project.key === 'string'
          ? fields.project.key
          : undefined;
      if (project !== undefined && !isProjectWatched(ctx.settings, project))
        return { actions: [], skipped: 'unwatched-project' };
      return {
        actions: [
          {
            type: 'analyze-issue',
            issueId,
            issueKey: typeof issue.key === 'string' ? issue.key : undefined,
          },
        ],
      };
    }
    case 'avi:jira:deleted:issue': {
      const issueId = isObj(event.issue) ? idString(event.issue.id) : undefined;
      return issueId
        ? { actions: [{ type: 'issue-deleted', issueId }] }
        : { actions: [], skipped: 'malformed' };
    }
    case 'avi:jira:created:issuelink':
    case 'avi:jira:deleted:issuelink': {
      const edge = edgeFromLinkEvent(event, ctx.settings.linkTypes);
      if (!edge)
        return {
          actions: [],
          skipped: isObj(event.issueLinkType) ? 'unconfigured-link-type' : 'malformed',
        };
      const type =
        event.eventType === 'avi:jira:created:issuelink' ? 'link-created' : 'link-deleted';
      return { actions: [{ type, edge }] };
    }
    default:
      return { actions: [], skipped: 'unknown-event' };
  }
}
