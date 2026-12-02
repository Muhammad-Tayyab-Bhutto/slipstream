import { compareDates } from './dates';
import { resolveEta, resolveReleaseDate } from './eta';
import { evaluateEdgeInput } from './severity';
import type { EdgeEvaluation } from './severity';
import type { Config, Edge, Eta, IssueFacts } from './types';

/** How many blocker hops upstream a projected ETA looks through. */
export const MAX_UPSTREAM_HOPS = 3;

export interface Graph {
  facts: Map<string, IssueFacts>;
  etas: Map<string, Eta>;
  blockersOf: Map<string, string[]>;
  dependentsOf: Map<string, string[]>;
}

/** Builds lookup maps. Duplicate edges and self-links are ignored. */
export function buildGraph(edges: Edge[], issues: IssueFacts[]): Graph {
  const facts = new Map(issues.map((i) => [i.id, i] as const));
  const etas = new Map(issues.map((i) => [i.id, resolveEta(i)] as const));
  const blockersOf = new Map<string, string[]>();
  const dependentsOf = new Map<string, string[]>();
  const seen = new Set<string>();
  const push = (m: Map<string, string[]>, k: string, v: string) => {
    const list = m.get(k);
    if (list) list.push(v);
    else m.set(k, [v]);
  };
  for (const e of edges) {
    if (e.blockerId === e.dependentId) continue;
    const k = `${e.blockerId}>${e.dependentId}`;
    if (seen.has(k)) continue;
    seen.add(k);
    push(dependentsOf, e.blockerId, e.dependentId);
    push(blockersOf, e.dependentId, e.blockerId);
  }
  return { facts, etas, blockersOf, dependentsOf };
}

export interface Projection {
  /** Projected finish date, undefined when unknown (own or upstream). */
  eta?: string;
  /** Issue whose own ETA determines the projection. Equals the issue itself when its own ETA wins. */
  originId: string;
  /** True when an unresolved upstream blocker has no ETA, so the date cannot be trusted. */
  uncertain: boolean;
}

/**
 * Projected ETA = max(own ETA, projected ETA of each open upstream blocker).
 * An unresolved upstream blocker with no ETA makes the result unknown.
 * Resolved blockers are ignored. Cycles are cut by `path`. Depth is limited to MAX_UPSTREAM_HOPS.
 */
export function projectEta(
  g: Graph,
  id: string,
  hops: number = MAX_UPSTREAM_HOPS,
  path: ReadonlySet<string> = new Set(),
): Projection {
  let result: Projection = { eta: g.etas.get(id)?.date, originId: id, uncertain: false };
  if (hops <= 0) return result;

  const nextPath = new Set(path).add(id);
  for (const blockerId of g.blockersOf.get(id) ?? []) {
    if (nextPath.has(blockerId)) continue;
    const blocker = g.facts.get(blockerId);
    if (!blocker || blocker.statusCategory === 'done') continue;

    const up = projectEta(g, blockerId, hops - 1, nextPath);
    if (up.eta === undefined) {
      return { eta: undefined, originId: up.originId, uncertain: true };
    }
    if (result.eta === undefined || compareDates(up.eta, result.eta) > 0) {
      result = { eta: up.eta, originId: up.originId, uncertain: false };
    }
  }
  return result;
}

export interface EdgeResult extends EdgeEvaluation {
  blockerId: string;
  dependentId: string;
  /** Projected ETA of the blocker used for the evaluation. */
  blockerProjectedEta?: string;
  /** Key of the upstream issue that sets the blocker's projected ETA. Absent when the blocker's own ETA is used. */
  blockerProjectedVia?: string;
  /**
   * For `no-eta`: key of the issue that has no ETA. This is the dependent when only the dependent
   * lacks a date, otherwise the blocker or the upstream blocker that makes the projection unknown.
   */
  missingEtaKey?: string;
}

/** Evaluate one edge using the blocker's projected ETA. Never throws. */
export function evaluateEdge(g: Graph, edge: Edge, config: Config): EdgeResult {
  const blocker = g.facts.get(edge.blockerId);
  const dependent = g.facts.get(edge.dependentId);
  const base = { blockerId: edge.blockerId, dependentId: edge.dependentId };
  if (!blocker || !dependent) return { ...base, severity: 'none', reason: 'missing-data' };

  const projection = projectEta(g, edge.blockerId);
  const evaluation = evaluateEdgeInput(
    {
      blockerDone: blocker.statusCategory === 'done',
      blockerEta: projection.eta,
      dependentDone: dependent.statusCategory === 'done',
      dependentEta: g.etas.get(dependent.id)?.date,
      dependentRelease: resolveReleaseDate(dependent),
    },
    config,
  );
  const via =
    projection.originId !== edge.blockerId ? g.facts.get(projection.originId)?.key : undefined;
  const missing =
    evaluation.severity !== 'no-eta'
      ? undefined
      : evaluation.missing === 'dependent'
        ? dependent.key
        : g.facts.get(projection.originId)?.key;
  return {
    ...base,
    ...evaluation,
    blockerProjectedEta: projection.eta,
    ...(via ? { blockerProjectedVia: via } : {}),
    ...(missing ? { missingEtaKey: missing } : {}),
  };
}

/** Evaluate every distinct edge in the graph. */
export function evaluateAll(g: Graph, config: Config): EdgeResult[] {
  const out: EdgeResult[] = [];
  for (const [blockerId, dependents] of g.dependentsOf) {
    for (const dependentId of dependents) {
      out.push(evaluateEdge(g, { blockerId, dependentId }, config));
    }
  }
  return out;
}
