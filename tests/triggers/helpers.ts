import type { ConsumerDeps } from '../../src/triggers/consumer';
import type { QueueEvent } from '../../src/triggers/handler';
import { setup } from '../analysis/setup';

export function consumer(options: Parameters<typeof setup>[0] = {}) {
  const site = setup(options);
  const pushed: QueueEvent[] = [];
  let n = 0;
  const queue = { push: async (e: QueueEvent[]) => void pushed.push(...e) };
  const deps: ConsumerDeps = {
    analysis: site.deps,
    outbox: {
      jira: site.jira,
      repos: site.repos,
      settings: site.deps.settings,
      fieldIds: { ...site.deps.fieldIds, baseUrl: 'https://example.atlassian.net' },
      queue,
      now: site.deps.now,
      logger: site.deps.logger,
    },
    repos: site.repos,
    queue,
    nonce: () => `n${n++}`,
  };
  return { site, deps, pushed };
}
