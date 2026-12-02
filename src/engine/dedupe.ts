import type { Severity } from './types';

/** Idempotency key for an alert: same edge, same blocker ETA and same severity means same alert. */
export function alertKey(
  blockerId: string,
  dependentId: string,
  blockerEta: string | undefined,
  severity: Severity,
): string {
  return `${blockerId}:${dependentId}:${blockerEta ?? 'unknown'}:${severity}`;
}
