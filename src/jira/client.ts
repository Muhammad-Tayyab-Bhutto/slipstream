import { redactPath } from './path';
import { backoffDelayMs, parseRetryAfterMs } from './retry';
import type {
  HttpMethod,
  HttpResponse,
  JiraError,
  JiraErrorKind,
  JiraResult,
  Logger,
  Requester,
} from './types';

export interface JiraClientOptions {
  request: Requester;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  random?: () => number;
  /** Attempts per call, including the first. Default 4. */
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** If Jira asks us to wait longer than this, give up and report `retryAfterMs`. Default 30 s. */
  maxRetryAfterMs?: number;
  /** Total HTTP requests (attempts included) allowed through this client instance. Default 80. */
  maxRequests?: number;
  /** Absolute epoch ms after which no further waiting or requests happen (function time budget). */
  deadlineMs?: number;
  logger?: Logger;
}

export interface CallOptions {
  method?: HttpMethod;
  /** JSON-serialised when present. */
  body?: unknown;
  /** Declare a POST safe to repeat (for example a read-only search) so 5xx and network errors retry. */
  idempotent?: boolean;
  /** Do not parse the response body (for 204 or ignored bodies). */
  ignoreBody?: boolean;
}

const MESSAGES: Record<JiraErrorKind, string> = {
  unauthorized: 'Jira rejected the credentials (401)',
  forbidden: 'The app or user lacks permission (403)',
  'not-found': 'Not found or not visible (404)',
  'rate-limited': 'Jira rate limit (429) persisted',
  server: 'Jira server error persisted',
  client: 'Jira rejected the request',
  network: 'Network error talking to Jira',
  budget: 'Request or time budget exhausted',
  'invalid-response': 'Jira returned a body that could not be read',
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface JiraClient {
  request<T = unknown>(path: string, options?: CallOptions): Promise<JiraResult<T>>;
  get<T = unknown>(path: string): Promise<JiraResult<T>>;
  post<T = unknown>(path: string, body: unknown, options?: CallOptions): Promise<JiraResult<T>>;
  put<T = unknown>(path: string, body: unknown): Promise<JiraResult<T>>;
  delete(path: string): Promise<JiraResult<undefined>>;
  stats(): { requests: number; retries: number };
}

/** Wraps a Requester with retry, backoff, budgets and typed results. Never throws. */
export function createJiraClient(options: JiraClientOptions): JiraClient {
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? Date.now;
  const random = options.random ?? Math.random;
  const maxAttempts = Math.max(1, options.maxAttempts ?? 4);
  const baseDelayMs = options.baseDelayMs ?? 500;
  const maxDelayMs = options.maxDelayMs ?? 10_000;
  const maxRetryAfterMs = options.maxRetryAfterMs ?? 30_000;
  const maxRequests = options.maxRequests ?? 80;
  const { logger, deadlineMs } = options;
  let requests = 0;
  let retries = 0;

  const fail = (
    kind: JiraErrorKind,
    attempts: number,
    extra: Partial<JiraError> = {},
  ): JiraResult<never> => ({
    ok: false,
    error: { kind, message: MESSAGES[kind], attempts, ...extra },
  });

  async function readDetail(res: HttpResponse): Promise<string | undefined> {
    try {
      const body = (await res.json()) as { errorMessages?: unknown; message?: unknown };
      const first = Array.isArray(body.errorMessages) ? body.errorMessages[0] : body.message;
      return typeof first === 'string' ? first.slice(0, 200) : undefined;
    } catch {
      return undefined;
    }
  }

  async function request<T>(path: string, call: CallOptions = {}): Promise<JiraResult<T>> {
    const method = call.method ?? 'GET';
    const canRetryServerErrors = method !== 'POST' || call.idempotent === true;
    const init = {
      method,
      headers: {
        Accept: 'application/json',
        ...(call.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(call.body !== undefined ? { body: JSON.stringify(call.body) } : {}),
    };
    const logPath = redactPath(path);

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (requests >= maxRequests || (deadlineMs !== undefined && now() >= deadlineMs)) {
        return fail('budget', attempt - 1);
      }
      requests++;

      let res: HttpResponse | undefined;
      let retryable = false;
      let waitMs: number | undefined;
      let lastKind: JiraErrorKind = 'network';
      let status: number | undefined;
      let retryAfterMs: number | undefined;
      let cause: string | undefined;

      try {
        res = await options.request(path, init);
      } catch (error) {
        lastKind = 'network';
        retryable = canRetryServerErrors;
        // Keep the cause (for example a Forge consent error) for diagnosis. Never log it as-is.
        cause = String((error as Error)?.message ?? error).slice(0, 200);
      }

      if (res) {
        status = res.status;
        if (res.status >= 200 && res.status < 300) {
          if (call.ignoreBody || res.status === 204) {
            return { ok: true, status: res.status, data: undefined as T };
          }
          // Jira answers some successful writes (for example POST /issueLink, 201) with an empty
          // body, so read text first and only parse when there is something to parse.
          try {
            const text = await res.text();
            const data = text.trim() === '' ? undefined : (JSON.parse(text) as T);
            return { ok: true, status: res.status, data: data as T };
          } catch {
            return fail('invalid-response', attempt, { status: res.status });
          }
        }
        if (res.status === 429) {
          lastKind = 'rate-limited';
          retryable = true;
          retryAfterMs = parseRetryAfterMs(res.headers.get('Retry-After'), now());
          if (retryAfterMs !== undefined && retryAfterMs > maxRetryAfterMs) {
            logger?.warn('jira rate limited, retry-after too long', { method, path: logPath });
            return fail('rate-limited', attempt, { status: 429, retryAfterMs });
          }
          waitMs = retryAfterMs;
        } else if (res.status >= 500) {
          lastKind = 'server';
          retryable = canRetryServerErrors;
        } else {
          const kind: JiraErrorKind =
            res.status === 401
              ? 'unauthorized'
              : res.status === 403
                ? 'forbidden'
                : res.status === 404
                  ? 'not-found'
                  : 'client';
          return fail(kind, attempt, { status: res.status, detail: await readDetail(res) });
        }
      }

      const last = attempt === maxAttempts;
      if (!retryable || last) {
        logger?.warn('jira request failed', { method, path: logPath, status, attempt });
        return fail(lastKind, attempt, {
          ...(cause !== undefined ? { detail: cause } : {}),
          ...(status !== undefined ? { status } : {}),
          ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
        });
      }

      const delay = waitMs ?? backoffDelayMs(attempt, baseDelayMs, maxDelayMs, random);
      if (deadlineMs !== undefined && now() + delay >= deadlineMs) {
        return fail('budget', attempt, { ...(status !== undefined ? { status } : {}) });
      }
      logger?.debug?.('jira retry', { method, path: logPath, status, attempt, delay });
      retries++;
      await sleep(delay);
    }
    return fail('budget', maxAttempts);
  }

  return {
    request,
    get: (path) => request(path),
    post: (path, body, o) => request(path, { ...o, method: 'POST', body }),
    put: (path, body) => request(path, { method: 'PUT', body }),
    delete: (path) => request(path, { method: 'DELETE', ignoreBody: true }),
    stats: () => ({ requests, retries }),
  };
}
