import type { JiraResult } from './types';

export interface Paged<T> {
  items: T[];
  /** True when a limit stopped the loop before the last page. */
  truncated: boolean;
}

export interface PageLimits {
  maxItems?: number;
  maxPages?: number;
}

/** Offset pagination page shape (`startAt`, `total`, `isLast`) with a configurable item array. */
export interface OffsetPage<T> {
  items: T[];
  total?: number;
  isLast?: boolean;
}

/**
 * Pulls pages until the server says it is done or a limit is reached. `fetchPage` receives the
 * next `startAt`. Advances by the number of items actually returned, so short pages are safe.
 */
export async function paginateOffset<T>(
  fetchPage: (startAt: number) => Promise<JiraResult<OffsetPage<T>>>,
  limits: PageLimits = {},
): Promise<JiraResult<Paged<T>>> {
  const maxItems = limits.maxItems ?? 1000;
  const maxPages = limits.maxPages ?? 50;
  const items: T[] = [];
  let startAt = 0;
  for (let page = 0; page < maxPages; page++) {
    const res = await fetchPage(startAt);
    if (!res.ok) return res;
    const got = res.data.items;
    items.push(...got.slice(0, Math.max(0, maxItems - items.length)));
    startAt += got.length;
    const done =
      res.data.isLast === true ||
      got.length === 0 ||
      (res.data.total !== undefined && startAt >= res.data.total);
    if (done) return { ok: true, status: res.status, data: { items, truncated: false } };
    if (items.length >= maxItems) {
      return { ok: true, status: res.status, data: { items, truncated: true } };
    }
  }
  return { ok: true, status: 200, data: { items, truncated: true } };
}

/** Token pagination page shape (`nextPageToken`), as used by enhanced JQL search. */
export interface TokenPage<T> {
  items: T[];
  nextPageToken?: string;
  isLast?: boolean;
}

/** Follows `nextPageToken` until absent or `isLast`. A repeated token stops the loop (no infinite loops). */
export async function paginateToken<T>(
  fetchPage: (token: string | undefined) => Promise<JiraResult<TokenPage<T>>>,
  limits: PageLimits = {},
): Promise<JiraResult<Paged<T>>> {
  const maxItems = limits.maxItems ?? 1000;
  const maxPages = limits.maxPages ?? 50;
  const items: T[] = [];
  const seen = new Set<string>();
  let token: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const res = await fetchPage(token);
    if (!res.ok) return res;
    items.push(...res.data.items.slice(0, Math.max(0, maxItems - items.length)));
    const next = res.data.nextPageToken;
    if (res.data.isLast === true || !next || seen.has(next)) {
      return { ok: true, status: res.status, data: { items, truncated: false } };
    }
    if (items.length >= maxItems) {
      return { ok: true, status: res.status, data: { items, truncated: true } };
    }
    seen.add(next);
    token = next;
  }
  return { ok: true, status: 200, data: { items, truncated: true } };
}
