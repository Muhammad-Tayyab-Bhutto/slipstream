export type StatusCategory = 'new' | 'indeterminate' | 'done';
export type EtaSource = 'dueDate' | 'sprint' | 'fixVersion' | 'epic' | 'unknown';
/**
 * Risk level of an edge. `no-eta` is not a risk level: it means the blocker's date is unknown,
 * so nothing can be compared. It ranks above `none` and below `watch`, is shown as a grey
 * "No ETA" badge, has its own counter and never alerts.
 */
export type Severity = 'none' | 'no-eta' | 'watch' | 'high' | 'critical';

export interface SprintFacts {
  id: number;
  state: 'future' | 'active' | 'closed';
  /** `YYYY-MM-DD` or an ISO datetime; the calendar date as written is used. */
  endDate?: string;
}

export interface VersionFacts {
  id: string;
  name: string;
  releaseDate?: string;
}

export interface IssueFacts {
  id: string;
  key: string;
  project: string;
  statusCategory: StatusCategory;
  dueDate?: string;
  sprints: SprintFacts[];
  fixVersions: VersionFacts[];
  /** Parent epic (one level is supplied by the caller; the resolver follows it at most twice). */
  parent?: IssueFacts;
  /** ISO datetime of the last update. */
  updatedAt: string;
}

export interface Eta {
  date?: string;
  source: EtaSource;
  /** Key of the epic that supplied the date, when source is `epic`. */
  fromKey?: string;
}

/** A dependency: `blockerId` blocks `dependentId`. */
export interface Edge {
  blockerId: string;
  dependentId: string;
}

export interface Config {
  /** Margin (days) below which a still-safe dependency is flagged `watch`. Default 3. */
  watchMarginDays: number;
  /** Days without updates after which an unresolved blocker is stale. Default 10. */
  staleDays: number;
}

export const DEFAULT_CONFIG: Config = { watchMarginDays: 3, staleDays: 10 };

/** A Jira issue link type that counts as a dependency. */
export interface LinkTypeConfig {
  /** Jira issue link type name, for example "Blocks". */
  name: string;
  /**
   * Which side of the link is the blocker. Jira stores a link as "source <outward text> destination".
   * For "Blocks" (outward "blocks"), the source blocks the destination, so the outward side is the blocker.
   */
  blockerSide: 'outward' | 'inward';
}

export interface TeamRef {
  id?: string;
  name: string;
}

/** What the engine remembers about an issue between events. */
export interface Snapshot {
  issueId: string;
  key: string;
  eta?: string;
  etaSource: EtaSource;
  statusCategory: StatusCategory;
  dueDate?: string;
  sprintIds: number[];
  versionIds: string[];
}

export type SlipKind = 'later' | 'punt' | 'regress';
export type SlipField = 'status' | 'sprint' | 'fixVersions' | 'dueDate';

export interface SlipEvent {
  issueId: string;
  key: string;
  kind: SlipKind;
  fromEta?: string;
  toEta?: string;
  fields: SlipField[];
}
