import type { AnalysisDeps } from '../../src/analysis/analyze';
import type { Edge, IssueFacts } from '../../src/engine';
import { DEFAULT_SETTINGS, createRepos } from '../../src/storage';
import type { Settings } from '../../src/storage';
import { CompositeTeamResolver, JiraFallbackResolver } from '../../src/teams';
import { buildDemo, idOf } from '../fixtures/demo';
import type { Plat1Sprint } from '../fixtures/demo';
import { createFakeJira, rawIssue } from '../fixtures/fake-jira';
import { SPRINT_FIELD, TEAM_FIELD } from '../fixtures/jira-payloads';
import { MemoryStorage } from '../fixtures/memory-storage';

export const T0 = 1_800_000_000_000;

export const DEMO_SETTINGS: Settings = {
  ...DEFAULT_SETTINGS,
  projects: ['SLIPPLAT', 'SLIPPAY', 'SLIPMOB'],
  projectTeamLabels: { SLIPPLAT: 'Platform', SLIPPAY: 'Payments', SLIPMOB: 'Mobile' },
};

export function loadDemo(jira: ReturnType<typeof createFakeJira>, step: Plat1Sprint = 'S1') {
  const { issues, edges } = buildDemo(step);
  jira.issues.clear();
  for (const f of issues) jira.put_(rawIssue(f, { assignee: `acct-${f.key}` }));
  jira.setLinks(edges, new Map(issues.map((f) => [f.id, f.key])));
  return { issues, edges };
}

/** Replace one issue's facts in the fake site, keeping its links. */
export function updateIssue(jira: ReturnType<typeof createFakeJira>, facts: IssueFacts) {
  const old = jira.issues.get(facts.id);
  const fresh = rawIssue(facts, { assignee: `acct-${facts.key}` });
  if (old) fresh.fields.issuelinks = old.fields.issuelinks;
  jira.put_(fresh);
}

export function setup(options: { settings?: Partial<Settings>; step?: Plat1Sprint } = {}) {
  const storage = new MemoryStorage({ now: () => clock.now });
  const clock = { now: T0 };
  const repos = createRepos(storage);
  const jira = createFakeJira();
  const demo = loadDemo(jira, options.step ?? 'S1');
  const logs: string[] = [];
  const deps: AnalysisDeps = {
    jira,
    repos,
    teams: new CompositeTeamResolver([new JiraFallbackResolver()]),
    settings: { ...DEMO_SETTINGS, ...options.settings },
    fieldIds: { sprintFieldId: SPRINT_FIELD, teamFieldId: TEAM_FIELD, timeZone: 'Etc/UTC' },
    now: () => clock.now,
    logger: { info: (m, f) => void logs.push(`${m} ${JSON.stringify(f ?? {})}`) },
  };
  return { storage, repos, jira, deps, demo, clock, logs, id: idOf };
}

export type Site = ReturnType<typeof setup>;
export const pair = (b: string, d: string): Edge => ({ blockerId: idOf(b), dependentId: idOf(d) });
