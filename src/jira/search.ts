import { paginateToken } from './paginate';
import type { Paged } from './paginate';
import type { JiraClient } from './client';
import type { JiraResult } from './types';

/**
 * Searches are always scoped to the projects chosen in settings, never site-wide. A site can hold
 * thousands of projects and sprints (the dev site's PLAT board alone has 2,659), so an empty
 * selection means "watch nothing", not "watch everything".
 */

/** The slice of settings that scopes a search. */
export interface WatchScope {
  projects: string[];
  linkTypes: { name: string }[];
}

const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,9}$/;

export const isProjectKey = (key: unknown): key is string =>
  typeof key === 'string' && PROJECT_KEY.test(key);

/** JQL string literal: wrapped in double quotes with backslash and quote escaped. */
export const jqlString = (value: string): string =>
  `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** Valid, de-duplicated project keys. Anything that is not a plain project key is dropped. */
export function watchedProjects(settings: Pick<WatchScope, 'projects'>): string[] {
  return [...new Set(settings.projects.filter(isProjectKey))];
}

/** An edge is tracked only when both of its projects are watched (no alerts into unwatched projects). */
export function isEdgeInScope(
  settings: Pick<WatchScope, 'projects'>,
  blockerProject: string,
  dependentProject: string,
): boolean {
  const watched = new Set(watchedProjects(settings));
  return watched.has(blockerProject) && watched.has(dependentProject);
}

/** True when events or analysis for this project should be processed at all. */
export const isProjectWatched = (
  settings: Pick<WatchScope, 'projects'>,
  project: string,
): boolean => watchedProjects(settings).includes(project);

const MAX_PROJECTS_PER_QUERY = 10;

/** One JQL per chunk of watched projects, restricted to the configured dependency link types. Empty if nothing is watched. */
export function buildRecomputeQueries(settings: WatchScope): string[] {
  const projects = watchedProjects(settings);
  const linkTypes = [
    ...new Set(settings.linkTypes.map((l) => l.name.trim()).filter((n) => n.length > 0)),
  ];
  if (projects.length === 0 || linkTypes.length === 0) return [];
  const queries: string[] = [];
  for (let i = 0; i < projects.length; i += MAX_PROJECTS_PER_QUERY) {
    const chunk = projects.slice(i, i + MAX_PROJECTS_PER_QUERY);
    queries.push(
      `project in (${chunk.join(', ')}) AND issueLinkType in (${linkTypes.map(jqlString).join(', ')}) ORDER BY created ASC`,
    );
  }
  return queries;
}

interface SearchPage {
  issues?: unknown[];
  nextPageToken?: string;
  isLast?: boolean;
}

/** One page of a scoped recompute query. The POST is read-only, so it is safe to retry. */
export function searchPage(
  client: JiraClient,
  jql: string,
  fields: string[],
  token: string | undefined,
  pageSize = 50,
): Promise<JiraResult<SearchPage>> {
  return client.post<SearchPage>(
    '/rest/api/3/search/jql',
    { jql, fields, maxResults: pageSize, ...(token ? { nextPageToken: token } : {}) },
    { idempotent: true },
  );
}

/** Every issue of the watched projects that has a configured dependency link, capped. */
export async function listWatchedIssues(
  client: JiraClient,
  settings: WatchScope,
  fields: string[],
  limits: { maxItems?: number; maxPages?: number } = {},
): Promise<JiraResult<Paged<unknown>>> {
  const items: unknown[] = [];
  let truncated = false;
  for (const jql of buildRecomputeQueries(settings)) {
    const res = await paginateToken<unknown>(
      async (token) => {
        const page = await searchPage(client, jql, fields, token);
        return page.ok
          ? {
              ok: true,
              status: page.status,
              data: {
                items: page.data.issues ?? [],
                nextPageToken: page.data.nextPageToken,
                isLast: page.data.isLast,
              },
            }
          : page;
      },
      { maxItems: (limits.maxItems ?? 1000) - items.length, maxPages: limits.maxPages },
    );
    if (!res.ok) return res;
    items.push(...res.data.items);
    truncated ||= res.data.truncated;
    if (items.length >= (limits.maxItems ?? 1000)) {
      truncated = true;
      break;
    }
  }
  return { ok: true, status: 200, data: { items, truncated } };
}
