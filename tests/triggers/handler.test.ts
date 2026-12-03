import { describe, expect, it } from 'vitest';
import { createRepos } from '../../src/storage';
import {
  ANALYSIS_DELAY_SECONDS,
  LINK_DELAY_SECONDS,
  handleEvent,
} from '../../src/triggers/handler';
import type { QueueEvent } from '../../src/triggers/handler';
import { changelog, linkCreatedEvent } from '../fixtures/jira-payloads';
import { clockedStorage } from '../storage/helpers';

async function setup(projects: string[] = ['MOBL']) {
  const c = clockedStorage();
  const repos = createRepos(c.storage);
  await repos.settings.save({ projects });
  const pushed: QueueEvent[][] = [];
  const logs: string[] = [];
  const deps = {
    repos,
    queue: { push: async (e: QueueEvent[]) => void pushed.push(e) },
    now: c.now,
    logger: { info: (m: string, f?: object) => void logs.push(`${m} ${JSON.stringify(f ?? {})}`) },
  };
  return { c, repos, pushed, logs, deps };
}
const updated = (issueId: string, item: unknown, project = 'MOBL') => ({
  eventType: 'avi:jira:updated:issue',
  issue: { id: issueId, key: `${project}-${issueId}`, fields: { project: { key: project } } },
  changelog: { items: [item] },
});

describe('handleEvent', () => {
  it('queues one delayed analysis for a relevant change', async () => {
    const { deps, pushed } = await setup();
    expect(await handleEvent(updated('1', changelog.sprint), deps)).toEqual({ queued: 1 });
    expect(pushed).toEqual([
      [
        {
          body: { type: 'analyze-issue', issueId: '1', issueKey: 'MOBL-1' },
          delayInSeconds: ANALYSIS_DELAY_SECONDS,
        },
      ],
    ]);
  });

  it('coalesces rapid edits of one issue into a single analysis, and schedules again after it starts', async () => {
    const { deps, pushed, repos, c } = await setup();
    await handleEvent(updated('1', changelog.duedate), deps);
    await handleEvent(updated('1', changelog.status), deps);
    await handleEvent(updated('1', changelog.sprint), deps);
    await handleEvent(updated('2', changelog.duedate), deps);
    expect(pushed.flat().map((e) => (e.body as { issueId: string }).issueId)).toEqual(['1', '2']);
    await repos.meta.clearScheduled('1'); // the analysis of issue 1 started
    await handleEvent(updated('1', changelog.duedate), deps);
    expect(pushed.flat()).toHaveLength(3);
    c.advance(1);
  });

  it('does nothing for irrelevant edits, unwatched projects, and when no project is watched', async () => {
    const a = await setup();
    expect(await handleEvent(updated('1', changelog.summary), a.deps)).toMatchObject({
      queued: 0,
      skipped: 'irrelevant-change',
    });
    expect(await handleEvent(updated('1', changelog.duedate, 'PLAT'), a.deps)).toMatchObject({
      skipped: 'unwatched-project',
    });
    expect(a.pushed).toEqual([]);
    const none = await setup([]);
    expect(await handleEvent(updated('1', changelog.duedate), none.deps)).toMatchObject({
      skipped: 'no-projects-watched',
    });
    expect(none.pushed).toEqual([]);
  });

  it('queues link events with a short delay and deletes immediately', async () => {
    const { deps, pushed } = await setup(['MOBL', 'PLAT']);
    await handleEvent(linkCreatedEvent, deps);
    await handleEvent({ eventType: 'avi:jira:deleted:issue', issue: { id: '9' } }, deps);
    expect(pushed[0]?.[0]).toMatchObject({
      body: { type: 'link-created' },
      delayInSeconds: LINK_DELAY_SECONDS,
    });
    expect(pushed[1]?.[0]).toEqual({ body: { type: 'issue-deleted', issueId: '9' } });
  });

  it('uses the discovered sprint field id from storage', async () => {
    const { deps, repos, pushed } = await setup();
    await repos.meta.fieldIds.set('', { sprintFieldId: 'customfield_55555' });
    const custom = {
      field: 'Iteration',
      fieldId: 'customfield_55555',
      fieldtype: 'custom',
      from: '1',
      to: '2',
    };
    await handleEvent(updated('3', custom), deps);
    expect(pushed).toHaveLength(1);
  });

  it('logs only the event type and counts', async () => {
    const { deps, logs } = await setup();
    await handleEvent(updated('1', changelog.sprint), deps);
    await handleEvent(updated('1', changelog.summary), deps);
    const text = logs.join('\n');
    expect(text).toContain('eventType');
    expect(text).not.toMatch(/MOBL-1|66401|fieldId|summary/);
  });

  it('does not throw on malformed events', async () => {
    const { deps } = await setup();
    await expect(handleEvent(undefined, deps)).resolves.toMatchObject({ queued: 0 });
    await expect(handleEvent('x', deps)).resolves.toMatchObject({ queued: 0 });
  });
});
