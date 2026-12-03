import type { EtaSource, Severity, SlipField, SlipKind, StatusCategory } from '../engine';

export type TeamSource = 'twg' | 'jira-field' | 'project';

export interface EdgeRecord {
  blockerId: string;
  dependentId: string;
  blockerKey: string;
  dependentKey: string;
  blockerProject: string;
  dependentProject: string;
  blockerTeam?: string;
  dependentTeam?: string;
  teamSource?: TeamSource;
  severity: Severity;
  severityRank: number;
  /** Projected blocker ETA used for the evaluation. */
  blockerEta?: string;
  dependentEta?: string;
  release?: string;
  /** The app user cannot see one side of the link. */
  restricted: boolean;
  crossTeam: boolean;
  /** Blocker ETA that was accepted as a risk. Alerts stay off while the ETA equals it. */
  acceptedEta?: string;
  /** Blocker ETA before and after the latest slip, for "slipped from X to Y". */
  lastSlipFrom?: string;
  lastSlipTo?: string;
  /** The blocker is unresolved and has not been updated for `staleDays` days. */
  stale?: boolean;
  /** Jira link type name that produced this edge. */
  linkType?: string;
  /** Epoch seconds. */
  lastSlipAt?: number;
  /** Epoch seconds. */
  evaluatedAt: number;
  projectedVia?: string;
  missingEtaKey?: string;
  reason?: string;
}

export interface SnapshotRecord {
  issueKey: string;
  project: string;
  eta?: string;
  etaSource: EtaSource;
  statusCategory: StatusCategory;
  dueDate?: string;
  sprintIds: number[];
  versionIds: string[];
  teamId?: string;
  teamName?: string;
  teamSource?: TeamSource;
  /** `updated` timestamp of the Jira issue (ISO), used for stale detection. */
  issueUpdatedAt: string;
  /** Epoch seconds. */
  checkedAt: number;
}

export interface SlipRecord {
  issueId: string;
  issueKey: string;
  kind: SlipKind;
  fields: SlipField[];
  fromEta?: string;
  toEta?: string;
  maxSeverity: Severity;
  severityRank: number;
  affectedCount: number;
  /** Epoch seconds. */
  at: number;
  bucket: string;
}

export type AlertOutcome =
  | 'queued'
  | 'pending'
  | 'sent'
  | 'failed'
  | 'suppressed:severity'
  | 'suppressed:accepted'
  | 'suppressed:cooldown'
  | 'resolved';

export interface AlertRecord {
  dependentId: string;
  dependentKey: string;
  blockerId: string;
  blockerKey: string;
  severity: Severity;
  severityRank: number;
  outcome: AlertOutcome;
  reason?: string;
  commentId?: string;
  /** Epoch seconds when the row was first created. Forge integers are 32-bit, so never use ms here. */
  at: number;
  updatedAt: number;
  sentAt?: number;
  attempts: number;
  /** One line shown in "Also changed since last alert". */
  summary?: string;
  included: boolean;
  bucket: string;
  /** Outbox payload: what the comment needs once it is posted (possibly after retries). */
  blockerEta?: string;
  dependentEta?: string;
  /** Blocker ETA before this change. */
  fromEta?: string;
  prevSeverity?: Severity;
  change?: 'new' | 'severity' | 'eta';
  release?: string;
  projectedVia?: string;
  /** Epoch seconds before which a queued row is not retried. */
  nextAttemptAt?: number;
}

/** Remove undefined values; Forge entities reject null and need absent optional attributes omitted. */
export function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

/** Forge custom entity integers are 32-bit signed. Store timestamps as epoch seconds. */
export const toEpochSeconds = (ms: number): number => Math.floor(ms / 1000);
