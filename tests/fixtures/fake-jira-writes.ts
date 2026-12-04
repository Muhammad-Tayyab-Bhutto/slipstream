/* eslint-disable @typescript-eslint/no-explicit-any -- loose request bodies in a test fake */
import type { CallOptions } from '../../src/jira/client';
import type { JiraError, JiraResult } from '../../src/jira/types';
import type { FakeJira } from './fake-jira';
import { SPRINT_FIELD } from './jira-payloads';

interface Project {
  id: string;
  key: string;
  name: string;
  properties: Record<string, unknown>;
  boardId: number;
  next: number;
}

export interface WriteSite {
  projects: Map<string, Project>;
  sprints: Map<
    number,
    {
      id: number;
      name: string;
      state: string;
      boardId: number;
      startDate?: string;
      endDate?: string;
    }
  >;
  versions: Map<string, { id: string; name: string; releaseDate?: string; project: string }>;
  /** Make a call fail: matched against `METHOD path` by prefix. */
  failOn(prefix: string, error?: JiraError): void;
  calls: string[];
}

const ok = <T>(data: T, status = 200): JiraResult<T> => ({ ok: true, status, data });
const err = (kind: JiraError['kind'], status: number): JiraResult<never> => ({
  ok: false,
  error: { kind, status, message: kind, attempts: 1 },
});

/** Teach the fake Jira the endpoints the demo seed uses: projects, boards, sprints, versions, issues, links. */
export function installWrites(jira: FakeJira, options: { hasSoftware?: boolean } = {}): WriteSite {
  const projects = new Map<string, Project>();
  const sprints: WriteSite['sprints'] = new Map();
  const versions: WriteSite['versions'] = new Map();
  const calls: string[] = [];
  const failures: { prefix: string; error: JiraError }[] = [];
  let nextId = 70_000;
  let nextSprint = 1;
  let nextVersion = 1;
  let nextBoard = 100;
  let nextLink = 1;

  const issueByKey = (key: string) => [...jira.issues.values()].find((i) => i.key === key);
  const issueFields = (i: { fields: Record<string, unknown> }) => i.fields;

  jira.use((path, o) => {
    const method = o.method ?? 'GET';
    const [pathname = '', query = ''] = path.split('?');
    const tag = `${method} ${pathname}`;
    calls.push(tag);
    const failure = failures.find((f) => tag.startsWith(f.prefix));
    if (failure) return { ok: false, error: failure.error };
    const body = (o.body ?? {}) as Record<string, any>;

    if (pathname === '/rest/agile/1.0/board' && method === 'GET') {
      if (options.hasSoftware === false) return err('forbidden', 403);
      const key = new URLSearchParams(query).get('projectKeyOrId');
      if (!key) return ok({ values: [] });
      const p = projects.get(key);
      return p ? ok({ values: [{ id: p.boardId, type: 'scrum' }] }) : err('client', 400);
    }
    let m = /^\/rest\/api\/3\/project\/([^/]+)$/.exec(pathname);
    if (m && method === 'GET') {
      const p = projects.get(decodeURIComponent(m[1] as string));
      return p ? ok({ id: p.id, key: p.key, name: p.name }) : err('not-found', 404);
    }
    if (m && method === 'DELETE') {
      const key = decodeURIComponent(m[1] as string);
      if (!projects.delete(key)) return err('not-found', 404);
      for (const [id, i] of [...jira.issues])
        if (i.key.startsWith(`${key}-`)) jira.issues.delete(id);
      return ok(undefined, 204);
    }
    m = /^\/rest\/api\/3\/project\/([^/]+)\/properties\/([^/]+)$/.exec(pathname);
    if (m) {
      const p = projects.get(decodeURIComponent(m[1] as string));
      if (!p) return err('not-found', 404);
      const prop = decodeURIComponent(m[2] as string);
      if (method === 'PUT') {
        p.properties[prop] = body;
        return ok(undefined, 200);
      }
      return prop in p.properties
        ? ok({ key: prop, value: p.properties[prop] })
        : err('not-found', 404);
    }
    if (pathname === '/rest/api/3/project' && method === 'POST') {
      if (projects.has(body.key)) return err('client', 400);
      const p: Project = {
        id: String(10_000 + projects.size),
        key: body.key,
        name: body.name,
        properties: {},
        boardId: nextBoard++,
        next: 1,
      };
      projects.set(p.key, p);
      return ok({ id: Number(p.id), key: p.key }, 201);
    }
    if (pathname === '/rest/api/3/version' && method === 'POST') {
      if (!projects.has(body.project)) return err('client', 400);
      const v = {
        id: String(nextVersion++),
        name: body.name,
        releaseDate: body.releaseDate,
        project: body.project,
      };
      versions.set(v.id, v);
      return ok({ id: v.id, name: v.name }, 201);
    }
    if (pathname === '/rest/agile/1.0/sprint' && method === 'POST') {
      const s = {
        id: nextSprint++,
        name: body.name,
        state: 'future',
        boardId: body.originBoardId,
        startDate: body.startDate,
        endDate: body.endDate,
      };
      sprints.set(s.id, s);
      return ok({ id: s.id }, 201);
    }
    m = /^\/rest\/agile\/1\.0\/sprint\/(\d+)$/.exec(pathname);
    if (m && method === 'POST') {
      const s = sprints.get(Number(m[1]));
      if (!s) return err('not-found', 404);
      Object.assign(s, {
        state: body.state ?? s.state,
        startDate: body.startDate ?? s.startDate,
        endDate: body.endDate ?? s.endDate,
      });
      for (const i of jira.issues.values()) {
        const field = issueFields(i)[SPRINT_FIELD] as
          { id: number; state: string; endDate?: string }[] | null;
        field?.forEach(
          (x) => x.id === s.id && Object.assign(x, { state: s.state, endDate: s.endDate }),
        );
      }
      return ok(undefined, 204);
    }
    m = /^\/rest\/agile\/1\.0\/sprint\/(\d+)\/issue$/.exec(pathname);
    if (m && method === 'POST') {
      const s = sprints.get(Number(m[1]));
      if (!s) return err('not-found', 404);
      for (const key of body.issues as string[]) {
        const i = issueByKey(key);
        if (!i) return err('client', 400);
        issueFields(i)[SPRINT_FIELD] = [
          { id: s.id, name: s.name, state: s.state, boardId: s.boardId, endDate: s.endDate },
        ];
      }
      return ok(undefined, 204);
    }
    if (pathname === '/rest/api/3/issue' && method === 'POST') {
      const f = body.fields as Record<string, any>;
      const p = projects.get(f.project.key);
      if (!p) return err('client', 400);
      const id = String(nextId++);
      const key = `${p.key}-${p.next++}`;
      const version = f.fixVersions?.[0]
        ? [...versions.values()].find(
            (v) => v.project === p.key && v.name === f.fixVersions[0].name,
          )
        : undefined;
      jira.issues.set(id, {
        id,
        key,
        fields: {
          summary: f.summary,
          issuetype: { name: f.issuetype.name },
          project: { id: p.id, key: p.key },
          status: { name: 'To Do', statusCategory: { key: 'new' } },
          duedate: f.duedate ?? null,
          [SPRINT_FIELD]: null,
          fixVersions: version
            ? [{ id: version.id, name: version.name, releaseDate: version.releaseDate }]
            : [],
          issuelinks: [],
          assignee: f.assignee
            ? { accountId: f.assignee.accountId, displayName: `Name of ${f.assignee.accountId}` }
            : null,
          reporter: { accountId: 'reporter' },
          labels: f.labels ?? [],
          updated: '2026-12-09T09:00:00.000+0000',
        },
      });
      return ok({ id, key }, 201);
    }
    m = /^\/rest\/api\/3\/issue\/([^/]+)$/.exec(pathname);
    if (m && method === 'PUT') {
      const i = issueByKey(decodeURIComponent(m[1] as string));
      if (!i) return err('not-found', 404);
      const fields = body.fields as Record<string, any>;
      if (fields.parent) {
        const parent = issueByKey(fields.parent.key);
        if (!parent) return err('client', 400);
        i.fields.parent = { id: parent.id, key: parent.key };
      }
      return ok(undefined, 204);
    }
    m = /^\/rest\/api\/3\/issue\/([^/]+)\/transitions$/.exec(pathname);
    if (m) {
      const i = issueByKey(decodeURIComponent(m[1] as string));
      if (!i) return err('not-found', 404);
      if (method === 'GET')
        return ok({
          transitions: [
            { id: '21', to: { statusCategory: { key: 'indeterminate' } } },
            { id: '31', to: { statusCategory: { key: 'done' } } },
          ],
        });
      (i.fields.status as { statusCategory: { key: string } }).statusCategory.key =
        body.transition.id === '21' ? 'indeterminate' : 'done';
      return ok(undefined, 204);
    }
    if (pathname === '/rest/api/3/issueLink' && method === 'POST') {
      const source = issueByKey(body.inwardIssue.key);
      const dest = issueByKey(body.outwardIssue.key);
      if (!source || !dest) return err('client', 400);
      const type = {
        id: '10000',
        name: body.type.name,
        inward: 'is blocked by',
        outward: 'blocks',
      };
      const id = `L${nextLink++}`;
      (source.fields.issuelinks as unknown[]).push({
        id,
        type,
        outwardIssue: { id: dest.id, key: dest.key },
      });
      (dest.fields.issuelinks as unknown[]).push({
        id,
        type,
        inwardIssue: { id: source.id, key: source.key },
      });
      return ok(undefined, 201);
    }
    return undefined;
  });

  return {
    projects,
    sprints,
    versions,
    calls,
    failOn: (prefix, error = { kind: 'server', status: 500, message: 'x', attempts: 1 }) =>
      void failures.push({ prefix, error }),
  };
}
void (null as unknown as CallOptions);
