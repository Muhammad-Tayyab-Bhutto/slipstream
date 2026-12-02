/** Minimal HTTP surface the client needs. The Forge adapter and test fakes both satisfy it. */
export interface HttpResponse {
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

export interface RequestInit {
  method: HttpMethod;
  headers?: Record<string, string>;
  body?: string;
}

/** Sends one HTTP request to Jira. Throws only for network-level failures. */
export type Requester = (path: string, init: RequestInit) => Promise<HttpResponse>;

export type JiraErrorKind =
  | 'unauthorized'
  | 'forbidden'
  | 'not-found'
  | 'rate-limited'
  | 'server'
  | 'client'
  | 'network'
  | 'budget'
  | 'invalid-response';

export interface JiraError {
  kind: JiraErrorKind;
  status?: number;
  /** Fixed text per kind. Safe to log. */
  message: string;
  attempts: number;
  /** For `rate-limited`: how long Jira asked us to wait, so a queue consumer can re-push. */
  retryAfterMs?: number;
  /** First error message from Jira's response body, truncated. May contain user input: never log it. */
  detail?: string;
}

export type JiraResult<T> = { ok: true; status: number; data: T } | { ok: false; error: JiraError };

export interface Logger {
  warn(message: string, fields?: Record<string, string | number | boolean | undefined>): void;
  debug?(message: string, fields?: Record<string, string | number | boolean | undefined>): void;
}
