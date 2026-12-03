import { describe, expect, it } from 'vitest';
import { createJiraClient } from '../../src/jira/client';
import type { Logger } from '../../src/jira/types';
import { fakeTime, scripted } from './helpers';

function make(
  steps: Parameters<typeof scripted>[0],
  opts: Partial<Parameters<typeof createJiraClient>[0]> = {},
) {
  const net = scripted(steps);
  const time = fakeTime();
  const client = createJiraClient({
    request: net.request,
    sleep: time.sleep,
    now: time.now,
    random: () => 1, // full delay, deterministic
    baseDelayMs: 100,
    maxDelayMs: 1000,
    ...opts,
  });
  return { net, time, client };
}

describe('jira client: success paths', () => {
  it('returns parsed JSON and sends JSON headers and body', async () => {
    const { client, net } = make([{ status: 200, body: { id: '1' } }]);
    const r = await client.post('/rest/api/3/issue/X-1/comment', { body: 'hi' });
    expect(r).toEqual({ ok: true, status: 200, data: { id: '1' } });
    expect(net.calls[0]?.init).toMatchObject({
      method: 'POST',
      body: '{"body":"hi"}',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    });
  });

  it('handles 204 without reading a body', async () => {
    const { client } = make([204]);
    const r = await client.delete('/rest/api/3/issueLink/1');
    expect(r).toEqual({ ok: true, status: 204, data: undefined });
  });

  it('treats a successful response with an empty body as success (POST /issueLink returns 201 with no body)', async () => {
    const { client } = make([{ status: 201, empty: true }]);
    expect(await client.post('/rest/api/3/issueLink', {})).toEqual({
      ok: true,
      status: 201,
      data: undefined,
    });
  });

  it('reports an unreadable success body as invalid-response without retrying', async () => {
    const { client, net } = make([{ status: 200, badJson: true }]);
    const r = await client.get('/rest/api/3/myself');
    expect(r).toMatchObject({ ok: false, error: { kind: 'invalid-response' } });
    expect(net.calls).toHaveLength(1);
  });
});

describe('jira client: error mapping', () => {
  it.each([
    [401, 'unauthorized'],
    [403, 'forbidden'],
    [404, 'not-found'],
    [400, 'client'],
    [409, 'client'],
  ])('maps %i to %s and does not retry', async (status, kind) => {
    const { client, net } = make([{ status, body: { errorMessages: ['nope'] } }]);
    const r = await client.get('/rest/api/3/issue/X-1');
    expect(r).toMatchObject({ ok: false, error: { kind, status, attempts: 1, detail: 'nope' } });
    expect(net.calls).toHaveLength(1);
  });

  it('truncates the error detail and survives unreadable error bodies', async () => {
    const long = 'x'.repeat(500);
    const a = await make([{ status: 400, body: { errorMessages: [long] } }]).client.get(
      '/rest/api/3/x',
    );
    expect(a.ok === false && a.error.detail?.length).toBe(200);
    const b = await make([{ status: 400, badJson: true }]).client.get('/rest/api/3/x');
    expect(b).toMatchObject({ ok: false, error: { kind: 'client' } });
    expect(b.ok === false && b.error.detail).toBeUndefined();
  });
});

describe('jira client: retries', () => {
  it('retries 429 using Retry-After seconds', async () => {
    const { client, time, net } = make([
      { status: 429, headers: { 'Retry-After': '2' } },
      { status: 200, body: { ok: 1 } },
    ]);
    const r = await client.get('/rest/api/3/issue/X-1');
    expect(r.ok).toBe(true);
    expect(time.sleeps).toEqual([2000]);
    expect(net.calls).toHaveLength(2);
    expect(client.stats()).toEqual({ requests: 2, retries: 1 });
  });

  it('retries 429 using an HTTP-date Retry-After', async () => {
    const time = fakeTime();
    const date = new Date(time.now() + 3000).toUTCString();
    const net = scripted([{ status: 429, headers: { 'retry-after': date } }, 200]);
    const client = createJiraClient({ request: net.request, sleep: time.sleep, now: time.now });
    await client.get('/rest/api/3/x');
    expect(time.sleeps[0]).toBeGreaterThan(1900);
    expect(time.sleeps[0]).toBeLessThanOrEqual(3000);
  });

  it('retries 429 on POST too, because the request was not processed', async () => {
    const { client, net } = make([429, { status: 201, body: { id: '9' } }]);
    const r = await client.post('/rest/api/3/issueLink', { a: 1 });
    expect(r.ok).toBe(true);
    expect(net.calls).toHaveLength(2);
  });

  it('gives up at once when Retry-After exceeds the cap and reports it', async () => {
    const { client, time, net } = make([{ status: 429, headers: { 'Retry-After': '120' } }], {
      maxRetryAfterMs: 30_000,
    });
    const r = await client.get('/rest/api/3/x');
    expect(r).toMatchObject({ ok: false, error: { kind: 'rate-limited', retryAfterMs: 120_000 } });
    expect(net.calls).toHaveLength(1);
    expect(time.sleeps).toEqual([]);
  });

  it('backs off exponentially with a cap when no Retry-After is given', async () => {
    const { client, time } = make([503, 503, 503, 200], { maxAttempts: 4 });
    const r = await client.get('/rest/api/3/x');
    expect(r.ok).toBe(true);
    expect(time.sleeps).toEqual([100, 200, 400]);
    const capped = make([503, 503, 503, 503, 200], { maxAttempts: 5, maxDelayMs: 250 });
    await capped.client.get('/rest/api/3/x');
    expect(capped.time.sleeps).toEqual([100, 200, 250, 250]);
  });

  it('applies jitter inside [half, full] of the delay', async () => {
    const low = make([503, 200], { random: () => 0 });
    await low.client.get('/rest/api/3/x');
    expect(low.time.sleeps).toEqual([50]);
  });

  it('stops after maxAttempts and reports the last failure', async () => {
    const { client, net } = make([500], { maxAttempts: 3 });
    const r = await client.get('/rest/api/3/x');
    expect(r).toMatchObject({ ok: false, error: { kind: 'server', status: 500, attempts: 3 } });
    expect(net.calls).toHaveLength(3);
  });

  it('retries network errors on GET but not on plain POST', async () => {
    const get = make([new Error('socket'), 200]);
    expect((await get.client.get('/rest/api/3/x')).ok).toBe(true);
    const post = make([new Error('socket'), 200]);
    const r = await post.client.post('/rest/api/3/issue/X-1/comment', {});
    expect(r).toMatchObject({ ok: false, error: { kind: 'network', attempts: 1 } });
    expect(post.net.calls).toHaveLength(1);
  });

  it('does not retry 5xx on POST unless declared idempotent', async () => {
    const plain = make([503, 200]);
    expect((await plain.client.post('/rest/api/3/issue/X-1/comment', {})).ok).toBe(false);
    expect(plain.net.calls).toHaveLength(1);
    const search = make([503, { status: 200, body: { issues: [] } }]);
    const r = await search.client.post('/rest/api/3/search/jql', {}, { idempotent: true });
    expect(r.ok).toBe(true);
    expect(search.net.calls).toHaveLength(2);
  });
});

describe('jira client: budgets', () => {
  it('refuses requests once the request budget is spent, counting retries', async () => {
    const { client, net } = make([503, 503, 200], { maxRequests: 2, maxAttempts: 5 });
    const first = await client.get('/rest/api/3/x');
    expect(first).toMatchObject({ ok: false, error: { kind: 'budget' } });
    expect(net.calls).toHaveLength(2);
    const second = await client.get('/rest/api/3/y');
    expect(second).toMatchObject({ ok: false, error: { kind: 'budget', attempts: 0 } });
    expect(net.calls).toHaveLength(2);
  });

  it('does not wait past the time budget', async () => {
    const time = fakeTime();
    const net = scripted([{ status: 429, headers: { 'Retry-After': '10' } }, 200]);
    const client = createJiraClient({
      request: net.request,
      sleep: time.sleep,
      now: time.now,
      deadlineMs: time.now() + 5000,
    });
    const r = await client.get('/rest/api/3/x');
    expect(r).toMatchObject({ ok: false, error: { kind: 'budget' } });
    expect(time.sleeps).toEqual([]);
    expect(net.calls).toHaveLength(1);
  });

  it('refuses to start after the deadline', async () => {
    const time = fakeTime();
    const net = scripted([200]);
    const client = createJiraClient({
      request: net.request,
      now: time.now,
      deadlineMs: time.now() - 1,
    });
    expect(await client.get('/rest/api/3/x')).toMatchObject({
      ok: false,
      error: { kind: 'budget' },
    });
    expect(net.calls).toHaveLength(0);
  });
});

describe('jira client: logging hygiene', () => {
  it('logs the path without its query string and never the body or detail', async () => {
    const lines: string[] = [];
    const logger: Logger = {
      warn: (m, f) => lines.push(JSON.stringify({ m, f })),
      debug: (m, f) => lines.push(JSON.stringify({ m, f })),
    };
    const { client } = make(
      [{ status: 503 }, { status: 400, body: { errorMessages: ['Jane Doe is not allowed'] } }],
      {
        logger,
      },
    );
    await client.post(
      '/rest/api/3/search/jql?jql=assignee%3D%22jane%40example.com%22',
      { secret: 'comment text' },
      { idempotent: true },
    );
    const log = lines.join('\n');
    expect(log).toContain('/rest/api/3/search/jql');
    expect(log).not.toContain('jane');
    expect(log).not.toContain('Jane');
    expect(log).not.toContain('comment text');
  });
});

describe('jira client: network error cause', () => {
  it('keeps a short cause for diagnosis without exposing it through the message', async () => {
    const { client } = make([new Error('x'.repeat(500))], { maxAttempts: 1 });
    const r = await client.get('/rest/api/3/x');
    expect(r).toMatchObject({
      ok: false,
      error: { kind: 'network', message: 'Network error talking to Jira' },
    });
    expect(r.ok === false && r.error.detail).toHaveLength(200);
  });
});
