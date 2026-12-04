/**
 * The demo scenario (design.md section 9). Plain data: dates are offsets in days from the day the
 * demo is loaded, so it works whenever it is run. tests/fixtures/demo.ts is checked against this
 * file so the golden test and the real seed cannot drift apart.
 */

export interface DemoProject {
  key: string;
  name: string;
  team: string;
}

/** Jira keys cannot contain a hyphen, so the prefix is SLIP (not SLIP-DEMO). */
export const DEMO_PROJECTS: DemoProject[] = [
  { key: 'SLIPPLAT', name: 'Slipstream Demo: Platform', team: 'Platform' },
  { key: 'SLIPPAY', name: 'Slipstream Demo: Payments', team: 'Payments' },
  { key: 'SLIPMOB', name: 'Slipstream Demo: Mobile', team: 'Mobile' },
];

export interface DemoStory {
  key: string;
  summary: string;
  /** Sprint number 1 to 4 (sprint n ends n weeks after the load day; sprint 1 is active). */
  sprint?: 1 | 2 | 3 | 4;
  /** Due date as days after the load day. */
  dueOffset?: number;
  /** Fix version "4.2". */
  release?: boolean;
  /** Work has started (status category In Progress). */
  started?: boolean;
}

/** Keys follow creation order in each project: stories first, then the epic (so story numbers are stable). */
export const DEMO_STORIES: DemoStory[] = [
  { key: 'SLIPPLAT-1', summary: 'Auth token service v2', sprint: 1, started: true },
  { key: 'SLIPPLAT-2', summary: 'Rate-limit gateway', sprint: 1 },
  { key: 'SLIPPLAT-3', summary: 'Event bus schema', sprint: 1 },
  { key: 'SLIPPLAT-4', summary: 'Gateway documentation', sprint: 2 },
  { key: 'SLIPPAY-1', summary: 'Checkout on the new auth', sprint: 2, release: true },
  { key: 'SLIPPAY-2', summary: 'Refund API on the gateway', sprint: 2 },
  { key: 'SLIPPAY-3', summary: 'Saved cards migration', dueOffset: 17 },
  { key: 'SLIPMOB-1', summary: 'Mobile checkout', sprint: 3 },
  { key: 'SLIPMOB-2', summary: 'Biometric login', sprint: 3 },
  { key: 'SLIPMOB-3', summary: 'Push events', sprint: 2 },
  { key: 'SLIPMOB-4', summary: 'Refund screen', sprint: 3 },
];

/** [blocker, dependent]. The chain SLIPPLAT-1 -> SLIPPAY-1 -> SLIPMOB-1 is the three-level one; the last link stays inside one team. */
export const DEMO_LINKS: [string, string][] = [
  ['SLIPPLAT-1', 'SLIPPAY-1'],
  ['SLIPPLAT-1', 'SLIPPAY-3'],
  ['SLIPPLAT-1', 'SLIPMOB-2'],
  ['SLIPPAY-1', 'SLIPMOB-1'],
  ['SLIPPLAT-2', 'SLIPPAY-2'],
  ['SLIPPLAT-3', 'SLIPMOB-3'],
  ['SLIPPAY-2', 'SLIPMOB-4'],
  ['SLIPPLAT-2', 'SLIPPLAT-4'],
];

export const RELEASE_NAME = '4.2';
export const RELEASE_OFFSET_DAYS = 18;
export const SPRINT_DAYS = 7;
export const SPRINT_COUNT = 4;
export const LABEL = 'slipstream-demo';
/** Project property that marks a project as created by this app. */
export const MARKER_PROPERTY = 'slipstream.demo';

/** The issue "Simulate slip" moves, and where it sits at each step. */
export const SLIP_TARGET = 'SLIPPLAT-1';
export type SlipStep = 'S1' | 'S3' | 'S4';
export const SLIP_SPRINT: Record<SlipStep, 1 | 3 | 4> = { S1: 1, S3: 3, S4: 4 };
export const NEXT_STEP: Record<SlipStep, SlipStep | undefined> = {
  S1: 'S3',
  S3: 'S4',
  S4: undefined,
};

export const sprintName = (projectKey: string, n: number) => `${projectKey} Sprint ${n}`;
