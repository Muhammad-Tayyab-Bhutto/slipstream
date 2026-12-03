import type { JiraClient } from './client';
import type { JiraResult } from './types';

export interface FallbackClient extends JiraClient {
  /** Who the answers came from so far: the signed-in user, or the app after the user's access failed. */
  mode(): 'user' | 'app';
}

const userAccessFailed = (r: JiraResult<unknown>): boolean =>
  !r.ok && (r.error.kind === 'network' || r.error.kind === 'unauthorized');

/**
 * Use the signed-in user's access so people only see what they may see. If that access fails before
 * reaching Jira (for example the user has not granted the app access yet), switch to the app's own
 * access for the rest of the call and say so through `mode()`. Nothing breaks without user access.
 */
export function createFallbackClient(user: JiraClient, app: JiraClient): FallbackClient {
  let mode: 'user' | 'app' = 'user';
  async function run<T>(call: (c: JiraClient) => Promise<JiraResult<T>>): Promise<JiraResult<T>> {
    if (mode === 'user') {
      const r = await call(user);
      if (!userAccessFailed(r)) return r;
      mode = 'app';
    }
    return call(app);
  }
  return {
    request: (path, o) => run((c) => c.request(path, o)),
    get: (path) => run((c) => c.get(path)),
    post: (path, body, o) => run((c) => c.post(path, body, o)),
    put: (path, body) => run((c) => c.put(path, body)),
    delete: (path) => run((c) => c.delete(path)),
    stats: () => {
      const a = user.stats();
      const b = app.stats();
      return { requests: a.requests + b.requests, retries: a.retries + b.retries };
    },
    mode: () => mode,
  };
}
