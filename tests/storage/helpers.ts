import { severityRank } from '../../src/engine';
import type { Severity } from '../../src/engine';
import type { EdgeRecord } from '../../src/storage';
import { MemoryStorage } from '../fixtures/memory-storage';

export const T0 = 1_800_000_000_000; // epoch ms

export function clockedStorage(start = T0) {
  let t = start;
  const storage = new MemoryStorage({ now: () => t });
  return {
    storage,
    advance: (ms: number) => {
      t += ms;
    },
    now: () => t,
  };
}

export function edge(
  blockerId: string,
  dependentId: string,
  severity: Severity = 'none',
  extra: Partial<EdgeRecord> = {},
): EdgeRecord {
  return {
    blockerId,
    dependentId,
    blockerKey: `K-${blockerId}`,
    dependentKey: `K-${dependentId}`,
    blockerProject: 'PLAT',
    dependentProject: 'PAY',
    severity,
    severityRank: severityRank(severity),
    blockerEta: '2026-12-20',
    dependentEta: '2026-12-18',
    restricted: false,
    crossTeam: true,
    evaluatedAt: Math.floor(T0 / 1000),
    ...extra,
  };
}
