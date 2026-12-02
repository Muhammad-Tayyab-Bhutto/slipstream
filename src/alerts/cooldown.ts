/**
 * Cooldown scheduling helpers (pure). A change suppressed by the cooldown schedules one delayed
 * queue event that fires when the cooldown ends. The platform allows delaying an async event by
 * at most 15 minutes (`delayInSeconds`, Forge async events docs), so longer waits re-push.
 */

export const MAX_EVENT_DELAY_SECONDS = 900;
/** Fire slightly after the cooldown ends so the comparison `now >= end` holds on arrival. */
export const REEVAL_SLACK_SECONDS = 5;
/** A pending marker older than this past its fire time is treated as lost. */
export const LOST_EVENT_GRACE_MS = 10 * 60_000;

export function cooldownEndsAtMs(lastSentAtMs: number, cooldownMinutes: number): number {
  return lastSentAtMs + Math.max(0, cooldownMinutes) * 60_000;
}

export function isCoolingDown(nowMs: number, lastSentAtMs: number | undefined, minutes: number) {
  return lastSentAtMs !== undefined && nowMs < cooldownEndsAtMs(lastSentAtMs, minutes);
}

export interface ReevaluationPlan {
  delaySeconds: number;
  /** True when this hop reaches the end of the cooldown; false when another hop will follow. */
  final: boolean;
  /** Epoch ms at which the event is expected to fire. */
  firesAtMs: number;
}

/** Delay for the next re-evaluation event: remaining cooldown + slack, capped at the platform maximum. */
export function planReevaluation(nowMs: number, cooldownEndMs: number): ReevaluationPlan {
  const remainingSeconds = Math.max(0, Math.ceil((cooldownEndMs - nowMs) / 1000));
  const wanted = remainingSeconds + REEVAL_SLACK_SECONDS;
  const delaySeconds = Math.min(MAX_EVENT_DELAY_SECONDS, Math.max(1, wanted));
  return {
    delaySeconds,
    final: wanted <= MAX_EVENT_DELAY_SECONDS,
    firesAtMs: nowMs + delaySeconds * 1000,
  };
}

export interface PendingMarker {
  firesAtMs: number;
}

/** At most one pending re-evaluation per dependent. A marker whose time passed long ago is lost. */
export function needsScheduling(marker: PendingMarker | undefined, nowMs: number): boolean {
  if (!marker) return true;
  return nowMs > marker.firesAtMs + LOST_EVENT_GRACE_MS;
}
