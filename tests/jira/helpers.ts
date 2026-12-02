import type { HttpResponse, RequestInit, Requester } from '../../src/jira/types';

export type Step =
  | number
  | Error
  | {
      status: number;
      headers?: Record<string, string>;
      body?: unknown;
      badJson?: boolean;
      empty?: boolean;
    };

export function response(step: Exclude<Step, Error | number> | number): HttpResponse {
  const s = typeof step === 'number' ? { status: step } : step;
  const headers = s.headers ?? {};
  return {
    status: s.status,
    headers: {
      get: (name: string) =>
        Object.entries(headers).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1] ?? null,
    },
    json: async () => {
      if ('badJson' in s && s.badJson) throw new SyntaxError('bad json');
      return 'body' in s ? s.body : {};
    },
    text: async () => {
      if ('badJson' in s && s.badJson) return '{not json';
      if ('empty' in s && s.empty) return '';
      return JSON.stringify('body' in s ? s.body : {});
    },
  };
}

/** A requester that plays back scripted steps and records every call. */
export function scripted(steps: Step[]) {
  const calls: { path: string; init: RequestInit }[] = [];
  let i = 0;
  const request: Requester = async (path, init) => {
    calls.push({ path, init });
    const step = steps[Math.min(i++, steps.length - 1)] as Step;
    if (step instanceof Error) throw step;
    return response(step);
  };
  return { request, calls };
}

/** Clock and sleep that never really wait. */
export function fakeTime(start = 1_800_000_000_000) {
  let t = start;
  const sleeps: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
    sleeps,
    advance: (ms: number) => {
      t += ms;
    },
  };
}
