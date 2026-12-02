import { asApp, asUser, assumeTrustedRoute } from '@forge/api';
import { isSafeJiraPath } from './path';
import type { HttpResponse, Requester } from './types';

/**
 * The only file in src/jira that imports Forge. `assumeTrustedRoute` skips Forge's route escaping,
 * so the path must come from `jiraPath` (values encoded) and is checked to be a Jira REST path.
 */
export function forgeRequester(as: 'app' | 'user'): Requester {
  return async (path, init) => {
    if (!isSafeJiraPath(path)) throw new Error('Refusing to call a non-Jira REST path');
    const caller = as === 'app' ? asApp() : asUser();
    const response = await caller.requestJira(assumeTrustedRoute(path), init);
    return response as unknown as HttpResponse;
  };
}
