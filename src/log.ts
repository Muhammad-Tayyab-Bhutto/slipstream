export type LogFields = Record<string, string | number | boolean | undefined>;

export interface Logger {
  info(message: string, fields?: LogFields): void;
}

/**
 * One JSON line per message. Callers pass issue keys, counts and codes only: never names, emails,
 * account ids, summaries or comment text. Values are cut so a stray long string cannot flood the log.
 */
export function createLogger(): Logger {
  return {
    info(message, fields = {}) {
      const safe = Object.fromEntries(
        Object.entries(fields).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 80) : v]),
      );
      console.log(JSON.stringify({ msg: message, ...safe }));
    },
  };
}
