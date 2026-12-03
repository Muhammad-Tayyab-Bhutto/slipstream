import { Queue } from '@forge/events';
import type { QueuePort } from './handler';

/** The only file in src/triggers that imports Forge. Queue name matches the `consumer` module in the manifest. */
export const ANALYZE_QUEUE = 'analyze';

export function createForgeQueue(key: string = ANALYZE_QUEUE): QueuePort {
  const queue = new Queue({ key });
  return {
    async push(events) {
      // Forge accepts at most 50 events per push.
      for (let i = 0; i < events.length; i += 50) await queue.push(events.slice(i, i + 50));
    },
  };
}
