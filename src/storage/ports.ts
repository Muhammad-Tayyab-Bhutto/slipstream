/**
 * Storage port. Repositories depend on this interface only; the Forge `@forge/kvs` adapter and
 * the in-memory fake used in tests both implement it. Shapes mirror @forge/kvs 2.1.3 types
 * (get/set/delete, batchSet/batchGet/batchDelete, entity index queries, TTL, FAIL_IF_EXISTS).
 */

export type Scalar = string | number | boolean;

/** Without `entity` the key lives in the plain key-value store. */
export interface Ref {
  key: string;
  entity?: string;
}

export interface SetOptions {
  /** Native Forge TTL, expressed in seconds. */
  ttlSeconds?: number;
  /** Fail instead of overwriting (Forge keyPolicy FAIL_IF_EXISTS). `set` then resolves to false. */
  ifAbsent?: boolean;
}

export type RangeCondition =
  | { op: 'eq'; value: Scalar }
  | { op: 'lt' | 'lte' | 'gt' | 'gte'; value: Scalar }
  | { op: 'between'; from: Scalar; to: Scalar }
  | { op: 'beginsWith'; value: string };

export interface IndexQuery {
  entity: string;
  index: string;
  /** Exact values for the index's partition attributes, in order. */
  partition?: Scalar[];
  range?: RangeCondition;
  sort?: 'ASC' | 'DESC';
  /** Always pass a limit; pages are small to respect read quotas. */
  limit?: number;
  cursor?: string;
}

export interface QueryPage<T> {
  items: { key: string; value: T }[];
  nextCursor?: string;
}

export interface BatchOutcome {
  failed: { ref: Ref; code: string }[];
}

/** Largest batch or transaction the repositories send at once (Forge transactions allow 25 operations). */
export const MAX_BATCH = 25;

export type StorageErrorCode =
  | 'KEY_INVALID'
  | 'VALUE_TOO_LARGE'
  | 'BATCH_TOO_LARGE'
  | 'SCHEMA'
  | 'INDEX'
  | 'CURSOR'
  | 'UNAVAILABLE';

export class StorageError extends Error {
  constructor(
    readonly code: StorageErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'StorageError';
  }
}

export interface StoragePort {
  get<T>(ref: Ref): Promise<T | undefined>;
  set<T>(ref: Ref, value: T, options?: SetOptions): Promise<boolean>;
  delete(ref: Ref): Promise<void>;
  batchGet<T>(refs: Ref[]): Promise<Map<string, T>>;
  batchSet<T>(items: { ref: Ref; value: T; ttlSeconds?: number }[]): Promise<BatchOutcome>;
  batchDelete(refs: Ref[]): Promise<BatchOutcome>;
  query<T>(query: IndexQuery): Promise<QueryPage<T>>;
}

export function chunk<T>(items: readonly T[], size: number = MAX_BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** batchSet in chunks of MAX_BATCH. Returns every failed ref. */
export async function batchSetAll<T>(
  port: StoragePort,
  items: { ref: Ref; value: T; ttlSeconds?: number }[],
): Promise<BatchOutcome> {
  const failed: BatchOutcome['failed'] = [];
  for (const part of chunk(items)) failed.push(...(await port.batchSet(part)).failed);
  return { failed };
}

export async function batchDeleteAll(port: StoragePort, refs: Ref[]): Promise<BatchOutcome> {
  const failed: BatchOutcome['failed'] = [];
  for (const part of chunk(refs)) failed.push(...(await port.batchDelete(part)).failed);
  return { failed };
}

export async function batchGetAll<T>(port: StoragePort, refs: Ref[]): Promise<Map<string, T>> {
  const out = new Map<string, T>();
  for (const part of chunk(refs)) {
    for (const [k, v] of await port.batchGet<T>(part)) out.set(k, v);
  }
  return out;
}

export interface Paged<T> {
  items: { key: string; value: T }[];
  /** True when the cap stopped the loop while more rows remained. */
  truncated: boolean;
}

/** Follow cursors until exhausted or `cap` rows were read. */
export async function queryAll<T>(
  port: StoragePort,
  query: Omit<IndexQuery, 'cursor'>,
  cap = 500,
): Promise<Paged<T>> {
  const items: { key: string; value: T }[] = [];
  let cursor: string | undefined;
  do {
    const page = await port.query<T>({
      ...query,
      limit: Math.min(query.limit ?? 100, cap - items.length) || 1,
      cursor,
    });
    items.push(...page.items);
    cursor = page.nextCursor;
    if (items.length >= cap) return { items, truncated: cursor !== undefined };
  } while (cursor);
  return { items, truncated: false };
}
