import { addDays } from '../engine/dates';
import type { JiraClient } from '../jira/client';
import { jiraPath, withQuery } from '../jira/path';
import type { DemoPhase, DemoState, Repos } from '../storage';
import {
  DEMO_LINKS,
  DEMO_PROJECTS,
  DEMO_STORIES,
  LABEL,
  MARKER_PROPERTY,
  RELEASE_NAME,
  RELEASE_OFFSET_DAYS,
  SPRINT_COUNT,
  SPRINT_DAYS,
  sprintName,
} from './scenario';

export interface SeedDeps {
  jira: JiraClient;
  repos: Pick<Repos, 'meta' | 'settings'>;
  now: () => number;
  /** Human who becomes project lead and assignee, so alert mentions reach a real person. */
  leadAccountId: string;
  /** Site time zone, for the load day. */
  timeZone?: string;
  /** Stop and report `done: false` after this long so the caller can continue in a new invocation. */
  budgetMs?: number;
  /** Analyse one issue once everything exists (the real analysis, so edges and snapshots are stored). */
  analyze: (issueId: string) => Promise<void>;
  logger?: {
    info(message: string, fields?: Record<string, string | number | boolean | undefined>): void;
  };
}

export type SeedResult = { done: boolean; state: DemoState };

const PHASES: DemoPhase[] = [
  'preflight',
  'projects',
  'sprints',
  'issues',
  'placement',
  'epics',
  'links',
  'settings',
  'analysis',
  'done',
];
const iso = (day: string, hour = 9) => `${day}T${String(hour).padStart(2, '0')}:00:00.000Z`;

class Failure extends Error {}

/** The date `YYYY-MM-DD` of `nowMs` in the site's time zone. */
export function loadDay(nowMs: number, timeZone = 'UTC'): string {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(nowMs);
  } catch {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(nowMs);
  }
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${g('year')}-${g('month')}-${g('day')}`;
}

export function initialState(
  deps: Pick<SeedDeps, 'now' | 'leadAccountId' | 'timeZone'>,
): DemoState {
  return {
    status: 'loading',
    phase: 'preflight',
    progress: 'Starting',
    day0: loadDay(deps.now(), deps.timeZone),
    loadedAt: deps.now(),
    leadAccountId: deps.leadAccountId,
    projects: {},
    boards: {},
    sprints: {},
    versions: {},
    issues: {},
    links: [],
    slipStep: 'S1',
  };
}

/**
 * Create the demo site step by step. Safe to call again after a stop or a crash: every step looks at
 * the recorded state first, and a project is only ever adopted if it carries this app's marker
 * property. A key that exists without the marker aborts the load without touching anything.
 */
export async function runSeed(deps: SeedDeps): Promise<SeedResult> {
  const started = deps.now();
  const budget = deps.budgetMs ?? 80_000;
  let state = (await deps.repos.meta.demo.get()) ?? initialState(deps);
  if (state.status === 'ready' && state.phase === 'done') return { done: true, state };
  // A failed load keeps what it created and continues from where it stopped (a blocked key or a
  // missing permission may have been fixed meanwhile). Any other state starts fresh.
  if (state.status === 'failed') state = { ...state, status: 'loading', error: undefined };
  else if (state.status !== 'loading') state = { ...initialState(deps), status: 'loading' };

  let units = 0;
  const save = async (patch: Partial<DemoState>, isUnit = true) => {
    if (isUnit) units++;
    // In place, so the step that is running sees its own earlier saves.
    Object.assign(state, patch);
    await deps.repos.meta.demo.set('', state);
  };
  // Never out of time before one unit of work is done, so every invocation makes progress.
  const outOfTime = () => units > 0 && deps.now() - started > budget;

  try {
    for (const phase of PHASES) {
      if (PHASES.indexOf(phase) < PHASES.indexOf(state.phase)) continue;
      if (outOfTime()) return { done: false, state };
      await save({ phase, progress: PROGRESS[phase] }, false);
      await STEPS[phase]?.(deps, state, save, outOfTime);
      if (phase !== 'done' && outOfTime() && !isComplete(phase, state))
        return { done: false, state };
    }
    await save({ status: 'ready', phase: 'done', progress: 'Demo data is ready' });
    return { done: true, state };
  } catch (e) {
    const message =
      e instanceof Failure ? e.message : 'Jira refused a request while creating the demo data.';
    await save({ status: 'failed', error: message, progress: message });
    deps.logger?.info('demo load failed', { phase: state.phase });
    return { done: true, state };
  }
}

const PROGRESS: Record<DemoPhase, string> = {
  preflight: 'Checking the site',
  projects: 'Creating the three projects',
  sprints: 'Creating sprints and release 4.2',
  issues: 'Creating stories',
  placement: 'Planning stories into sprints',
  epics: 'Creating epics',
  links: 'Linking dependencies',
  settings: 'Turning on watching',
  analysis: 'Checking every dependency',
  done: 'Demo data is ready',
};

type Save = (patch: Partial<DemoState>, isUnit?: boolean) => Promise<void>;
type Step = (
  deps: SeedDeps,
  state: DemoState,
  save: Save,
  outOfTime: () => boolean,
) => Promise<void>;

function isComplete(phase: DemoPhase, s: DemoState): boolean {
  switch (phase) {
    case 'projects':
      return DEMO_PROJECTS.every((p) => s.projects[p.key]);
    case 'sprints':
      return DEMO_PROJECTS.every(
        (p) => (s.sprints[p.key]?.length ?? 0) === SPRINT_COUNT && s.versions[p.key],
      );
    case 'issues':
      return DEMO_STORIES.every((st) => s.issues[st.key]);
    case 'links':
      return s.links.length === DEMO_LINKS.length;
    default:
      return true;
  }
}

const STEPS: Partial<Record<DemoPhase, Step>> = {
  async preflight(deps) {
    const boards = await deps.jira.get('/rest/agile/1.0/board?maxResults=1');
    if (!boards.ok) {
      throw new Failure(
        'This site has no Jira Software, or the app may not read boards. The demo needs Jira Software (scrum boards with sprints).',
      );
    }
    for (const p of DEMO_PROJECTS) {
      const existing = await deps.jira.get<{ id: string }>(jiraPath`/rest/api/3/project/${p.key}`);
      if (!existing.ok) continue;
      const marker = await deps.jira.get(
        jiraPath`/rest/api/3/project/${p.key}/properties/${MARKER_PROPERTY}`,
      );
      if (!marker.ok)
        throw new Failure(
          `A project with the key ${p.key} already exists and was not created by Slipstream, so nothing was changed. Rename or remove it, then load the demo again.`,
        );
    }
  },

  async projects(deps, state, save) {
    for (const p of DEMO_PROJECTS) {
      if (state.projects[p.key]) continue;
      let id: string | undefined;
      const existing = await deps.jira.get<{ id: string }>(jiraPath`/rest/api/3/project/${p.key}`);
      if (existing.ok) {
        const marker = await deps.jira.get(
          jiraPath`/rest/api/3/project/${p.key}/properties/${MARKER_PROPERTY}`,
        );
        if (!marker.ok)
          throw new Failure(
            `A project with the key ${p.key} appeared that Slipstream did not create. Nothing else was changed.`,
          );
        id = existing.data.id; // adopted after an interrupted load
      } else {
        const created = await deps.jira.post<{ id: number | string }>('/rest/api/3/project', {
          key: p.key,
          name: p.name,
          description:
            'Created by Slipstream for the demo. Safe to delete from Slipstream settings.',
          projectTypeKey: 'software',
          projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-scrum-classic',
          leadAccountId: deps.leadAccountId,
          assigneeType: 'PROJECT_LEAD',
        });
        if (!created.ok)
          throw new Failure(
            created.error.kind === 'client'
              ? `Jira would not create the project ${p.key}. A deleted project in the Jira trash may still hold that key: open Projects, then Trash, delete ${p.key} for good, and load again.`
              : `Jira would not create the project ${p.key} (${created.error.kind}). The app needs permission to create projects.`,
          );
        id = String(created.data.id);
        const mark = await deps.jira.put(
          jiraPath`/rest/api/3/project/${p.key}/properties/${MARKER_PROPERTY}`,
          { createdBy: 'slipstream', version: 1 },
        );
        if (!mark.ok)
          throw new Failure(
            `The project ${p.key} was created but could not be marked, so it was left alone. Delete it by hand and try again.`,
          );
      }
      await save({ projects: { ...state.projects, [p.key]: id } });
    }
  },

  async sprints(deps, state, save, outOfTime) {
    for (const p of DEMO_PROJECTS) {
      if (outOfTime()) return;
      let board = state.boards[p.key];
      if (!board) {
        for (let attempt = 0; attempt < 8 && !board; attempt++) {
          const b = await deps.jira.get<{ values?: { id: number }[] }>(
            withQuery('/rest/agile/1.0/board', { projectKeyOrId: p.key }),
          );
          board = b.ok ? b.data.values?.[0]?.id : undefined;
          if (!board) await new Promise((r) => setTimeout(r, 1500));
        }
        if (!board) throw new Failure(`The board for ${p.key} did not appear. Try loading again.`);
        await save({ boards: { ...state.boards, [p.key]: board } });
      }
      if (!state.versions[p.key]) {
        const v = await deps.jira.post<{ id: string }>('/rest/api/3/version', {
          project: p.key,
          name: RELEASE_NAME,
          releaseDate: addDays(state.day0, RELEASE_OFFSET_DAYS),
        });
        if (!v.ok) throw new Failure(`Could not create release ${RELEASE_NAME} in ${p.key}.`);
        await save({ versions: { ...state.versions, [p.key]: v.data.id } });
      }
      const ids = [...(state.sprints[p.key] ?? [])];
      for (let n = ids.length + 1; n <= SPRINT_COUNT; n++) {
        const start = addDays(state.day0, (n - 1) * SPRINT_DAYS);
        const end = addDays(state.day0, n * SPRINT_DAYS);
        const sprint = await deps.jira.post<{ id: number }>('/rest/agile/1.0/sprint', {
          name: sprintName(p.key, n),
          originBoardId: board,
          startDate: iso(start, 9),
          endDate: iso(end, 17),
          goal:
            n === 1
              ? 'Active sprint of the Slipstream demo'
              : 'Planned sprint of the Slipstream demo',
        });
        if (!sprint.ok)
          throw new Failure(`Could not create a sprint in ${p.key} (${sprint.error.kind}).`);
        ids.push(sprint.data.id);
        if (n === 1) {
          const active = await deps.jira.post(jiraPath`/rest/agile/1.0/sprint/${sprint.data.id}`, {
            state: 'active',
            startDate: iso(start, 0),
            endDate: iso(end, 17),
          });
          if (!active.ok) throw new Failure(`Could not start the first sprint in ${p.key}.`);
        }
        await save({ sprints: { ...state.sprints, [p.key]: [...ids] } });
      }
    }
  },

  async issues(deps, state, save, outOfTime) {
    for (const story of DEMO_STORIES) {
      if (state.issues[story.key]) continue;
      if (outOfTime()) return;
      const project = story.key.split('-')[0] as string;
      const created = await deps.jira.post<{ id: string; key: string }>('/rest/api/3/issue', {
        fields: {
          project: { key: project },
          issuetype: { name: 'Story' },
          summary: story.summary,
          labels: [LABEL],
          assignee: { accountId: deps.leadAccountId },
          ...(story.dueOffset !== undefined
            ? { duedate: addDays(state.day0, story.dueOffset) }
            : {}),
          ...(story.release ? { fixVersions: [{ name: RELEASE_NAME }] } : {}),
        },
      });
      if (!created.ok) throw new Failure(`Could not create ${story.key} (${created.error.kind}).`);
      if (created.data.key !== story.key)
        throw new Failure(
          `Expected ${story.key} but Jira created ${created.data.key}. The project is not empty, so nothing more was created.`,
        );
      await save({ issues: { ...state.issues, [story.key]: created.data.id } });
      if (story.started) {
        const t = await deps.jira.get<{
          transitions?: { id: string; to?: { statusCategory?: { key: string } } }[];
        }>(jiraPath`/rest/api/3/issue/${story.key}/transitions`);
        const progress = t.ok
          ? t.data.transitions?.find((x) => x.to?.statusCategory?.key === 'indeterminate')
          : undefined;
        if (progress)
          await deps.jira.post(jiraPath`/rest/api/3/issue/${story.key}/transitions`, {
            transition: { id: progress.id },
          });
      }
    }
  },

  async placement(deps, state) {
    for (const p of DEMO_PROJECTS) {
      for (let n = 1; n <= SPRINT_COUNT; n++) {
        const keys = DEMO_STORIES.filter(
          (s) => s.key.startsWith(`${p.key}-`) && s.sprint === n,
        ).map((s) => s.key);
        const sprintId = state.sprints[p.key]?.[n - 1];
        if (keys.length === 0 || !sprintId) continue;
        const moved = await deps.jira.post(jiraPath`/rest/agile/1.0/sprint/${sprintId}/issue`, {
          issues: keys,
        });
        if (!moved.ok) throw new Failure(`Could not plan stories into sprint ${n} of ${p.key}.`);
      }
    }
  },

  async epics(deps, state, save) {
    for (const p of DEMO_PROJECTS) {
      const key = `${p.key}-epic`;
      if (state.issues[key]) continue;
      const epic = await deps.jira.post<{ id: string; key: string }>('/rest/api/3/issue', {
        fields: {
          project: { key: p.key },
          issuetype: { name: 'Epic' },
          summary: `${p.team} release ${RELEASE_NAME}`,
          labels: [LABEL],
        },
      });
      if (!epic.ok) continue; // epics are decoration: a project without the Epic type still works
      await save({ issues: { ...state.issues, [key]: epic.data.id } });
      for (const story of DEMO_STORIES.filter((s) => s.key.startsWith(`${p.key}-`))) {
        await deps.jira.put(jiraPath`/rest/api/3/issue/${story.key}`, {
          fields: { parent: { key: epic.data.key } },
        });
      }
    }
  },

  async links(deps, state, save) {
    for (const [blocker, dependent] of DEMO_LINKS) {
      const id = `${blocker}>${dependent}`;
      if (state.links.includes(id)) continue;
      // Jira stores "source blocks destination" and `inwardIssue` is the source (verified live).
      const link = await deps.jira.post('/rest/api/3/issueLink', {
        type: { name: 'Blocks' },
        inwardIssue: { key: blocker },
        outwardIssue: { key: dependent },
      });
      if (!link.ok) throw new Failure(`Could not link ${blocker} to ${dependent}.`);
      await save({ links: [...state.links, id] });
    }
  },

  async settings(deps, state) {
    const current = await deps.repos.settings.get();
    const projects = [...new Set([...current.projects, ...DEMO_PROJECTS.map((p) => p.key)])];
    const labels = {
      ...current.projectTeamLabels,
      ...Object.fromEntries(DEMO_PROJECTS.map((p) => [p.key, p.team])),
    };
    const saved = await deps.repos.settings.save({ projects, projectTeamLabels: labels });
    if (!saved.ok) throw new Failure('Could not turn on watching for the demo projects.');
    void state;
  },

  async analysis(deps, state) {
    for (const story of DEMO_STORIES) {
      const id = state.issues[story.key];
      if (id) await deps.analyze(id);
    }
  },
};
