import type { EdgeChange } from '../analysis/analyze';
import type { JiraClient } from '../jira/client';
import { jiraPath } from '../jira/path';
import type { SlipEvent } from '../engine';
import type { ConsumerDeps } from '../triggers/consumer';
import { handleMessage } from '../triggers/consumer';
import type { DemoState, Repos } from '../storage';
import { DEMO_PROJECTS, MARKER_PROPERTY, NEXT_STEP, SLIP_SPRINT, SLIP_TARGET } from './scenario';
import type { SlipStep } from './scenario';

export interface DemoActionDeps {
  jira: JiraClient;
  consumer: ConsumerDeps;
  settings: Repos['settings'];
}

export interface DemoActionResult {
  ok: boolean;
  /** Plain-language reason when `ok` is false. */
  message?: string;
  step?: SlipStep;
  slip?: SlipEvent;
  changes?: EdgeChange[];
  commentsPosted?: number;
}

async function readyState(deps: DemoActionDeps): Promise<DemoState | undefined> {
  const state = await deps.consumer.repos.meta.demo.get();
  return state && state.status === 'ready' ? state : undefined;
}

async function moveTarget(
  deps: DemoActionDeps,
  state: DemoState,
  step: SlipStep,
): Promise<string | undefined> {
  const project = SLIP_TARGET.split('-')[0] as string;
  const sprintId = state.sprints[project]?.[SLIP_SPRINT[step] - 1];
  if (!sprintId) return 'The demo sprints are missing. Reset the demo and load it again.';
  const moved = await deps.jira.post(jiraPath`/rest/agile/1.0/sprint/${sprintId}/issue`, {
    issues: [SLIP_TARGET],
  });
  return moved.ok ? undefined : `Jira would not move ${SLIP_TARGET} (${moved.error.kind}).`;
}

/** Run the real analysis on the slip target. Demo actions skip the cooldown but never the dedupe. */
async function reanalyze(deps: DemoActionDeps, state: DemoState) {
  const id = state.issues[SLIP_TARGET];
  return handleMessage(
    { type: 'analyze-issue', issueId: id },
    { ...deps.consumer, bypassCooldown: true },
  );
}

/** Move SLIPPLAT-1 to the sprint of the next step (S1, S3, S4) and analyse it, synchronously. */
export async function simulateSlip(deps: DemoActionDeps): Promise<DemoActionResult> {
  const state = await readyState(deps);
  if (!state) return { ok: false, message: 'Load the demo data first.' };
  const next = NEXT_STEP[state.slipStep];
  if (!next)
    return {
      ok: false,
      message: 'The slip is at its last step. Rewind to start again.',
      step: state.slipStep,
    };
  const failure = await moveTarget(deps, state, next);
  if (failure) return { ok: false, message: failure, step: state.slipStep };
  state.slipStep = next;
  await deps.consumer.repos.meta.demo.set('', state);
  const out = await reanalyze(deps, state);
  return {
    ok: true,
    step: next,
    slip: out.result?.slip,
    changes: out.result?.changes ?? [],
    commentsPosted: out.drained?.commentsPosted ?? 0,
  };
}

interface CommentPage {
  comments?: { id: string; author?: { accountType?: string }; body?: unknown }[];
}

/**
 * Delete the alert comments Slipstream posted on the demo issues, so a rewound demo starts clean
 * and repeated runs do not pile up stale comments. Only demo issues, only comments written by the
 * app whose text starts with "Slipstream:". Best effort: a failure leaves the comment in place.
 */
export async function deleteDemoAlertComments(
  jira: JiraClient,
  issueIds: string[],
): Promise<number> {
  let deleted = 0;
  for (const id of issueIds) {
    const page = await jira.get<CommentPage>(
      jiraPath`/rest/api/3/issue/${id}/comment?maxResults=100&orderBy=-created`,
    );
    if (!page.ok) continue;
    for (const c of page.data?.comments ?? []) {
      const byApp = c.author?.accountType === 'app';
      const ours = JSON.stringify(c.body ?? '').includes('Slipstream:');
      if (!byApp || !ours) continue;
      const del = await jira.delete(jiraPath`/rest/api/3/issue/${id}/comment/${c.id}`);
      if (del.ok) deleted += 1;
    }
  }
  return deleted;
}

/** Put SLIPPLAT-1 back in its first sprint and forget the alerts, so the walkthrough can run again. */
export async function rewindSlip(deps: DemoActionDeps): Promise<DemoActionResult> {
  const state = await readyState(deps);
  if (!state) return { ok: false, message: 'Load the demo data first.' };
  const { repos } = deps.consumer;
  const failure = await moveTarget(deps, state, 'S1');
  if (failure) return { ok: false, message: failure, step: state.slipStep };
  const ids = Object.values(state.issues);
  await deleteDemoAlertComments(deps.jira, ids);
  await repos.alerts.clearForDependents(ids);
  for (const id of ids) await repos.meta.clearReevalMarker(id);
  const targetId = state.issues[SLIP_TARGET] as string;
  await repos.edges.clearSlip(targetId);
  state.slipStep = 'S1';
  await repos.meta.demo.set('', state);
  // Re-read the issue so edges and the snapshot match the rewound sprint.
  await reanalyze(deps, state);
  await repos.edges.clearSlip(targetId);
  return { ok: true, step: 'S1' };
}

/** Delete the demo projects and everything stored about them. Only projects this app created and marked. */
export async function resetDemo(deps: DemoActionDeps): Promise<DemoActionResult> {
  const { repos } = deps.consumer;
  const state = await repos.meta.demo.get();
  if (!state) return { ok: true };
  await repos.meta.demo.set('', {
    ...state,
    status: 'resetting',
    progress: 'Removing the demo data',
  });
  const known = new Set<string>(DEMO_PROJECTS.map((p) => p.key));
  for (const key of Object.keys(state.projects)) {
    if (!known.has(key)) continue;
    const marker = await deps.jira.get(
      jiraPath`/rest/api/3/project/${key}/properties/${MARKER_PROPERTY}`,
    );
    const exists = await deps.jira.get(jiraPath`/rest/api/3/project/${key}`);
    if (exists.ok && !marker.ok) continue; // not ours any more: leave it alone
    if (exists.ok) {
      const del = await deps.jira.delete(jiraPath`/rest/api/3/project/${key}?enableUndo=false`);
      if (!del.ok) {
        await repos.meta.demo.set('', {
          ...state,
          status: 'failed',
          error: `Could not delete ${key}.`,
          progress: `Could not delete ${key}.`,
        });
        return {
          ok: false,
          message: `Jira would not delete ${key} (${del.error.kind}). Try again.`,
        };
      }
    }
  }
  const ids = Object.values(state.issues);
  for (const id of ids) await repos.edges.deleteForIssue(id);
  await repos.snapshots.deleteMany(ids);
  await repos.alerts.clearForDependents(ids);
  for (const id of ids) await repos.meta.clearReevalMarker(id);
  const settings = await deps.settings.get();
  const labels = { ...settings.projectTeamLabels };
  for (const p of DEMO_PROJECTS) delete labels[p.key];
  await deps.settings.save({
    projects: settings.projects.filter((k) => !known.has(k)),
    projectTeamLabels: labels,
  });
  await repos.meta.demo.delete();
  return { ok: true };
}
