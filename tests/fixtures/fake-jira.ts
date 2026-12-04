import type { Edge, IssueFacts } from '../../src/engine';
import type { JiraClient } from '../../src/jira/client';
import type { CallOptions } from '../../src/jira/client';
import type { JiraError, JiraResult } from '../../src/jira/types';
import { SPRINT_FIELD } from './jira-payloads';

type Raw = { id: string; key: string; fields: Record<string, unknown> };

/** Builds REST v3 issue JSON (live shapes) from engine facts plus links. */
export function rawIssue(
  facts: IssueFacts,
  extra: {
    links?: unknown[];
    assignee?: string;
    team?: { id: string; name: string };
    parent?: { id: string; key: string };
  } = {},
): Raw {
  return {
    id: facts.id,
    key: facts.key,
    fields: {
      summary: `Summary of ${facts.key}`,
      issuetype: { name: 'Task' },
      project: { id: `p-${facts.project}`, key: facts.project },
      status: { name: 'x', statusCategory: { key: facts.statusCategory } },
      duedate: facts.dueDate ?? null,
      [SPRINT_FIELD]: facts.sprints.length
        ? facts.sprints.map((s) => ({
            id: s.id,
            name: `S${s.id}`,
            state: s.state,
            boardId: 1,
            endDate: s.endDate
              ? s.endDate.includes('T')
                ? s.endDate
                : `${s.endDate}T17:00:00.000Z`
              : undefined,
          }))
        : null,
      fixVersions: facts.fixVersions.map((v) => ({
        id: v.id,
        name: v.name,
        releaseDate: v.releaseDate,
      })),
      issuelinks: extra.links ?? [],
      assignee: extra.assignee
        ? { accountId: extra.assignee, displayName: `Name of ${extra.assignee}` }
        : null,
      reporter: { accountId: `reporter-${facts.key}` },
      customfield_10001: extra.team ?? undefined,
      parent: extra.parent ? { id: extra.parent.id, key: extra.parent.key } : undefined,
      updated: '2026-12-09T09:00:00.000+0000',
    },
  };
}

export interface FakeJira extends JiraClient {
  issues: Map<string, Raw>;
  /** Replace or add an issue. */
  put_(raw: Raw): void;
  remove(id: string): void;
  /** Make `id` invisible to the app without deleting it. */
  hide(id: string): void;
  /** Fail the next calls with this error (n calls). */
  failNext(error: JiraError, n?: number): void;
  log: string[];
  /** Comments posted through POST /issue/{id}/comment. */
  comments: { issueId: string; body: unknown }[];
  /** Fail the next comment posts with this error. */
  failComments(error: JiraError, n?: number): void;
  /** Register a handler consulted before the built-in routes. Return undefined to pass. */
  use(handler: (path: string, options: CallOptions) => JiraResult<unknown> | undefined): void;
  /** Every JQL string searched, in order. */
  searches: string[];
  /** Canned GET responses for other paths (fields, serverInfo). */
  routes: Map<string, unknown>;
  setLinks(edges: Edge[], keys: Map<string, string>, type?: string): void;
}

/** In-memory Jira: serves GET /issue/{id|key} and POST /search/jql with `id in (...)`. */
export function createFakeJira(): FakeJira {
  const issues = new Map<string, Raw>();
  const hidden = new Set<string>();
  const log: string[] = [];
  const routes = new Map<string, unknown>();
  const comments: { issueId: string; body: unknown }[] = [];
  const searches: string[] = [];
  const handlers: ((path: string, options: CallOptions) => JiraResult<unknown> | undefined)[] = [];
  let commentFailures: { error: JiraError; n: number } | undefined;
  let failures: { error: JiraError; n: number } | undefined;
  let requests = 0;

  const err = (kind: JiraError['kind'], status: number): JiraResult<never> => ({
    ok: false,
    error: { kind, status, message: kind, attempts: 1 },
  });
  const find = (idOrKey: string): Raw | undefined => {
    const direct = issues.get(idOrKey) ?? [...issues.values()].find((i) => i.key === idOrKey);
    return direct && !hidden.has(direct.id) ? direct : undefined;
  };

  async function request<T>(path: string, options: CallOptions = {}): Promise<JiraResult<T>> {
    requests++;
    log.push(`${options.method ?? 'GET'} ${path.split('?')[0]}`);
    if (failures && failures.n > 0) {
      failures.n--;
      return { ok: false, error: failures.error };
    }
    for (const h of handlers) {
      const handled = h(path, options);
      if (handled) return handled as JiraResult<T>;
    }
    const commentMatch = /^\/rest\/api\/3\/issue\/([^/?]+)\/comment$/.exec(path);
    if (commentMatch && options.method === 'POST') {
      if (commentFailures && commentFailures.n > 0) {
        commentFailures.n--;
        return { ok: false, error: commentFailures.error };
      }
      const target = find(decodeURIComponent(commentMatch[1] as string));
      if (!target) return err('not-found', 404);
      comments.push({ issueId: target.id, body: (options.body as { body: unknown }).body });
      return { ok: true, status: 201, data: { id: `c${comments.length}` } as T };
    }
    const route = routes.get(path.split('?')[0] ?? path);
    if (route !== undefined && (options.method ?? 'GET') === 'GET')
      return { ok: true, status: 200, data: structuredClone(route) as T };
    const issueMatch = /^\/rest\/api\/3\/issue\/([^/?]+)/.exec(path);
    if (issueMatch && (options.method ?? 'GET') === 'GET') {
      const found = find(decodeURIComponent(issueMatch[1] as string));
      return found
        ? { ok: true, status: 200, data: structuredClone(found) as T }
        : err('not-found', 404);
    }
    if (path === '/rest/api/3/search/jql' && options.method === 'POST') {
      const body = options.body as { jql: string; maxResults?: number; nextPageToken?: string };
      const jql = body.jql;
      searches.push(jql);
      const scoped = /^project in \(([^)]*)\) AND issueLinkType in \(([^)]*)\)/.exec(jql);
      if (scoped) {
        const projects = (scoped[1] ?? '').split(',').map((x) => x.trim());
        const types = (scoped[2] ?? '').split(',').map((x) => x.trim().replace(/^"|"$/g, ''));
        const all = [...issues.values()].filter(
          (i) =>
            !hidden.has(i.id) &&
            projects.includes((i.fields.project as { key: string }).key) &&
            (i.fields.issuelinks as { type: { name: string } }[]).some((l) =>
              types.includes(l.type.name),
            ),
        );
        const size = body.maxResults ?? 50;
        const from = body.nextPageToken ? Number(body.nextPageToken) : 0;
        const page = all.slice(from, from + size);
        const more = from + size < all.length;
        return {
          ok: true,
          status: 200,
          data: {
            issues: structuredClone(page),
            ...(more ? { nextPageToken: String(from + size) } : {}),
            isLast: !more,
          } as T,
        };
      }
      const m = /^id in \(([^)]*)\)$/.exec(jql);
      if (!m) return err('client', 400);
      const ids = (m[1] ?? '').split(',').map((s) => s.trim());
      const found = ids.map((id) => find(id)).filter((i): i is Raw => !!i);
      return { ok: true, status: 200, data: { issues: structuredClone(found), isLast: true } as T };
    }
    return err('client', 400);
  }

  const client: FakeJira = {
    issues,
    log,
    routes,
    searches,
    use: (h) => void handlers.push(h),
    comments,
    failComments: (error, n = 1) => void (commentFailures = { error, n }),
    request,
    get: (path) => request(path),
    post: (path, body, o) => request(path, { ...o, method: 'POST', body }),
    put: (path, body) => request(path, { method: 'PUT', body }),
    delete: (path) => request(path, { method: 'DELETE' }) as Promise<JiraResult<undefined>>,
    stats: () => ({ requests, retries: 0 }),
    put_: (raw) => void issues.set(raw.id, raw),
    remove: (id) => void issues.delete(id),
    hide: (id) => void hidden.add(id),
    failNext: (error, n = 1) => void (failures = { error, n }),
    setLinks(edges, keys, type = 'Blocks') {
      for (const raw of issues.values()) raw.fields.issuelinks = [];
      edges.forEach((e, i) => {
        const t = { id: '10000', name: type, inward: 'is blocked by', outward: 'blocks' };
        const blocker = issues.get(e.blockerId);
        const dependent = issues.get(e.dependentId);
        if (!blocker || !dependent) return;
        (blocker.fields.issuelinks as unknown[]).push({
          id: `L${i}`,
          type: t,
          outwardIssue: { id: dependent.id, key: dependent.key },
        });
        (dependent.fields.issuelinks as unknown[]).push({
          id: `L${i}`,
          type: t,
          inwardIssue: { id: blocker.id, key: blocker.key },
        });
        void keys;
      });
    },
  };
  return client;
}
