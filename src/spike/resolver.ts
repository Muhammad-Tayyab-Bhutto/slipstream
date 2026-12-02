import api from '@forge/api';
import Resolver from '@forge/resolver';
import { createJiraClient } from '../jira/client';
import { forgeRequester } from '../jira/forge';
import { jiraPath } from '../jira/path';
import { log, sample } from './log';

const adf = (text: string) => ({
  type: 'doc',
  version: 1,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

const resolver = new Resolver();
const user = () => createJiraClient({ request: forgeRequester('user'), maxAttempts: 2 });

type P = { key?: string; value?: string; other?: string };

resolver.define('userSetDue', async ({ payload }: { payload: P }) => {
  const r = await user().put(jiraPath`/rest/api/3/issue/${payload.key ?? ''}`, {
    fields: { duedate: payload.value || null },
  });
  log('USER setdue', r);
  return sample(r);
});

resolver.define('userComment', async ({ payload }: { payload: P }) => {
  const r = await user().post(jiraPath`/rest/api/3/issue/${payload.key ?? ''}/comment`, {
    body: adf(payload.value || 'spike comment (user)'),
  });
  log('USER comment', r);
  return sample(r);
});

resolver.define('userMoveSprint', async ({ payload }: { payload: P }) => {
  const r = await user().post(jiraPath`/rest/agile/1.0/sprint/${payload.value ?? ''}/issue`, {
    issues: [payload.key],
  });
  log('USER movesprint', r);
  return sample(r);
});

resolver.define('userLink', async ({ payload }: { payload: P }) => {
  const r = await user().post('/rest/api/3/issueLink', {
    type: { name: 'Blocks' },
    // `inwardIssue` is the source of the link: for "Blocks" it is the blocker.
    inwardIssue: { key: payload.key },
    outwardIssue: { key: payload.other },
  });
  log('USER link', r);
  return sample(r);
});

async function twg(query: string, variables?: Record<string, unknown>) {
  try {
    const res = await api.asUser().requestTeamworkGraph(query, variables);
    const body = (await res.json()) as unknown;
    return { status: res.status, body: sample(body, 7) };
  } catch (e) {
    return { threw: String(e).slice(0, 300) };
  }
}

resolver.define('userTwg', async ({ context }: { context: { accountId?: string } }) => {
  const out: Record<string, unknown> = {};
  out.echo = await twg('query { echo(myString: "hello") }');
  out.queryFields = await twg('{ __schema { queryType { fields { name args { name } } } } }');
  out.teamType = await twg('{ __type(name: "AtlassianTeam") { fields { name } } }');
  out.userType = await twg('{ __type(name: "AtlassianUser") { fields { name } } }');
  const userId = `ari:cloud:identity::user/${context.accountId ?? ''}`;
  out.userInTeams = await twg(
    `query($userId: ID!) { atlassianUserInTeams(userId: $userId, first: 5) { edges { node { __typename ... on AtlassianTeam { id displayName } } } } }`,
    { userId },
  );
  log('USER twg', out);
  return out;
});

export const spikeResolver = resolver.getDefinitions();
