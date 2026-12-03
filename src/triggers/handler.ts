import type { Repos } from '../storage';
import { planEvent } from './plan';
import type { EventAction } from './plan';

/** Analysis runs this many seconds after the first event for an issue, reading the then-current state. */
export const ANALYSIS_DELAY_SECONDS = 20;
/** Link changes are applied a little later so that Jira's own reads are consistent. */
export const LINK_DELAY_SECONDS = 3;

export interface QueueEvent {
  body: Record<string, unknown>;
  delayInSeconds?: number;
}

export interface QueuePort {
  push(events: QueueEvent[]): Promise<void>;
}

export interface Logger {
  info(message: string, fields?: Record<string, string | number | boolean | undefined>): void;
}

export interface HandlerDeps {
  repos: Pick<Repos, 'settings' | 'meta'>;
  queue: QueuePort;
  now: () => number;
  logger?: Logger;
}

/** Message bodies the consumer receives. */
export type QueueMessage = EventAction;

export interface HandlerResult {
  queued: number;
  skipped?: string;
}

/**
 * Event trigger body. Does the cheapest possible work: classify the event, coalesce rapid edits,
 * and push a message. Everything heavy happens in the queue consumer. Logs hold only the event type
 * and counts, never names or issue text.
 */
export async function handleEvent(event: unknown, deps: HandlerDeps): Promise<HandlerResult> {
  const [settings, fieldIds] = await Promise.all([
    deps.repos.settings.get(),
    deps.repos.meta.fieldIds.get(),
  ]);
  const plan = planEvent(event, { settings, sprintFieldId: fieldIds?.sprintFieldId });
  const eventType =
    typeof (event as { eventType?: unknown })?.eventType === 'string'
      ? (event as { eventType: string }).eventType
      : 'unknown';

  if (plan.actions.length === 0) {
    deps.logger?.info('event skipped', { eventType, reason: plan.skipped });
    return { queued: 0, skipped: plan.skipped };
  }

  const messages: QueueEvent[] = [];
  const now = deps.now();
  for (const action of plan.actions) {
    if (action.type === 'analyze-issue') {
      if (!(await deps.repos.meta.scheduleOnce(action.issueId, now))) continue; // already scheduled
      messages.push({ body: action, delayInSeconds: ANALYSIS_DELAY_SECONDS });
    } else if (action.type === 'issue-deleted') {
      messages.push({ body: action });
    } else {
      messages.push({ body: action, delayInSeconds: LINK_DELAY_SECONDS });
    }
  }
  if (messages.length > 0) await deps.queue.push(messages);
  deps.logger?.info('event queued', {
    eventType,
    queued: messages.length,
    coalesced: plan.actions.length - messages.length,
  });
  return { queued: messages.length };
}
