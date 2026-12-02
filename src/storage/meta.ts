import type { StoragePort } from './ports';

/** Typed access to one family of plain key-value entries, optionally with a native TTL. */
export class KvFamily<T> {
  constructor(
    private readonly port: StoragePort,
    private readonly prefix: string,
    private readonly ttlSeconds?: number,
  ) {}
  private ref(id: string) {
    return { key: `${this.prefix}${id}` };
  }
  get(id = ''): Promise<T | undefined> {
    return this.port.get<T>(this.ref(id));
  }
  async set(id: string, value: T, ttlSeconds: number | undefined = this.ttlSeconds): Promise<void> {
    await this.port.set(this.ref(id), value, ttlSeconds ? { ttlSeconds } : undefined);
  }
  async delete(id = ''): Promise<void> {
    await this.port.delete(this.ref(id));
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
}

export interface DailyCursor {
  /** Opaque cursor into the batch walk. */
  cursor?: string;
  startedAt: number;
  processed: number;
}

export interface DemoState {
  projectIds: string[];
  projectKeys: string[];
  issueIds: string[];
  sprintIds: number[];
  versionIds: string[];
  loadedAt: number;
  /** 'S1' | 'S3' | 'S4': where the slip target currently sits. */
  slipStep: string;
  status: 'loading' | 'ready' | 'failed';
  progress?: string;
}

/** Debounce token, lock, marker and cache helpers built on KvFamily. */
export class MetaRepo {
  readonly teamCache: KvFamily<CachedTeam>;
  readonly userTeamCache: KvFamily<CachedTeam>;
  private readonly debounce: KvFamily<{ token: string }>;
  private readonly locks: KvFamily<{ at: number }>;
  private readonly reeval: KvFamily<{ firesAtMs: number }>;
  readonly twgStatus: KvFamily<TwgStatus>;
  readonly fieldIds: KvFamily<FieldIds>;
  readonly dailyCursor: KvFamily<DailyCursor>;
  readonly demo: KvFamily<DemoState>;

  constructor(private readonly port: StoragePort) {
    this.teamCache = new KvFamily(port, 'team-cache:', 24 * 3600);
    this.userTeamCache = new KvFamily(port, 'user-team:', 24 * 3600);
    this.debounce = new KvFamily(port, 'debounce:', 600);
    this.locks = new KvFamily(port, 'lock:', 60);
    this.reeval = new KvFamily(port, 'reeval:', 2 * 3600);
    this.twgStatus = new KvFamily(port, 'twg:status', 3600);
    this.fieldIds = new KvFamily(port, 'fieldIds');
    this.dailyCursor = new KvFamily(port, 'cursor:daily', 6 * 3600);
    this.demo = new KvFamily(port, 'demo:state');
  }

  /** Record the latest event token for an issue. Only the consumer holding the newest token proceeds. */
  touchDebounce(issueId: string, token: string): Promise<void> {
    return this.debounce.set(issueId, { token });
  }
  async isLatestDebounce(issueId: string, token: string): Promise<boolean> {
    const current = await this.debounce.get(issueId);
    return current === undefined || current.token === token;
  }

  /** Best-effort mutual exclusion for an issue; expires on its own after 60 s. */
  async acquireLock(issueId: string, nowMs: number): Promise<boolean> {
    return this.port.set(
      { key: `lock:${issueId}` },
      { at: nowMs },
      { ifAbsent: true, ttlSeconds: 60 },
    );
  }
  releaseLock(issueId: string): Promise<void> {
    return this.locks.delete(issueId);
  }

  getReevalMarker(dependentId: string) {
    return this.reeval.get(dependentId);
  }
  setReevalMarker(dependentId: string, firesAtMs: number, ttlSeconds?: number) {
    return this.reeval.set(dependentId, { firesAtMs }, ttlSeconds);
  }
  clearReevalMarker(dependentId: string) {
    return this.reeval.delete(dependentId);
  }
}
