import { analyzeIssue } from '../../src/analysis/analyze';
import type { SeedDeps } from '../../src/demo/seed';
import { createRepos } from '../../src/storage';
import { CompositeTeamResolver, JiraFallbackResolver } from '../../src/teams';
import { createFakeJira } from '../fixtures/fake-jira';
import { installWrites } from '../fixtures/fake-jira-writes';
import { SPRINT_FIELD, TEAM_FIELD } from '../fixtures/jira-payloads';
import { MemoryStorage } from '../fixtures/memory-storage';

export const NOW = Date.parse('2026-12-10T12:00:00Z');

export function demoSite(options: { hasSoftware?: boolean } = {}) {
  const clock = { now: NOW };
  const storage = new MemoryStorage({ now: () => clock.now });
  const repos = createRepos(storage);
  const jira = createFakeJira();
  const writes = installWrites(jira, options);
  const fieldIds = {
    sprintFieldId: SPRINT_FIELD,
    teamFieldId: TEAM_FIELD,
    timeZone: 'Etc/UTC',
    baseUrl: 'https://example.atlassian.net',
  };
  const analyzed: string[] = [];
  const deps: SeedDeps = {
    jira,
    repos,
    now: () => clock.now,
    leadAccountId: 'admin-1',
    timeZone: 'Etc/UTC',
    analyze: async (id) => {
      analyzed.push(id);
      const settings = await repos.settings.get();
      await analyzeIssue(
        id,
        {
          jira,
          repos,
          teams: new CompositeTeamResolver([new JiraFallbackResolver()]),
          settings,
          fieldIds,
          now: () => clock.now,
        },
        { detectSlip: false },
      );
    },
  };
  return { clock, storage, repos, jira, writes, deps, fieldIds, analyzed };
}
