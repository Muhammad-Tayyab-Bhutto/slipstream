import { describe, expect, it } from 'vitest';
import { paginateOffset, paginateToken } from '../../src/jira/paginate';
import type { JiraResult } from '../../src/jira/types';

const ok = <T>(data: T): JiraResult<T> => ({ ok: true, status: 200, data });
const err = (): JiraResult<never> => ({
  ok: false,
  error: { kind: 'server', message: 'x', attempts: 4, status: 500 },
});

describe('paginateOffset', () => {
  it('collects pages until total is reached, advancing by items returned', async () => {
    const all = Array.from({ length: 7 }, (_, i) => i);
    const starts: number[] = [];
    const r = await paginateOffset<number>(async (startAt) => {
      starts.push(startAt);
      return ok({ items: all.slice(startAt, startAt + 3), total: 7 });
    });
    expect(r).toMatchObject({ ok: true, data: { items: all, truncated: false } });
    expect(starts).toEqual([0, 3, 6]);
  });

  it('copes with servers that return fewer items than asked (short pages)', async () => {
    const all = [1, 2, 3, 4, 5];
    const sizes = [2, 1, 2];
    let call = 0;
    let at = 0;
    const r = await paginateOffset<number>(async (startAt) => {
      expect(startAt).toBe(at);
      const n = sizes[call++] as number;
      at += n;
      return ok({ items: all.slice(startAt, startAt + n), isLast: at >= all.length });
    });
    expect(r.ok && r.data.items).toEqual(all);
  });

  it('stops on an empty page even without isLast or total', async () => {
    let call = 0;
    const r = await paginateOffset<number>(async () => ok({ items: call++ === 0 ? [1] : [] }));
    expect(r.ok && r.data.items).toEqual([1]);
  });

  it('honours maxItems and flags truncation', async () => {
    const r = await paginateOffset<number>(
      async (s) => ok({ items: [s, s + 1, s + 2], total: 1000 }),
      {
        maxItems: 5,
      },
    );
    expect(r).toMatchObject({ ok: true, data: { truncated: true } });
    expect(r.ok && r.data.items).toHaveLength(5);
  });

  it('honours maxPages', async () => {
    let calls = 0;
    const r = await paginateOffset<number>(async () => ok({ items: [calls++], total: 1000 }), {
      maxPages: 3,
    });
    expect(calls).toBe(3);
    expect(r.ok && r.data.truncated).toBe(true);
  });

  it('returns the error from a failing page', async () => {
    let call = 0;
    const r = await paginateOffset<number>(async () =>
      call++ === 0 ? ok({ items: [1], total: 9 }) : err(),
    );
    expect(r).toMatchObject({ ok: false, error: { kind: 'server' } });
  });
});

describe('paginateToken', () => {
  it('follows nextPageToken until the last page', async () => {
    const pages: Record<string, { items: number[]; nextPageToken?: string }> = {
      start: { items: [1, 2], nextPageToken: 'a' },
      a: { items: [3], nextPageToken: 'b' },
      b: { items: [4] },
    };
    const tokens: (string | undefined)[] = [];
    const r = await paginateToken<number>(async (t) => {
      tokens.push(t);
      return ok(pages[t ?? 'start'] as { items: number[] });
    });
    expect(r.ok && r.data.items).toEqual([1, 2, 3, 4]);
    expect(tokens).toEqual([undefined, 'a', 'b']);
  });

  it('stops when isLast is set even if a token is present', async () => {
    let calls = 0;
    await paginateToken<number>(async () => {
      calls++;
      return ok({ items: [1], nextPageToken: 'x', isLast: true });
    });
    expect(calls).toBe(1);
  });

  it('stops on a repeated token instead of looping forever', async () => {
    let calls = 0;
    const r = await paginateToken<number>(async () => {
      calls++;
      return ok({ items: [calls], nextPageToken: 'same' });
    });
    expect(calls).toBe(2);
    expect(r.ok).toBe(true);
  });

  it('honours maxItems and returns page errors', async () => {
    const r = await paginateToken<number>(
      async (t) => ok({ items: [1, 2, 3], nextPageToken: `${t}x` }),
      {
        maxItems: 4,
      },
    );
    expect(r.ok && r.data).toMatchObject({ truncated: true });
    expect(r.ok && r.data.items).toHaveLength(4);
    expect((await paginateToken<number>(async () => err())).ok).toBe(false);
  });
});
