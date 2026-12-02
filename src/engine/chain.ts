import { compareDates } from './dates';
import { evaluateEdge } from './graph';
import type { Graph } from './graph';
import { compareSeverity, isAtRisk } from './severity';
import type { SeverityReason } from './severity';
import { isCrossTeam, teamLabel } from './team';
import type { Config, IssueFacts, Severity, TeamRef } from './types';

export interface ChainNode {
  issueId: string;
  key: string;
  project: string;
  /** 1 for direct dependents of the root. */
  depth: number;
  /** Issue keys from the root to this node. */
  path: string[];
  /** The issue that blocks this node on the path that produced this entry. */
  blockerKey: string;
  severity: Severity;
  reason: SeverityReason;
  marginDays?: number;
  blockerProjectedEta?: string;
  /** Set when the blocker's projected ETA comes from an upstream issue, e.g. "via SLIPPLAT-1". */
  blockerProjectedVia?: string;
  /** For `no-eta`: the issue that has no ETA and should be fixed. */
  missingEtaKey?: string;
  team?: TeamRef;
  crossTeam: boolean;
}

export interface ChainResult {
  rootId: string;
  rootKey?: string;
  nodes: ChainNode[];
  /** Nodes at risk (watch, high, critical). `no-eta` nodes are listed in `noEta`, not here. */
  affected: ChainNode[];
  /** Nodes whose risk cannot be assessed because an upstream ETA is missing. */
  noEta: ChainNode[];
  /** Distinct team labels of affected nodes, sorted. */
  affectedTeams: string[];
  cycleDetected: boolean;
  /** True when the expansion limit cut the walk short. */
  truncated: boolean;
}

export interface ChainOptions {
  maxDepth?: number;
  maxExpansions?: number;
  teamOf?: (facts: IssueFacts) => TeamRef | undefined;
}

function better(a: ChainNode, b: ChainNode): boolean {
  const bySeverity = compareSeverity(a.severity, b.severity);
  if (bySeverity !== 0) return bySeverity > 0;
  if (a.blockerProjectedEta && b.blockerProjectedEta) {
    const byEta = compareDates(a.blockerProjectedEta, b.blockerProjectedEta);
    if (byEta !== 0) return byEta > 0;
  }
  return a.depth < b.depth;
}

/**
 * Walk blocker -> dependent edges from `rootId`, breadth first, to `maxDepth` (default 3).
 * A node reachable by several paths keeps its most severe entry. Paths that return to an
 * issue already on the path are cut and flagged as `cycleDetected`. Done issues are not expanded.
 */
export function walkImpactChain(
  g: Graph,
  rootId: string,
  config: Config,
  options: ChainOptions = {},
): ChainResult {
  const maxDepth = options.maxDepth ?? 3;
  const maxExpansions = options.maxExpansions ?? 500;
  const teamOf = options.teamOf ?? (() => undefined);
  const root = g.facts.get(rootId);
  const result: ChainResult = {
    rootId,
    rootKey: root?.key,
    nodes: [],
    affected: [],
    noEta: [],
    affectedTeams: [],
    cycleDetected: false,
    truncated: false,
  };
  if (!root) return result;

  const best = new Map<string, ChainNode>();
  let queue: { id: string; path: string[]; pathKeys: string[] }[] = [
    { id: rootId, path: [rootId], pathKeys: [root.key] },
  ];
  let expansions = 0;

  for (let depth = 1; depth <= maxDepth && queue.length > 0; depth++) {
    const nextQueue: typeof queue = [];
    for (const current of queue) {
      const blocker = g.facts.get(current.id);
      if (!blocker) continue;
      for (const dependentId of g.dependentsOf.get(current.id) ?? []) {
        if (current.path.includes(dependentId)) {
          result.cycleDetected = true;
          continue;
        }
        const dependent = g.facts.get(dependentId);
        if (!dependent) continue;
        if (++expansions > maxExpansions) {
          result.truncated = true;
          break;
        }

        const edge = evaluateEdge(g, { blockerId: current.id, dependentId }, config);
        const blockerTeam = teamOf(blocker);
        const dependentTeam = teamOf(dependent);
        const node: ChainNode = {
          issueId: dependentId,
          key: dependent.key,
          project: dependent.project,
          depth,
          path: [...current.pathKeys, dependent.key],
          blockerKey: blocker.key,
          severity: edge.severity,
          reason: edge.reason,
          marginDays: edge.marginDays,
          blockerProjectedEta: edge.blockerProjectedEta,
          blockerProjectedVia: edge.blockerProjectedVia,
          missingEtaKey: edge.missingEtaKey,
          team: dependentTeam,
          crossTeam: isCrossTeam(
            { team: blockerTeam, project: blocker.project },
            { team: dependentTeam, project: dependent.project },
          ),
        };
        const existing = best.get(dependentId);
        if (!existing || better(node, existing)) best.set(dependentId, node);

        if (dependent.statusCategory !== 'done') {
          nextQueue.push({
            id: dependentId,
            path: [...current.path, dependentId],
            pathKeys: node.path,
          });
        }
      }
      if (result.truncated) break;
    }
    queue = nextQueue;
    if (result.truncated) break;
  }

  result.nodes = [...best.values()].sort(
    (a, b) =>
      a.depth - b.depth || compareSeverity(b.severity, a.severity) || a.key.localeCompare(b.key),
  );
  result.affected = result.nodes.filter((n) => isAtRisk(n.severity));
  result.noEta = result.nodes.filter((n) => n.severity === 'no-eta');
  const labels = new Set(result.affected.map((n) => teamLabel(n.team, { project: n.project })));
  result.affectedTeams = [...labels].sort();
  return result;
}
