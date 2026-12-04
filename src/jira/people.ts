import type { JiraClient } from './client';
import { jiraPath } from './path';

/** Lead of a project, or undefined when Jira does not say. Results are memoised in `memo` for one call. */
export async function projectLead(
  jira: JiraClient,
  projectKey: string,
  memo: Map<string, string | undefined> = new Map(),
): Promise<string | undefined> {
  if (memo.has(projectKey)) return memo.get(projectKey);
  const r = await jira.get<{ lead?: { accountId?: string } }>(
    jiraPath`/rest/api/3/project/${projectKey}`,
  );
  const lead = r.ok ? r.data.lead?.accountId : undefined;
  memo.set(projectKey, lead);
  return lead;
}

/** Display names for up to 50 account ids in one call. Unknown ids are absent from the map. For the UI only; never logged. */
export async function displayNames(
  jira: JiraClient,
  accountIds: string[],
): Promise<Map<string, string>> {
  const ids = [...new Set(accountIds)].slice(0, 50);
  const out = new Map<string, string>();
  if (ids.length === 0) return out;
  const query = ids.map((id) => `accountId=${encodeURIComponent(id)}`).join('&');
  const r = await jira.get<{ values?: { accountId?: string; displayName?: string }[] }>(
    `/rest/api/3/user/bulk?maxResults=50&${query}`,
  );
  if (!r.ok) return out;
  for (const u of r.data.values ?? [])
    if (u.accountId && u.displayName) out.set(u.accountId, u.displayName);
  return out;
}
