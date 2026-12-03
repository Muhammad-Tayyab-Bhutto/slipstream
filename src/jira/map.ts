import type {
  Edge,
  IssueFacts,
  LinkTypeConfig,
  SprintFacts,
  StatusCategory,
  VersionFacts,
} from '../engine';
import { normalizeTimestamp, toSiteDate } from './dates';

/**
 * Maps Jira REST v3 issue JSON to engine input. Shapes were captured from a live site
 * (see docs/VERIFIED.md). Everything is read defensively: a missing or odd field yields a
 * sensible default, never an exception.
 */

export interface MapContext {
  sprintFieldId?: string;
  teamFieldId?: string;
  /** IANA time zone of the site (from serverInfo). Sprint instants are converted to dates in it. */
  timeZone?: string;
  /** Used when `updated` is missing or unreadable, so such an issue is never reported stale. */
  nowIso: string;
}

export interface LinkEntry {
  linkId: string;
  typeName: string;
  /** `outward`: this issue "<outward text>" the other one (for Blocks: this issue blocks it). */
  direction: 'outward' | 'inward';
  other: { id: string; key: string };
}

export interface MappedIssue {
  facts: IssueFacts;
  summary: string;
  assigneeAccountId?: string;
  /** Display name, for the UI only. Never logged. */
  assigneeName?: string;
  reporterAccountId?: string;
  team?: { id?: string; name: string };
  /** Parent (epic) reference. Its dates need a second fetch, then `attachParent`. */
  parentRef?: { id: string; key: string };
  links: LinkEntry[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const idString = (v: unknown): string | undefined =>
  typeof v === 'string' && v !== '' ? v : typeof v === 'number' ? String(v) : undefined;

/** Fields to request so `mapIssue` has everything it needs. */
export function issueFieldList(ctx: Pick<MapContext, 'sprintFieldId' | 'teamFieldId'>): string[] {
  return [
    'summary',
    'status',
    'duedate',
    'fixVersions',
    'parent',
    'issuelinks',
    'assignee',
    'reporter',
    'project',
    'updated',
    'resolution',
    'issuetype',
    ...(ctx.sprintFieldId ? [ctx.sprintFieldId] : []),
    ...(ctx.teamFieldId ? [ctx.teamFieldId] : []),
  ];
}

function statusCategory(fields: Obj): StatusCategory {
  const key =
    isObj(fields.status) && isObj(fields.status.statusCategory)
      ? fields.status.statusCategory.key
      : undefined;
  if (key === 'done') return 'done';
  if (key === 'indeterminate') return 'indeterminate';
  return 'new'; // "new" and Jira's "undefined" category both mean not started
}

function mapSprints(value: unknown, timeZone: string | undefined): SprintFacts[] {
  if (!Array.isArray(value)) return [];
  const out: SprintFacts[] = [];
  for (const s of value) {
    if (!isObj(s)) continue;
    const id = Number(s.id);
    const state = typeof s.state === 'string' ? s.state.toLowerCase() : '';
    if (!Number.isInteger(id) || (state !== 'active' && state !== 'future' && state !== 'closed'))
      continue;
    out.push({ id, state, endDate: toSiteDate(s.endDate, timeZone) });
  }
  return out;
}

function mapVersions(value: unknown, timeZone: string | undefined): VersionFacts[] {
  if (!Array.isArray(value)) return [];
  const out: VersionFacts[] = [];
  for (const v of value) {
    if (!isObj(v)) continue;
    const id = idString(v.id);
    if (!id) continue;
    out.push({ id, name: str(v.name) ?? id, releaseDate: toSiteDate(v.releaseDate, timeZone) });
  }
  return out;
}

function mapLinks(value: unknown): LinkEntry[] {
  if (!Array.isArray(value)) return [];
  const out: LinkEntry[] = [];
  for (const l of value) {
    if (!isObj(l) || !isObj(l.type)) continue;
    const typeName = str(l.type.name);
    const linkId = idString(l.id);
    const outward = isObj(l.outwardIssue) ? l.outwardIssue : undefined;
    const inward = isObj(l.inwardIssue) ? l.inwardIssue : undefined;
    const otherObj = outward ?? inward;
    const otherId = otherObj ? idString(otherObj.id) : undefined;
    const otherKey = otherObj ? str(otherObj.key) : undefined;
    if (!typeName || !linkId || !otherId || !otherKey) continue;
    out.push({
      linkId,
      typeName,
      direction: outward ? 'outward' : 'inward',
      other: { id: otherId, key: otherKey },
    });
  }
  return out;
}

/** Returns undefined only when the payload has no usable id and key. */
export function mapIssue(raw: unknown, ctx: MapContext): MappedIssue | undefined {
  if (!isObj(raw)) return undefined;
  const id = idString(raw.id);
  const key = str(raw.key);
  const fields = isObj(raw.fields) ? raw.fields : {};
  if (!id || !key) return undefined;

  const project = isObj(fields.project) ? str(fields.project.key) : undefined;
  const sprintValue = ctx.sprintFieldId ? fields[ctx.sprintFieldId] : undefined;
  const teamValue = ctx.teamFieldId ? fields[ctx.teamFieldId] : undefined;
  const parent = isObj(fields.parent) ? fields.parent : undefined;
  const parentId = parent ? idString(parent.id) : undefined;
  const parentKey = parent ? str(parent.key) : undefined;
  const team =
    isObj(teamValue) && str(teamValue.name)
      ? { id: idString(teamValue.id), name: teamValue.name as string }
      : undefined;

  const facts: IssueFacts = {
    id,
    key,
    project: project ?? key.split('-')[0] ?? '',
    statusCategory: statusCategory(fields),
    dueDate: toSiteDate(fields.duedate, ctx.timeZone),
    sprints: mapSprints(sprintValue, ctx.timeZone),
    fixVersions: mapVersions(fields.fixVersions, ctx.timeZone),
    updatedAt: normalizeTimestamp(fields.updated, ctx.nowIso),
  };
  return {
    facts,
    summary: str(fields.summary) ?? key,
    assigneeAccountId: isObj(fields.assignee) ? str(fields.assignee.accountId) : undefined,
    assigneeName: isObj(fields.assignee) ? str(fields.assignee.displayName) : undefined,
    reporterAccountId: isObj(fields.reporter) ? str(fields.reporter.accountId) : undefined,
    team,
    parentRef: parentId && parentKey ? { id: parentId, key: parentKey } : undefined,
    links: mapLinks(fields.issuelinks),
  };
}

/** Give an issue its parent (epic) facts so the ETA can fall back to the epic. */
export function attachParent(issue: IssueFacts, parent: IssueFacts | undefined): IssueFacts {
  return parent ? { ...issue, parent } : issue;
}

export interface EdgeRef extends Edge {
  blockerKey?: string;
  dependentKey?: string;
  linkId?: string;
  linkType: string;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const findType = (types: LinkTypeConfig[], name: string) =>
  types.find((t) => sameName(t.name, name));

/**
 * Dependency edges that an issue's own link list implies. For a link type whose blocker side is
 * `outward` (Blocks), an `outwardIssue` entry means this issue blocks the other one and an
 * `inwardIssue` entry means this issue is blocked by it. Self links and duplicates are dropped.
 */
export function edgesFromLinks(
  self: { id: string; key: string },
  links: LinkEntry[],
  types: LinkTypeConfig[],
): EdgeRef[] {
  const out = new Map<string, EdgeRef>();
  for (const l of links) {
    const type = findType(types, l.typeName);
    if (!type || l.other.id === self.id) continue;
    const selfIsBlocker = l.direction === type.blockerSide;
    const edge: EdgeRef = selfIsBlocker
      ? {
          blockerId: self.id,
          dependentId: l.other.id,
          blockerKey: self.key,
          dependentKey: l.other.key,
          linkId: l.linkId,
          linkType: type.name,
        }
      : {
          blockerId: l.other.id,
          dependentId: self.id,
          blockerKey: l.other.key,
          dependentKey: self.key,
          linkId: l.linkId,
          linkType: type.name,
        };
    out.set(`${edge.blockerId}>${edge.dependentId}`, edge);
  }
  return [...out.values()];
}

/**
 * Edge implied by an `avi:jira:created|deleted:issuelink` event. Verified live: Jira stores a link
 * as "source <outward text> destination", so for Blocks the source is the blocker.
 */
export function edgeFromLinkEvent(
  event: {
    id?: unknown;
    sourceIssueId?: unknown;
    destinationIssueId?: unknown;
    issueLinkType?: unknown;
  },
  types: LinkTypeConfig[],
): EdgeRef | undefined {
  const source = idString(event.sourceIssueId);
  const destination = idString(event.destinationIssueId);
  const typeName = isObj(event.issueLinkType) ? str(event.issueLinkType.name) : undefined;
  if (!source || !destination || source === destination || !typeName) return undefined;
  const type = findType(types, typeName);
  if (!type) return undefined;
  const [blockerId, dependentId] =
    type.blockerSide === 'outward' ? [source, destination] : [destination, source];
  return { blockerId, dependentId, linkId: idString(event.id), linkType: type.name };
}
