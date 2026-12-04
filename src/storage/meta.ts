import type { StoragePort } from './ports';

/** Typed access to one family of plain key-value entries. No expiry: see ExpiringFamily. */
export class KvFamily<T> {
  constructor(
    private readonly port: StoragePort,
    private readonly prefix: string,
  ) {}
  private ref(id: string) {
    return { key: `${this.prefix}${id}` };
  }
  get(id = ''): Promise<T | undefined> {
    return this.port.get<T>(this.ref(id));
  }
  async set(id: string, value: T): Promise<void> {
    await this.port.set(this.ref(id), value);
  }
  async delete(id = ''): Promise<void> {
    await this.port.delete(this.ref(id));
  }
}

interface Envelope<T> {
  v: T;
  /** Epoch ms after which the value must be ignored. */
  exp: number;
  /** Writer identity, used by locks. */
  nonce?: string;
}

/**
 * Entries that expire. Verified on a live site: Forge TTL is lazy (a 5 second TTL was still
 * readable 17 seconds later), so TTL is cleanup only. Expiry is stored in the value and checked
 * on every read; an expired entry counts as absent. The native TTL is set to twice the lifetime
 * (at least a minute) purely so abandoned rows disappear eventually.
 */
export class ExpiringFamily<T> {
  constructor(
    private readonly port: StoragePort,
    private readonly prefix: string,
    private readonly ttlMs: number,
  ) {}
  private ref(id: string) {
    return { key: `${this.prefix}${id}` };
  }
  private cleanupSeconds(ttlMs: number): number {
    return Math.max(60, Math.ceil((ttlMs * 2) / 1000));
  }

  async get(id: string, nowMs: number): Promise<T | undefined> {
    const env = await this.port.get<Envelope<T>>(this.ref(id));
    return env && env.exp > nowMs ? env.v : undefined;
  }

  async set(id: string, value: T, nowMs: number, ttlMs: number = this.ttlMs): Promise<void> {
    const env: Envelope<T> = { v: value, exp: nowMs + ttlMs };
    await this.port.set(this.ref(id), env, { ttlSeconds: this.cleanupSeconds(ttlMs) });
  }

  async delete(id: string): Promise<void> {
    await this.port.delete(this.ref(id));
  }

  /**
   * Take the entry if it is absent or expired. Returns the nonce that identifies this holder, or
   * undefined if someone else holds a live entry. Uses create-if-absent first; if the key exists
   * but is expired it overwrites and reads back to confirm it won the race.
   */
  async acquire(
    id: string,
    value: T,
    nowMs: number,
    nonce: string,
    ttlMs: number = this.ttlMs,
  ): Promise<boolean> {
    const env: Envelope<T> = { v: value, exp: nowMs + ttlMs, nonce };
    const options = { ttlSeconds: this.cleanupSeconds(ttlMs) };
    if (await this.port.set(this.ref(id), env, { ...options, ifAbsent: true })) return true;
    const existing = await this.port.get<Envelope<T>>(this.ref(id));
    if (existing && existing.exp > nowMs) return false;
    await this.port.set(this.ref(id), env, options);
    const confirmed = await this.port.get<Envelope<T>>(this.ref(id));
    return confirmed?.nonce === nonce;
  }

  /** Delete only if still held by `nonce`. */
  async release(id: string, nonce: string): Promise<void> {
    const existing = await this.port.get<Envelope<T>>(this.ref(id));
    if (existing?.nonce === nonce) await this.port.delete(this.ref(id));
  }
}

export interface CachedTeam {
  id?: string;
  name: string;
  members?: string[];
  fetchedAt: number;
}

export interface TwgStatus {
  state: 'connected' | 'empty-or-no-scope' | 'no-user-context' | 'error' | 'unknown';
  checkedAt: number;
}

export interface FieldIds {
  sprintFieldId?: string;
  teamFieldId?: string;
  /** Site time zone from serverInfo, used to turn sprint instants into calendar dates. */
  timeZone?: string;
  /** Epoch ms of the last discovery, so a missing field is looked for again after a day. */
  checkedAt?: number;
  /** Site base URL from serverInfo, for links in comments. */
  baseUrl?: string;
}

export interface DailyCursor {
  /** Opaque cursor into the batch walk. */
  cursor?: string;
  startedAt: number;
  processed: number;
}

export type DemoPhase =
  | 'preflight'
  | 'projects'
  | 'sprints'
  | 'issues'
  | 'placement'
  | 'epics'
  | 'links'
  | 'settings'
  | 'analysis'
  | 'done';

/** Progress and bookkeeping of the demo data. Everything the demo created is recorded here, so reset touches nothing else. */
export interface DemoState {
  status: 'loading' | 'ready' | 'failed' | 'resetting';
  phase: DemoPhase;
  /** One line for the progress display. */
  progress: string;
  error?: string;
  /** Load day, `YYYY-MM-DD`. All demo dates are offsets from it. */
  day0: string;
  loadedAt: number;
  leadAccountId?: string;
  /** Project key to id. */
  projects: Record<string, string>;
  boards: Record<string, number>;
  /** Project key to sprint ids, sprint 1 first. */
  sprints: Record<string, number[]>;
  versions: Record<string, string>;
  /** Issue key to id (stories and epics). */
  issues: Record<string, string>;
  /** Links already created, as `blocker>dependent`. */
  links: string[];
  /** Where the slip target sits: S1 (planned), S3, or S4. */
  slipStep: 'S1' | 'S3' | 'S4';
}

const HOUR = 3_600_000;

/** Analysis scheduling markers, locks, markers and caches. Every expiry is explicit (see ExpiringFamily). */
export class MetaRepo {
  readonly teamCache: ExpiringFamily<CachedTeam>;
  readonly userTeamCache: ExpiringFamily<CachedTeam>;
  private readonly scheduled: ExpiringFamily<{ at: number }>;
  private readonly locks: ExpiringFamily<{ at: number }>;
  private readonly reeval: ExpiringFamily<{ firesAtMs: number }>;
  readonly twgStatus: ExpiringFamily<TwgStatus>;
  readonly fieldIds: KvFamily<FieldIds>;
  readonly dailyCursor: ExpiringFamily<DailyCursor>;
  readonly demo: KvFamily<DemoState>;
  readonly ui: KvFamily<{ gettingStartedDismissed?: boolean }>;

  constructor(port: StoragePort) {
    this.teamCache = new ExpiringFamily(port, 'team-cache:', 24 * HOUR);
    this.userTeamCache = new ExpiringFamily(port, 'user-team:', 24 * HOUR);
    this.scheduled = new ExpiringFamily(port, 'scheduled:', 2 * 60_000);
    this.locks = new ExpiringFamily(port, 'lock:', 60_000);
    this.reeval = new ExpiringFamily(port, 'reeval:', 2 * HOUR);
    this.twgStatus = new ExpiringFamily(port, 'twg:status', 30 * 24 * HOUR);
    this.fieldIds = new KvFamily(port, 'fieldIds');
    this.dailyCursor = new ExpiringFamily(port, 'cursor:daily', 6 * HOUR);
    this.demo = new KvFamily(port, 'demo:state');
    this.ui = new KvFamily(port, 'ui:hints');
  }

  /**
   * Coalesce rapid edits: the first event for an issue schedules one delayed analysis and sets this
   * marker; further events inside the window find it and schedule nothing. The analysis reads the
   * latest state when it runs. Returns true when the caller should schedule. The marker expires on
   * its own after two minutes, so a lost queue event cannot block the issue for long.
   */
  scheduleOnce(issueId: string, nowMs: number): Promise<boolean> {
    return this.scheduled.acquire(issueId, { at: nowMs }, nowMs, 'scheduler');
  }
  /** Called by the analysis when it starts, so edits made while it runs schedule a fresh one. */
  clearScheduled(issueId: string): Promise<void> {
    return this.scheduled.delete(issueId);
  }

  /** Best-effort mutual exclusion for an issue. Returns a token to pass to releaseLock, or undefined. */
  async acquireLock(issueId: string, nowMs: number, nonce: string): Promise<boolean> {
    return this.locks.acquire(issueId, { at: nowMs }, nowMs, nonce);
  }
  releaseLock(issueId: string, nonce: string): Promise<void> {
    return this.locks.release(issueId, nonce);
  }

  getReevalMarker(dependentId: string, nowMs: number) {
    return this.reeval.get(dependentId, nowMs);
  }
  setReevalMarker(dependentId: string, firesAtMs: number, nowMs: number) {
    return this.reeval.set(dependentId, { firesAtMs }, nowMs);
  }
  clearReevalMarker(dependentId: string) {
    return this.reeval.delete(dependentId);
  }
}
