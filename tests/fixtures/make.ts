import type { IssueFacts } from '../../src/engine';

/** Small builder for IssueFacts used across tests. */
export function issue(partial: Partial<IssueFacts> & { id: string }): IssueFacts {
  return {
    key: partial.key ?? `T-${partial.id}`,
    project: 'T',
    statusCategory: 'new',
    sprints: [],
    fixVersions: [],
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...partial,
  };
}

export const due = (id: string, dueDate: string, extra: Partial<IssueFacts> = {}): IssueFacts =>
  issue({ id, dueDate, ...extra });
