import type { JiraClient } from '../jira/client';
import { jiraPath, withQuery } from '../jira/path';
import { watchedProjects } from '../jira/search';
import type { SaveResult, SettingsData } from '../shared/dto';
import type { Repos, Settings } from '../storage';
import { validateSettings } from '../storage';

export interface SettingsDeps {
  jira: JiraClient;
  repos: Repos;
}

export async function getSettings(deps: SettingsDeps): Promise<SettingsData> {
  const settings = await deps.repos.settings.get();
  const [twg, linkTypes, counts] = await Promise.all([
    deps.repos.meta.twgStatus.get('', Date.now()),
    deps.jira.get<{ issueLinkTypes?: { name: string }[] }>('/rest/api/3/issueLinkType'),
    deps.repos.edges.countBySeverity(),
  ]);
  const total = counts.critical + counts.high + counts.watch + counts.noEta;
  return {
    settings,
    status: {
      twg: twg?.state ?? 'unknown',
      teamData: twg?.state === 'connected' ? 'Teamwork Graph' : 'Jira fallback',
      watchedEdges: total,
    },
    availableLinkTypes: linkTypes.ok
      ? (linkTypes.data.issueLinkTypes ?? []).map((t) => t.name).sort()
      : [],
  };
}

export async function saveSettings(input: unknown, deps: SettingsDeps): Promise<SaveResult> {
  const result = await deps.repos.settings.save(input);
  if (!result.ok) return { ok: false, errors: result.errors as Record<string, string> };
  return { ok: true, settings: result.value };
}

export interface ProjectOption {
  key: string;
  name: string;
}

/** One page of projects for the picker. Metadata only; no issues are read. */
export async function listProjects(
  query: string,
  deps: Pick<SettingsDeps, 'jira'>,
): Promise<{ projects: ProjectOption[]; more: boolean }> {
  const res = await deps.jira.get<{ values?: { key: string; name: string }[]; isLast?: boolean }>(
    withQuery(jiraPath`/rest/api/3/project/search`, {
      query: query || undefined,
      maxResults: 50,
      orderBy: 'key',
    }),
  );
  if (!res.ok) return { projects: [], more: false };
  return {
    projects: (res.data.values ?? []).map((p) => ({ key: p.key, name: p.name })),
    more: res.data.isLast === false,
  };
}

export const watchedCount = (s: Pick<Settings, 'projects'>) => watchedProjects(s).length;
