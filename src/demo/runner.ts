import { analyzeIssue } from '../analysis/analyze';
import type { AnalysisDeps } from '../analysis/analyze';
import type { DemoStatusData } from '../shared/dto';
import type { Repos } from '../storage';
import type { QueuePort } from '../triggers/handler';
import { resetDemo } from './actions';
import type { DemoActionDeps } from './actions';
import { DEMO_PROJECTS, NEXT_STEP } from './scenario';
import { initialState, runSeed } from './seed';

/** Queue messages of the demo. A load runs in slices of about 80 s and hands the rest to a new event. */
export type DemoMessage = { type: 'demo-load'; leadAccountId: string } | { type: 'demo-reset' };

export const isDemoMessage = (m: unknown): m is DemoMessage =>
  typeof m === 'object' &&
  m !== null &&
  ['demo-load', 'demo-reset'].includes((m as { type?: unknown }).type as string);

export interface RunnerDeps {
  actions: DemoActionDeps;
  analysis: AnalysisDeps;
  queue: QueuePort;
  now: () => number;
  timeZone?: string;
  budgetMs?: number;
}

export async function runDemoMessage(
  message: DemoMessage,
  deps: RunnerDeps,
): Promise<'continued' | 'done'> {
  const { repos } = deps.actions.consumer;
  if (message.type === 'demo-reset') {
    await resetDemo(deps.actions);
    return 'done';
  }
  const result = await runSeed({
    jira: deps.actions.jira,
    repos: { meta: repos.meta, settings: deps.actions.settings },
    now: deps.now,
    leadAccountId: message.leadAccountId,
    timeZone: deps.timeZone,
    budgetMs: deps.budgetMs,
    analyze: async (id) => {
      // Settings were changed by the seeder: read them again.
      const settings = await deps.actions.settings.get();
      await analyzeIssue(id, { ...deps.analysis, settings }, { detectSlip: false });
    },
  });
  if (result.done) return 'done';
  await deps.queue.push([{ body: message, delayInSeconds: 1 }]);
  return 'continued';
}

/**
 * The "Load" click. Returns false when a load is already running. A failed load keeps its state and
 * resumes; a finished one is left alone (reset first).
 */
export async function requestLoad(
  leadAccountId: string,
  deps: Pick<RunnerDeps, 'queue' | 'now' | 'timeZone'> & { repos: Pick<Repos, 'meta'> },
): Promise<{ ok: boolean; message: string }> {
  const state = await deps.repos.meta.demo.get();
  if (state?.status === 'ready') return { ok: false, message: 'The demo data is already loaded.' };
  if (state?.status === 'resetting')
    return { ok: false, message: 'The demo data is being removed. Wait for that to finish.' };
  if (state?.status === 'loading' && deps.now() - state.loadedAt < 10 * 60_000)
    return { ok: false, message: 'The demo data is already loading.' };
  if (!state)
    await deps.repos.meta.demo.set(
      '',
      initialState({ now: deps.now, leadAccountId, timeZone: deps.timeZone }),
    );
  await deps.queue.push([{ body: { type: 'demo-load', leadAccountId } satisfies DemoMessage }]);
  return { ok: true, message: 'Loading the demo data. This takes about a minute.' };
}

export async function requestReset(
  deps: Pick<RunnerDeps, 'queue'> & { repos: Pick<Repos, 'meta'> },
): Promise<{ ok: boolean; message: string }> {
  const state = await deps.repos.meta.demo.get();
  if (!state) return { ok: true, message: 'There is no demo data to remove.' };
  if (state.status === 'loading')
    return { ok: false, message: 'The demo data is still loading. Wait for it, then reset.' };
  await deps.repos.meta.demo.set('', {
    ...state,
    status: 'resetting',
    progress: 'Removing the demo data',
  });
  await deps.queue.push([{ body: { type: 'demo-reset' } satisfies DemoMessage }]);
  return { ok: true, message: 'Removing the demo data.' };
}

export async function demoStatus(repos: Pick<Repos, 'meta'>): Promise<DemoStatusData> {
  const state = await repos.meta.demo.get();
  if (!state) return { status: 'none', projects: [] };
  return {
    status: state.status,
    progress: state.progress,
    error: state.error,
    step: state.slipStep,
    nextStep: state.status === 'ready' ? NEXT_STEP[state.slipStep] : undefined,
    projects: DEMO_PROJECTS.map((p) => p.key).filter((k) => state.projects[k]),
  };
}
