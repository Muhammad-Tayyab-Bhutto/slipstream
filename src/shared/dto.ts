/** Data shapes shared by the resolvers, the UI Kit frontends and the Rovo actions. Plain JSON only. */

export type SeverityName = 'critical' | 'high' | 'watch' | 'no-eta' | 'none';

export interface SlipInfo {
  from?: string;
  to?: string;
  /** Epoch seconds. */
  at?: number;
}

export interface RiskRow {
  /** Edge identity, for actions (accept risk). */
  blockerId: string;
  dependentId: string;
  /** The issue shown in this row (the blocker in "Blocked by", the dependent in "Blocking"). */
  key: string;
  summary: string;
  url?: string;
  team?: string;
  owner?: string;
  severity: SeverityName;
  /** Projected blocker ETA used for the severity. */
  blockerEta?: string;
  dependentEta?: string;
  release?: string;
  /** Upstream issue that sets the projected ETA, when it is not the blocker itself. */
  projectedVia?: string;
  marginDays?: number;
  /** For No ETA: the issue to fix. */
  missingEtaKey?: string;
  slip?: SlipInfo;
  stale?: boolean;
  accepted?: boolean;
  /** The app or user cannot see the other issue. */
  restricted?: boolean;
  sameTeam?: boolean;
  /** For "Blocked by" rows: the blocking team and the people to talk to about the date. */
  talkTo?: TalkTo;
}
export interface TalkTo {
  team?: string;
  /** Where the people came from: Teamwork Graph team members, or Jira (assignee, project lead). */
  source: TeamDataSource;
  people: { name: string; role: 'assignee' | 'member' | 'project lead' }[];
}

export interface ChainRowDto {
  key: string;
  summary: string;
  depth: number;
  path: string[];
  severity: SeverityName;
  team?: string;
  blockerKey: string;
  blockerEta?: string;
  projectedVia?: string;
  missingEtaKey?: string;
}

export type TeamDataSource = 'Teamwork Graph' | 'Jira fallback';

export interface PanelData {
  issueKey: string;
  summary: string;
  blockedBy: RiskRow[];
  blocking: RiskRow[];
  chain: ChainRowDto[];
  affectedTeams: string[];
  sameTeamBlocking: number;
  teamSource: TeamDataSource;
  /** Whose permissions the data was read with. `app` means the user's own access could not be used. */
  viewAs: 'user' | 'app';
  /** True when the issue is not in a watched project: shown live, not stored. */
  unwatched: boolean;
  truncated: boolean;
  explanation: string;
}

export interface DashboardFilters {
  team?: string;
  project?: string;
  severity?: SeverityName;
  release?: string;
  sort?: 'severity' | 'date';
  descending?: boolean;
  page?: number;
}

export interface DashboardRow {
  blockerKey: string;
  blockerSummary: string;
  dependentKey: string;
  dependentSummary: string;
  blockerUrl?: string;
  dependentUrl?: string;
  blockerTeam: string;
  dependentTeam: string;
  severity: SeverityName;
  blockerEta?: string;
  dependentEta?: string;
  release?: string;
  slip?: SlipInfo;
  projectedVia?: string;
  stale: boolean;
  accepted: boolean;
}

export interface TeamMatrixCell {
  blocking: string;
  blocked: string;
  count: number;
  worst: SeverityName;
}

export interface DashboardData {
  counters: {
    critical: number;
    high: number;
    watch: number;
    noEta: number;
    stale: number;
    slippedThisWeek: number;
    truncated: boolean;
  };
  rows: DashboardRow[];
  total: number;
  page: number;
  pageSize: number;
  matrix: TeamMatrixCell[];
  timeline: { day: string; count: number; atRisk: number }[];
  options: { teams: string[]; projects: string[]; releases: string[] };
  /** Setup hints for the "Getting started" card. */
  setup: { watchedProjects: number; hasData: boolean };
  /** True when more than the cap of edges exist and the table shows the worst ones. */
  capped: boolean;
}

export interface SettingsData {
  settings: {
    projects: string[];
    linkTypes: { name: string; blockerSide: 'outward' | 'inward' }[];
    watchMarginDays: number;
    staleDays: number;
    alertSeverities: ('critical' | 'high' | 'watch')[];
    cooldownMinutes: number;
    projectTeamLabels: Record<string, string>;
  };
  status: {
    twg: 'connected' | 'empty-or-no-scope' | 'no-user-context' | 'error' | 'unknown';
    teamData: TeamDataSource;
    watchedEdges: number;
  };
  availableLinkTypes: string[];
}

export type SaveResult =
  { ok: true; settings: SettingsData['settings'] } | { ok: false; errors: Record<string, string> };

export interface ActionResult {
  ok: boolean;
  message: string;
}

/** What the settings page shows in its Demo tab. */
export interface DemoStatusData {
  /** `none` until the demo was loaded at least once. */
  status: 'none' | 'loading' | 'ready' | 'failed' | 'resetting';
  progress?: string;
  error?: string;
  /** Where SLIPPLAT-1 sits now (S1 planned, S3, S4). */
  step?: 'S1' | 'S3' | 'S4';
  /** The step the next "Simulate slip" click goes to, if any. */
  nextStep?: 'S1' | 'S3' | 'S4';
  projects: string[];
}
