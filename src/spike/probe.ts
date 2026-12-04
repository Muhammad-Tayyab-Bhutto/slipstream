import { kvs } from '@forge/kvs';
import { createJiraClient } from '../jira/client';
import { forgeRequester } from '../jira/forge';
import { jiraPath, withQuery } from '../jira/path';
import { log } from './log';
import { storageSelfTest } from './selftest';
import { createForgeStorage } from '../storage/forge';
import { analyzeConsumer, onJiraEvent } from '../triggers/wire';
import { getPanelData } from '../services/panel';
import { getDashboard } from '../services/dashboard';
import { ensureFieldIds } from '../analysis/fields';
import { CompositeTeamResolver, JiraFallbackResolver } from '../teams';
import { createRepos } from '../storage';
import { rewindSlip, simulateSlip } from '../demo/actions';
import { demoStatus, requestLoad, requestReset } from '../demo/runner';
import { buildDemoDeps } from '../demo/wire';

type Query = Record<string, string[]>;
const one = (q: Query, k: string): string => q[k]?.[0] ?? '';

const adf = (text: string) => ({
  type: 'doc',
  version: 1,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

export async function spikeProbe(req: { queryParameters: Query }): Promise<{ outputKey: string }> {
  const q = req.queryParameters ?? {};
  const op = one(q, 'op');
  const client = createJiraClient({ request: forgeRequester('app'), maxAttempts: 2 });
  const report = (r: unknown) => log(`PROBE ${op}`, r);

  async function fieldIds() {
    const r =
      await client.get<{ id: string; name: string; schema?: { custom?: string; type?: string } }[]>(
        '/rest/api/3/field',
      );
    if (!r.ok)
      return { error: r.error, sprintFieldId: undefined, teamIds: [] as string[], desc: '' };
    const sprint = r.data.find((f) => f.schema?.custom === 'com.pyxis.greenhopper.jira:gh-sprint');
    const team = r.data.filter(
      (f) => f.schema?.type === 'team' || /atlassian-team|rm-teams/.test(f.schema?.custom ?? ''),
    );
    return {
      error: undefined,
      sprintFieldId: sprint?.id,
      teamIds: team.map((f) => f.id),
      desc: team.map((f) => [f.id, f.name, f.schema?.custom, f.schema?.type].join('|')).join('; '),
    };
  }

  try {
    switch (op) {
      case 'whoami':
        report(await client.get('/rest/api/3/myself'));
        break;
      case 'projects': {
        const r = await client.get<{ values: Record<string, unknown>[]; total: number }>(
          withQuery('/rest/api/3/project/search', { maxResults: 50 }),
        );
        report(
          r.ok
            ? {
                total: r.data.total,
                projects: r.data.values
                  .map((p) => [p.key, p.projectTypeKey, p.style, p.simplified].join('|'))
                  .join('; '),
              }
            : r,
        );
        break;
      }
      case 'boardsAll': {
        const r = await client.get<{
          values: { id: number; name: string; type: string; location?: { projectKey?: string } }[];
        }>(withQuery('/rest/agile/1.0/board', { maxResults: 50 }));
        report(
          r.ok
            ? r.data.values
                .map((b) => [b.id, b.type, b.location?.projectKey, b.name].join('|'))
                .join('; ')
            : r,
        );
        break;
      }
      case 'serverinfo':
        report(await client.get('/rest/api/3/serverInfo'));
        break;
      case 'fields': {
        const ids = await fieldIds();
        report({ sprintFieldId: ids.sprintFieldId, teamFields: ids.desc, error: ids.error });
        break;
      }
      case 'linktypes': {
        const r = await client.get<{
          issueLinkTypes: { id: string; name: string; inward: string; outward: string }[];
        }>('/rest/api/3/issueLinkType');
        report(
          r.ok
            ? r.data.issueLinkTypes
                .map((t) => [t.id, t.name, `out:${t.outward}`, `in:${t.inward}`].join('|'))
                .join('; ')
            : r,
        );
        break;
      }
      case 'issue': {
        const ids = await fieldIds();
        const extra = [
          (ids as { sprintFieldId?: string }).sprintFieldId,
          ...((ids as { teamCandidates?: { id: string }[] }).teamCandidates ?? []).map((t) => t.id),
        ].filter(Boolean) as string[];
        const fields = [
          'summary',
          'status',
          'duedate',
          'fixVersions',
          'parent',
          'issuelinks',
          'assignee',
          'project',
          'updated',
          'resolution',
          'issuetype',
          ...extra,
        ];
        report({
          fieldsAsked: fields,
          result: await client.get(
            withQuery(jiraPath`/rest/api/3/issue/${one(q, 'key')}`, { fields }),
          ),
        });
        break;
      }
      case 'agileIssue':
        report(
          await client.get(
            withQuery(jiraPath`/rest/agile/1.0/issue/${one(q, 'key')}`, {
              fields: 'sprint,closedSprints,epic,status',
            }),
          ),
        );
        break;
      case 'boards':
        report(
          await client.get(
            withQuery('/rest/agile/1.0/board', { projectKeyOrId: one(q, 'project') }),
          ),
        );
        break;
      case 'sprints':
        report(
          await client.get(
            withQuery(jiraPath`/rest/agile/1.0/board/${one(q, 'board')}/sprint`, {
              state: 'active,future,closed',
              maxResults: 10,
            }),
          ),
        );
        break;
      case 'search': {
        // First page of one item, then follow the token, to see the pagination envelope.
        const body = {
          jql: one(q, 'jql') || 'order by created DESC',
          fields: ['summary', 'status'],
          maxResults: 1,
        };
        const first = await client.post<Record<string, unknown>>('/rest/api/3/search/jql', body, {
          idempotent: true,
        });
        let second: unknown = 'no token';
        if (first.ok && typeof first.data.nextPageToken === 'string') {
          second = await client.post(
            '/rest/api/3/search/jql',
            { ...body, nextPageToken: first.data.nextPageToken },
            { idempotent: true },
          );
        }
        report({ first, second });
        break;
      }
      case 'searchOld':
        report(
          await client.get(
            withQuery('/rest/api/3/search', { jql: 'order by created DESC', maxResults: 1 }),
          ),
        );
        break;
      case 'createissue':
        report(
          await client.post('/rest/api/3/issue', {
            fields: {
              project: { key: one(q, 'project') },
              issuetype: { name: one(q, 'type') || 'Task' },
              summary: one(q, 'summary') || 'Slipstream spike issue',
            },
          }),
        );
        break;
      case 'setdue':
        report(
          await client.put(jiraPath`/rest/api/3/issue/${one(q, 'key')}`, {
            fields: { duedate: one(q, 'date') || null },
          }),
        );
        break;
      case 'comment':
        report(
          await client.post(jiraPath`/rest/api/3/issue/${one(q, 'key')}/comment`, {
            body: adf(one(q, 'text') || 'spike comment (app)'),
          }),
        );
        break;
      case 'link':
        // Verified on a live site: in the POST body, `inwardIssue` is the SOURCE of the link ("source
        // <outward text> destination"), so for "Blocks" the blocker goes in `inwardIssue`.
        report(
          await client.post('/rest/api/3/issueLink', {
            type: { name: one(q, 'type') || 'Blocks' },
            inwardIssue: { key: one(q, 'blocker') },
            outwardIssue: { key: one(q, 'dependent') },
          }),
        );
        break;
      case 'unlink':
        report(await client.delete(jiraPath`/rest/api/3/issueLink/${one(q, 'id')}`));
        break;
      case 'movesprint':
        report(
          await client.post(jiraPath`/rest/agile/1.0/sprint/${one(q, 'sprint')}/issue`, {
            issues: [one(q, 'key')],
          }),
        );
        break;
      case 'backlog':
        report(await client.post('/rest/agile/1.0/backlog/issue', { issues: [one(q, 'key')] }));
        break;
      case 'unlinkFor': {
        const r = await client.get<{ fields: { issuelinks: { id: string }[] } }>(
          withQuery(jiraPath`/rest/api/3/issue/${one(q, 'key')}`, { fields: 'issuelinks' }),
        );
        if (!r.ok) {
          report(r);
          break;
        }
        const results: unknown[] = [];
        for (const l of r.data.fields.issuelinks)
          results.push(await client.delete(jiraPath`/rest/api/3/issueLink/${l.id}`));
        report({ deleted: results.length, results });
        break;
      }
      case 'createversion':
        report(
          await client.post('/rest/api/3/version', {
            project: one(q, 'project'),
            name: one(q, 'name'),
            releaseDate: one(q, 'date') || undefined,
          }),
        );
        break;
      case 'setfix':
        report(
          await client.put(jiraPath`/rest/api/3/issue/${one(q, 'key')}`, {
            fields: { fixVersions: one(q, 'version') ? [{ name: one(q, 'version') }] : [] },
          }),
        );
        break;
      case 'transition': {
        const t = await client.get<{
          transitions: { id: string; name: string; to?: { statusCategory?: { key: string } } }[];
        }>(jiraPath`/rest/api/3/issue/${one(q, 'key')}/transitions`);
        if (!t.ok) {
          report(t);
          break;
        }
        const wanted = t.data.transitions.find(
          (x) => x.name.toLowerCase() === one(q, 'name').toLowerCase(),
        );
        report({
          available: t.data.transitions
            .map((x) => `${x.id}|${x.name}|${x.to?.statusCategory?.key}`)
            .join('; '),
          result: wanted
            ? await client.post(
                jiraPath`/rest/api/3/issue/${one(q, 'key')}/transitions`,
                { transition: { id: wanted.id } },
                { idempotent: false },
              )
            : 'no such transition',
        });
        break;
      }
      case 'myPermissions':
        report(
          await client.get(
            withQuery('/rest/api/3/mypermissions', {
              projectKey: one(q, 'project'),
              permissions:
                'BROWSE_PROJECTS,CREATE_ISSUES,ADD_COMMENTS,EDIT_ISSUES,LINK_ISSUES,SCHEDULE_ISSUES,ASSIGNABLE_USER',
            }),
          ),
        );
        break;
      case 'setsummary':
        report(
          await client.put(jiraPath`/rest/api/3/issue/${one(q, 'key')}`, {
            fields: { summary: one(q, 'text') || 'spike summary' },
          }),
        );
        break;
      case 'ttlset':
        await kvs.set(
          'spike:ttl-probe',
          { setAt: Date.now() },
          { ttl: { value: 5, unit: 'SECONDS' } },
        );
        report({ set: true, at: Date.now() });
        break;
      case 'ttlread': {
        const v = await kvs.get<{ setAt: number }>('spike:ttl-probe');
        report({
          value: v ?? 'gone',
          ageSeconds: v ? Math.round((Date.now() - v.setAt) / 1000) : undefined,
        });
        break;
      }
      case 'jql': {
        const r = await client.post<{
          issues?: { key: string }[];
          isLast?: boolean;
          nextPageToken?: string;
        }>(
          '/rest/api/3/search/jql',
          { jql: one(q, 'jql'), fields: ['summary'], maxResults: 5 },
          { idempotent: true },
        );
        report(
          r.ok
            ? {
                jql: one(q, 'jql'),
                keys: (r.data.issues ?? []).map((i) => i.key),
                isLast: r.data.isLast,
                hasToken: !!r.data.nextPageToken,
              }
            : { jql: one(q, 'jql'), error: r.error },
        );
        break;
      }
      case 'selftest':
        await storageSelfTest();
        break;
      case 'slipdebug': {
        const port = createForgeStorage();
        const nowSec = Math.floor(Date.now() / 1000);
        const mkRow = (id: string, extra: Record<string, unknown>) => ({
          issueId: id,
          issueKey: 'K-1',
          kind: 'later',
          severityRank: 3,
          affectedCount: 1,
          at: nowSec,
          bucket: 'all',
          ...extra,
        });
        const variants: [string, Record<string, unknown>, boolean][] = [
          ['plain', {}, false],
          ['ifAbsent', {}, true],
          ['plain+fields', { fields: ['sprint'] }, false],
          ['ifAbsent+fields', { fields: ['sprint'] }, true],
        ];
        const result: Record<string, unknown> = {};
        for (const [name, extra, ifAbsent] of variants) {
          const id = `dbg${nowSec}${name.replace(/\W/g, '')}`;
          await port.set(
            { key: `${id}:u:later:${nowSec}`, entity: 'slip' },
            mkRow(id, extra),
            ifAbsent ? { ifAbsent: true } : undefined,
          );
          const page = await port.query<{ issueId: string }>({
            entity: 'slip',
            index: 'by-time',
            partition: ['all'],
            range: { op: 'gte', value: nowSec - 5 },
            sort: 'DESC',
            limit: 50,
          });
          result[name] = page.items.filter((i) => i.value.issueId === id).length;
          await port.delete({ key: `${id}:u:later:${nowSec}`, entity: 'slip' });
        }
        report(result);
        break;
      }
      case 'watch': {
        const repos = createRepos(createForgeStorage());
        const projects = one(q, 'projects') ? one(q, 'projects').split(',') : [];
        report(
          await repos.settings.save({
            projects,
            ...(one(q, 'labels')
              ? {
                  projectTeamLabels: Object.fromEntries(
                    one(q, 'labels')
                      .split(',')
                      .map((p) => p.split(':')),
                  ),
                }
              : {}),
          }),
        );
        break;
      }
      case 'consume': {
        // Same code path as the queue consumer, called directly.
        const handled = await analyzeConsumer({
          body: { type: one(q, 'type') || 'analyze-issue', issueId: one(q, 'id') },
        });
        report({ handled });
        break;
      }
      case 'edgedump': {
        const repos = createRepos(createForgeStorage());
        const risk = await repos.edges.queryAtRisk({ limit: 50, minRank: 0 });
        const counts = await repos.edges.countBySeverity();
        report({
          counts,
          edges: risk.items
            .map((i) =>
              [
                i.value.blockerKey,
                i.value.dependentKey,
                i.value.severity,
                i.value.blockerEta,
                i.value.dependentEta,
                i.value.projectedVia,
                i.value.blockerTeam,
                i.value.dependentTeam,
                i.value.crossTeam,
                i.value.restricted,
              ].join('|'),
            )
            .join('; '),
          slips: (await repos.slips.listSince(0, 20)).items
            .map((i) => [i.value.issueKey, i.value.kind, i.value.fromEta, i.value.toEta].join('|'))
            .join('; '),
        });
        break;
      }
      case 'fireevent': {
        const event = {
          eventType: 'avi:jira:updated:issue',
          issue: {
            id: one(q, 'id'),
            key: one(q, 'key'),
            fields: { project: { key: one(q, 'key').split('-')[0] } },
          },
          changelog: {
            items: [
              {
                field: 'duedate',
                fieldId: 'duedate',
                fieldtype: 'jira',
                from: '2027-01-15',
                to: '2027-02-01',
              },
            ],
          },
        };
        report({ first: await onJiraEvent(event), second: await onJiraEvent(event) });
        break;
      }
      case 'comments': {
        const r = await client.get<{ comments: { id: string; body: unknown }[] }>(
          jiraPath`/rest/api/3/issue/${one(q, 'key')}/comment`,
        );
        if (!r.ok) {
          report(r);
          break;
        }
        const flatten = (n: unknown): string =>
          Array.isArray(n)
            ? n.map(flatten).join('')
            : n && typeof n === 'object'
              ? ((n as { type?: string; text?: string; attrs?: { id?: string } }).type === 'mention'
                  ? '@mention '
                  : '') +
                ((n as { text?: string }).text ?? '') +
                flatten((n as { content?: unknown }).content) +
                ((n as { type?: string }).type === 'paragraph' ? ' | ' : '')
              : '';
        report(
          r.data.comments.slice(-3).map((c) => ({ id: c.id, text: flatten(c.body).slice(0, 700) })),
        );
        break;
      }
      case 'panel':
      case 'dashboard': {
        const repos = createRepos(createForgeStorage());
        const settings = await repos.settings.get();
        const fieldIds = await ensureFieldIds(client, repos.meta, Date.now());
        if (op === 'panel') {
          const r = await getPanelData(one(q, 'key'), {
            jira: client,
            fieldIds,
            settings,
            teams: new CompositeTeamResolver([new JiraFallbackResolver()]),
            now: Date.now,
            userContext: false,
            repos,
            baseUrl: fieldIds.baseUrl,
            viewAs: 'app',
          });
          report(
            r.ok
              ? {
                  blockedBy: r.data.blockedBy.map((x) =>
                    [
                      x.key,
                      x.severity,
                      x.blockerEta,
                      x.projectedVia,
                      x.team,
                      x.owner,
                      x.slip?.from,
                      x.slip?.to,
                    ].join('|'),
                  ),
                  blocking: r.data.blocking.map((x) =>
                    [x.key, x.severity, x.blockerEta, x.projectedVia, x.team].join('|'),
                  ),
                  chain: r.data.chain.length,
                  teams: r.data.affectedTeams,
                  source: r.data.teamSource,
                  explanation: r.data.explanation,
                }
              : r,
          );
        } else {
          const d = await getDashboard(
            {},
            { jira: client, repos, settings, fieldIds, now: Date.now, baseUrl: fieldIds.baseUrl },
          );
          report({
            counters: d.counters,
            rows: d.rows.map((x) =>
              [x.blockerKey, x.dependentKey, x.severity, x.blockerEta].join('|'),
            ),
            matrix: d.matrix,
            setup: d.setup,
            timelineTail: d.timeline.slice(-2),
          });
        }
        break;
      }
      case 'mkproject': {
        const me = await client.get<{ accountId: string }>('/rest/api/3/myself');
        const lead = me.ok ? me.data.accountId : undefined;
        const created = await client.post('/rest/api/3/project', {
          key: one(q, 'key'),
          name: `Slipstream test ${one(q, 'key')}`,
          projectTypeKey: 'software',
          projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-scrum-classic',
          leadAccountId: lead,
          assigneeType: 'PROJECT_LEAD',
        });
        report({ created });
        break;
      }
      case 'rmproject':
        {
          // Projects in the trash keep their key; read them by id from the trash listing.
          const trashed = await client.get<{ values?: { id: string; key: string }[] }>(
            '/rest/api/3/project/search?status=deleted&maxResults=50',
          );
          const hit = trashed.ok
            ? trashed.data.values?.find((p) => p.key === one(q, 'key'))
            : undefined;
          report({
            trashed: hit?.id,
            deleted: await client.delete(
              jiraPath`/rest/api/3/project/${hit?.id ?? one(q, 'key')}` + '?enableUndo=false',
            ),
          });
          break;
        }
        break;
      case 'projectinfo': {
        const r = await client.get<{ id: string; key: string }>(
          jiraPath`/rest/api/3/project/${one(q, 'key')}`,
        );
        const b = await client.get(
          withQuery('/rest/agile/1.0/board', { projectKeyOrId: one(q, 'key') }),
        );
        report({ project: r.ok ? [r.data.id, r.data.key] : r, boards: b });
        break;
      }
      case 's2cleanup': {
        const repos = createRepos(createForgeStorage());
        const out: Record<string, unknown> = {};
        const found = await client.post<{ issues?: { id: string; key: string }[] }>(
          '/rest/api/3/search/jql',
          { jql: 'summary ~ "Slipstream spike"', fields: ['summary'], maxResults: 100 },
          { idempotent: true },
        );
        const issues = found.ok ? (found.data.issues ?? []) : [];
        out.found = issues.map((i) => i.key);
        const deleted: string[] = [];
        for (const i of issues) {
          const d = await client.delete(jiraPath`/rest/api/3/issue/${i.key}?deleteSubtasks=true`);
          if (d.ok) deleted.push(i.key);
          await repos.edges.deleteForIssue(i.id);
          await repos.snapshots.delete(i.id);
          await repos.alerts.clearForDependents([i.id]);
        }
        out.deleted = deleted;
        const vs = await client.get<{ values?: { id: string; name: string }[] }>(
          '/rest/api/3/project/MOBL/version?maxResults=100',
        );
        const gone: string[] = [];
        for (const v of vs.ok ? (vs.data.values ?? []) : []) {
          if (!v.name.startsWith('spike-')) continue;
          const d = await client.delete(jiraPath`/rest/api/3/version/${v.id}`);
          if (d.ok) gone.push(v.name);
        }
        out.versions = gone;
        let pruned = 0;
        for (let n = 0; n < 20; n++) {
          const k = await repos.slips.prune(Math.floor(Date.now() / 1000) + 86_400, 100);
          pruned += k;
          if (k === 0) break;
        }
        out.slipsPruned = pruned;
        const cur = await repos.settings.get();
        const labels = { ...cur.projectTeamLabels };
        delete labels.MOBL;
        delete labels.PLAT;
        out.settings = await repos.settings.save({
          projects: cur.projects.filter((k) => k !== 'MOBL' && k !== 'PLAT'),
          projectTeamLabels: labels,
        });
        report(out);
        break;
      }
      case 'rovo': {
        const w = await import('../rovo/wire');
        const key = one(q, 'key');
        report({
          risk: await w.getDependencyRiskAction({ issueKey: key }),
          chain: await w.getImpactChainAction({ issueKey: key }),
          list: await w.listAtRiskDependenciesAction({ minSeverity: one(q, 'min') || undefined }),
        });
        break;
      }
      case 'demostatus':
        report(await demoStatus(createRepos(createForgeStorage())));
        break;
      case 'demoload':
      case 'demoslip':
      case 'demorewind':
      case 'demoreset': {
        const d = await buildDemoDeps({ deadlineMs: 20_000, maxRequests: 200 });
        const repos = d.actions.consumer.repos;
        if (op === 'demoload') {
          let lead = one(q, 'lead');
          if (!lead) {
            const users = await client.get<
              { accountId: string; accountType?: string; active?: boolean }[]
            >('/rest/api/3/users/search?maxResults=50');
            lead = users.ok
              ? (users.data.find((u) => u.accountType === 'atlassian' && u.active)?.accountId ?? '')
              : '';
          }
          report({
            lead: lead ? 'found' : 'missing',
            result: lead ? await requestLoad(lead, { ...d, repos }) : undefined,
          });
        } else if (op === 'demoslip') report(await simulateSlip(d.actions));
        else if (op === 'demorewind') report(await rewindSlip(d.actions));
        else report(await requestReset({ ...d, repos }));
        break;
      }
      case 'kvs':
        report(await kvsProbe());
        break;
      default:
        report({ error: 'unknown op', op });
    }
  } catch (e) {
    report({ threw: String(e).slice(0, 300) });
  }
  return { outputKey: 'ok' };
}

async function describeError(e: unknown) {
  const err = e as Record<string, unknown>;
  return {
    name: (e as Error)?.name,
    ctor: (e as object)?.constructor?.name,
    code: err.code,
    message: String((e as Error)?.message).slice(0, 300),
    keys: Object.keys(err),
    responseDetails: err.responseDetails,
    context: err.context,
  };
}

/** Facts the real @forge/kvs adapter depends on. */
async function kvsProbe() {
  const out: Record<string, unknown> = {};
  const base = `spike:${Date.now()}`;

  await kvs.set(`${base}:a`, { v: 1 });
  try {
    out.failIfExistsReturn = await kvs.set(`${base}:a`, { v: 2 }, { keyPolicy: 'FAIL_IF_EXISTS' });
  } catch (e) {
    out.failIfExistsError = await describeError(e);
  }
  try {
    out.failIfExistsNewKey = await kvs.set(
      `${base}:new`,
      { v: 1 },
      { keyPolicy: 'FAIL_IF_EXISTS' },
    );
  } catch (e) {
    out.failIfExistsNewKeyError = await describeError(e);
  }
  out.valueAfter = await kvs.get(`${base}:a`);

  await kvs.set(`${base}:ttl`, { v: 1 }, { ttl: { value: 3, unit: 'SECONDS' } });
  out.ttlImmediate = await kvs.get(`${base}:ttl`);
  await new Promise((r) => setTimeout(r, 6000));
  out.ttlAfter6s = await kvs.get(`${base}:ttl`);

  out.getMissing = (await kvs.get(`${base}:missing`)) ?? 'undefined';
  try {
    await kvs.delete(`${base}:missing`);
    out.deleteMissing = 'ok';
  } catch (e) {
    out.deleteMissingError = await describeError(e);
  }

  try {
    await kvs.set('bad key/with slash', { v: 1 });
    out.badKey = 'accepted';
  } catch (e) {
    out.badKeyError = await describeError(e);
  }
  try {
    await kvs.set(`${base}:big`, { s: 'x'.repeat(250 * 1024) });
    out.bigValue = 'accepted';
  } catch (e) {
    out.bigValueError = await describeError(e);
  }

  try {
    const items = Array.from({ length: 26 }, (_, i) => ({ key: `${base}:b${i}`, value: { i } }));
    out.batch26 = await kvs.batchSet(items);
  } catch (e) {
    out.batch26Error = await describeError(e);
  }
  try {
    out.batchGet = await kvs.batchGet([{ key: `${base}:b1` }, { key: `${base}:nope` }]);
  } catch (e) {
    out.batchGetError = await describeError(e);
  }
  try {
    out.batchDelete = await kvs.batchDelete([{ key: `${base}:b1` }, { key: `${base}:nope` }]);
  } catch (e) {
    out.batchDeleteError = await describeError(e);
  }

  for (let i = 0; i < 26; i++) await kvs.delete(`${base}:b${i}`).catch(() => undefined);
  await kvs.delete(`${base}:a`).catch(() => undefined);
  return out;
}
