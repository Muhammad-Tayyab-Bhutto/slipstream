import { isAtRisk, severityRank } from '../engine';
import type { Severity } from '../engine';
import type { EdgeRecord } from './records';
import { compact } from './records';
import { ENTITY } from './schema';
import { batchDeleteAll, batchGetAll, batchSetAll, queryAll } from './ports';
import type { Paged, StoragePort } from './ports';

export const edgeKey = (blockerId: string, dependentId: string): string =>
  `${blockerId}:${dependentId}`;

/** An accepted risk stays accepted only while the blocker ETA still equals the accepted one. */
export function isAccepted(edge: Pick<EdgeRecord, 'acceptedEta' | 'blockerEta'>): boolean {
  return edge.acceptedEta !== undefined && edge.acceptedEta === edge.blockerEta;
}

/** Carry the acceptance over to a re-evaluated edge unless the blocker ETA changed. */
export function mergeEdge(existing: EdgeRecord | undefined, next: EdgeRecord): EdgeRecord {
  const keepAccepted =
    existing?.acceptedEta !== undefined && existing.acceptedEta === next.blockerEta;
  return compact({
    ...next,
    severityRank: severityRank(next.severity),
    acceptedEta: keepAccepted ? existing?.acceptedEta : undefined,
    lastSlipAt: next.lastSlipAt ?? existing?.lastSlipAt,
    lastSlipFrom: next.lastSlipAt
      ? next.lastSlipFrom
      : (next.lastSlipFrom ?? existing?.lastSlipFrom),
    lastSlipTo: next.lastSlipAt ? next.lastSlipTo : (next.lastSlipTo ?? existing?.lastSlipTo),
  });
}

export interface SeverityCounts {
  critical: number;
  high: number;
  watch: number;
  noEta: number;
  /** True if a cap stopped counting early, so numbers may be low. */
  truncated: boolean;
}

export interface AtRiskQuery {
  /** Dashboard default: cross-team edges only. */
  crossTeam?: boolean;
  /** Lowest rank to include. Default: watch. Use 1 to include no-eta. */
  minRank?: number;
  sort?: 'ASC' | 'DESC';
  limit?: number;
  cursor?: string;
}

const REF = (blockerId: string, dependentId: string) => ({
  key: edgeKey(blockerId, dependentId),
  entity: ENTITY.edge,
});

export class EdgeRepo {
  constructor(private readonly port: StoragePort) {}

  get(blockerId: string, dependentId: string): Promise<EdgeRecord | undefined> {
    return this.port.get<EdgeRecord>(REF(blockerId, dependentId));
  }

  /** Insert or update, keeping a still-valid accepted risk. */
  async upsert(edge: EdgeRecord): Promise<void> {
    const existing = await this.get(edge.blockerId, edge.dependentId);
    await this.port.set(REF(edge.blockerId, edge.dependentId), mergeEdge(existing, edge));
  }

  /** Batched upsert. Returns the keys that failed to write. */
  async upsertMany(edges: EdgeRecord[]): Promise<string[]> {
    if (edges.length === 0) return [];
    const refs = edges.map((e) => REF(e.blockerId, e.dependentId));
    const existing = await batchGetAll<EdgeRecord>(this.port, refs);
    const items = edges.map((e) => ({
      ref: REF(e.blockerId, e.dependentId),
      value: mergeEdge(existing.get(edgeKey(e.blockerId, e.dependentId)), e),
    }));
    return (await batchSetAll(this.port, items)).failed.map((f) => f.ref.key);
  }

  /** Existing records for the given edges (batched). Missing edges are absent from the map. */
  getMany(pairs: { blockerId: string; dependentId: string }[]): Promise<Map<string, EdgeRecord>> {
    return batchGetAll<EdgeRecord>(
      this.port,
      pairs.map((p) => REF(p.blockerId, p.dependentId)),
    );
  }

  listByBlocker(blockerId: string, cap = 500): Promise<Paged<EdgeRecord>> {
    return queryAll<EdgeRecord>(
      this.port,
      { entity: ENTITY.edge, index: 'by-blocker', range: { op: 'eq', value: blockerId } },
      cap,
    );
  }

  listByDependent(dependentId: string, cap = 500): Promise<Paged<EdgeRecord>> {
    return queryAll<EdgeRecord>(
      this.port,
      { entity: ENTITY.edge, index: 'by-dependent', range: { op: 'eq', value: dependentId } },
      cap,
    );
  }

  /** At-risk edges, worst first by default, one page at a time. */
  async queryAtRisk(q: AtRiskQuery = {}) {
    return this.port.query<EdgeRecord>({
      entity: ENTITY.edge,
      index: 'by-severity',
      partition: [q.crossTeam ?? true],
      range: { op: 'gte', value: q.minRank ?? severityRank('watch') },
      sort: q.sort ?? 'DESC',
      limit: q.limit ?? 25,
      cursor: q.cursor,
    });
  }

  /** Cross-team edges at or above `minRank`, worst first, read in pages up to `cap` rows. */
  worstFirst(minRank: number, cap = 500): Promise<Paged<EdgeRecord>> {
    return queryAll<EdgeRecord>(
      this.port,
      {
        entity: ENTITY.edge,
        index: 'by-severity',
        partition: [true],
        range: { op: 'gte', value: minRank },
        sort: 'DESC',
      },
      cap,
    );
  }

  /** Edges where `project` is the blocker's or the dependent's project, worst first. */
  queryByProject(
    project: string,
    role: 'blocker' | 'dependent',
    q: Omit<AtRiskQuery, 'crossTeam'> = {},
  ) {
    return this.port.query<EdgeRecord>({
      entity: ENTITY.edge,
      index: role === 'blocker' ? 'by-project' : 'by-dependent-project',
      partition: [project],
      range: { op: 'gte', value: q.minRank ?? severityRank('watch') },
      sort: q.sort ?? 'DESC',
      limit: q.limit ?? 25,
      cursor: q.cursor,
    });
  }

  /** Edges whose blocker has gone quiet for the configured number of days, worst first. */
  queryStale(q: { limit?: number; cursor?: string } = {}) {
    return this.port.query<EdgeRecord>({
      entity: ENTITY.edge,
      index: 'by-stale',
      partition: [true],
      sort: 'DESC',
      limit: q.limit ?? 25,
      cursor: q.cursor,
    });
  }

  async countStale(cap = 2000): Promise<{ count: number; truncated: boolean }> {
    const page = await queryAll<EdgeRecord>(
      this.port,
      { entity: ENTITY.edge, index: 'by-stale', partition: [true] },
      cap,
    );
    return { count: page.items.length, truncated: page.truncated };
  }

  /** Counters for the dashboard. `no-eta` is counted on its own and never added to `watch`. */
  async countBySeverity(crossTeam = true, capPerSeverity = 2000): Promise<SeverityCounts> {
    const counts: SeverityCounts = { critical: 0, high: 0, watch: 0, noEta: 0, truncated: false };
    const ranks: [Severity, 'critical' | 'high' | 'watch' | 'noEta'][] = [
      ['critical', 'critical'],
      ['high', 'high'],
      ['watch', 'watch'],
      ['no-eta', 'noEta'],
    ];
    for (const [severity, field] of ranks) {
      const page = await queryAll<EdgeRecord>(
        this.port,
        {
          entity: ENTITY.edge,
          index: 'by-severity',
          partition: [crossTeam],
          range: { op: 'eq', value: severityRank(severity) },
        },
        capPerSeverity,
      );
      counts[field] = page.items.length;
      counts.truncated ||= page.truncated;
    }
    return counts;
  }

  /** Remove every edge touching an issue (deleted issue, removed link). Returns how many were removed. */
  async deleteForIssue(issueId: string): Promise<number> {
    const [asBlocker, asDependent] = await Promise.all([
      this.listByBlocker(issueId),
      this.listByDependent(issueId),
    ]);
    const refs = new Map<string, { key: string; entity: string }>();
    for (const row of [...asBlocker.items, ...asDependent.items])
      refs.set(row.key, { key: row.key, entity: ENTITY.edge });
    await batchDeleteAll(this.port, [...refs.values()]);
    return refs.size;
  }

  async delete(blockerId: string, dependentId: string): Promise<void> {
    await this.port.delete(REF(blockerId, dependentId));
  }

  /** Mark the edge's current blocker ETA as an accepted risk. False if the edge or its ETA is missing. */
  async acceptRisk(blockerId: string, dependentId: string): Promise<boolean> {
    const edge = await this.get(blockerId, dependentId);
    if (!edge || !edge.blockerEta || !isAtRisk(edge.severity)) return false;
    await this.port.set(REF(blockerId, dependentId), { ...edge, acceptedEta: edge.blockerEta });
    return true;
  }

  /** Demo rewind: forget the recorded slip on every edge of a blocker. Returns how many edges changed. */
  async clearSlip(blockerId: string): Promise<number> {
    const page = await this.listByBlocker(blockerId);
    let changed = 0;
    for (const { value } of page.items) {
      if (value.lastSlipAt === undefined && value.lastSlipFrom === undefined) continue;
      const { lastSlipAt: _a, lastSlipFrom: _f, lastSlipTo: _t, ...rest } = value;
      void _a;
      void _f;
      void _t;
      await this.port.set(REF(value.blockerId, value.dependentId), rest);
      changed++;
    }
    return changed;
  }
  async clearAccepted(blockerId: string, dependentId: string): Promise<void> {
    const edge = await this.get(blockerId, dependentId);
    if (!edge || edge.acceptedEta === undefined) return;
    const { acceptedEta: _removed, ...rest } = edge;
    void _removed;
    await this.port.set(REF(blockerId, dependentId), rest);
  }
}
