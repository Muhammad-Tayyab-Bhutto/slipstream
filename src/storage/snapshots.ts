import type { Snapshot } from '../engine';
import { compact, toEpochSeconds } from './records';
import type { SnapshotRecord, TeamSource } from './records';
import { ENTITY } from './schema';
import { batchDeleteAll, queryAll } from './ports';
import type { Paged, StoragePort } from './ports';

const REF = (issueId: string) => ({ key: issueId, entity: ENTITY.snapshot });

/** Convert the engine snapshot plus context into a stored record. */
export function toRecord(
  snapshot: Snapshot,
  context: {
    project: string;
    issueUpdatedAt: string;
    nowMs: number;
    team?: { id?: string; name: string; source: TeamSource };
  },
): SnapshotRecord {
  return compact({
    issueKey: snapshot.key,
    project: context.project,
    eta: snapshot.eta,
    etaSource: snapshot.etaSource,
    statusCategory: snapshot.statusCategory,
    dueDate: snapshot.dueDate,
    sprintIds: snapshot.sprintIds,
    versionIds: snapshot.versionIds,
    teamId: context.team?.id,
    teamName: context.team?.name,
    teamSource: context.team?.source,
    issueUpdatedAt: context.issueUpdatedAt,
    checkedAt: toEpochSeconds(context.nowMs),
  });
}

export function toEngineSnapshot(issueId: string, rec: SnapshotRecord): Snapshot {
  return {
    issueId,
    key: rec.issueKey,
    eta: rec.eta,
    etaSource: rec.etaSource,
    statusCategory: rec.statusCategory,
    dueDate: rec.dueDate,
    sprintIds: rec.sprintIds,
    versionIds: rec.versionIds,
  };
}

export class SnapshotRepo {
  constructor(private readonly port: StoragePort) {}

  get(issueId: string): Promise<SnapshotRecord | undefined> {
    return this.port.get<SnapshotRecord>(REF(issueId));
  }

  async put(issueId: string, record: SnapshotRecord): Promise<void> {
    await this.port.set(REF(issueId), record);
  }

  /** One page of snapshots for a project, for batched recomputes. */
  listByProject(project: string, limit = 50, cursor?: string) {
    return this.port.query<SnapshotRecord>({
      entity: ENTITY.snapshot,
      index: 'by-project',
      partition: [project],
      limit,
      cursor,
    });
  }

  allForProject(project: string, cap = 2000): Promise<Paged<SnapshotRecord>> {
    return queryAll<SnapshotRecord>(
      this.port,
      { entity: ENTITY.snapshot, index: 'by-project', partition: [project] },
      cap,
    );
  }

  async delete(issueId: string): Promise<void> {
    await this.port.delete(REF(issueId));
  }

  async deleteMany(issueIds: string[]): Promise<void> {
    await batchDeleteAll(this.port, issueIds.map(REF));
  }
}
