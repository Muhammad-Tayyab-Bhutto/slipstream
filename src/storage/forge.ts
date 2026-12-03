import { Sort, WhereConditions, kvs as realKvs } from '@forge/kvs';
import { StorageError } from './ports';
import type {
  BatchOutcome,
  IndexQuery,
  QueryPage,
  RangeCondition,
  Ref,
  SetOptions,
  StorageErrorCode,
  StoragePort,
} from './ports';

/**
 * @forge/kvs adapter. Behaviour below was verified on a live site (docs/VERIFIED.md):
 * - `set` with FAIL_IF_EXISTS on an existing key throws ForgeKvsAPIError code KEY_CONFLICT (HTTP 409).
 * - Invalid key: INVALID_KEY (400). Value over 245,760 characters: CONTENT_TOO_LARGE (413).
 *   More than 25 items in a batch: TOO_MANY_BATCH_ENTITIES (400).
 * - Missing keys in batchGet and batchDelete come back as failedKeys with KEY_NOT_FOUND. That is not an error.
 * - TTL is lazy (a 5 s TTL was still readable after 17 s), so it is never relied on here. Callers
 *   store their own expiry; the TTL passed through is cleanup only.
 */

interface BatchItemError {
  key: string;
  entityName?: string;
  error: { code: string; message?: string };
}
interface BatchResultLike {
  successfulKeys: unknown[];
  failedKeys: BatchItemError[];
}
interface QueryBuilderLike {
  where(condition: unknown): QueryBuilderLike;
  sort(sort: unknown): QueryBuilderLike;
  cursor(cursor: string): QueryBuilderLike;
  limit(limit: number): QueryBuilderLike;
  getMany(): Promise<{ results: { key: string; value: unknown }[]; nextCursor?: string }>;
}
interface EntityLike {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, options?: Record<string, unknown>): Promise<unknown>;
  delete(key: string): Promise<void>;
  query(): { index(name: string, options?: { partition?: unknown[] }): QueryBuilderLike };
}

/** The slice of `@forge/kvs` this adapter uses. Tests provide a fake. */
export interface KvsLike {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, options?: Record<string, unknown>): Promise<unknown>;
  delete(key: string): Promise<void>;
  entity(name: string): EntityLike;
  batchGet(items: { key: string; entityName?: string }[]): Promise<{
    successfulKeys: { key: string; entityName?: string; value: unknown }[];
    failedKeys: BatchItemError[];
  }>;
  batchSet(
    items: {
      key: string;
      value: unknown;
      entityName?: string;
      options?: Record<string, unknown>;
    }[],
  ): Promise<BatchResultLike>;
  batchDelete(items: { key: string; entityName?: string }[]): Promise<BatchResultLike>;
}

export interface WhereFactory {
  equalTo(v: string | number | boolean): unknown;
  lessThan(v: string | number): unknown;
  lessThanEqualTo(v: string | number): unknown;
  greaterThan(v: string | number): unknown;
  greaterThanEqualTo(v: string | number): unknown;
  between(a: string | number, b: string | number): unknown;
  beginsWith(v: string | number): unknown;
}

export interface SortValues {
  ASC: unknown;
  DESC: unknown;
}

const CODE_MAP: Record<string, StorageErrorCode> = {
  INVALID_KEY: 'KEY_INVALID',
  CONTENT_TOO_LARGE: 'VALUE_TOO_LARGE',
  TOO_MANY_BATCH_ENTITIES: 'BATCH_TOO_LARGE',
};

const codeOf = (e: unknown): string | undefined =>
  typeof e === 'object' && e !== null && typeof (e as { code?: unknown }).code === 'string'
    ? (e as { code: string }).code
    : undefined;

function wrap(e: unknown): StorageError {
  if (e instanceof StorageError) return e;
  const code = codeOf(e);
  const message = String((e as Error)?.message ?? e).slice(0, 300);
  return new StorageError((code && CODE_MAP[code]) || 'UNAVAILABLE', message);
}

function ttlOption(seconds: number | undefined): Record<string, unknown> {
  return seconds ? { ttl: { value: seconds, unit: 'SECONDS' } } : {};
}

export function createForgeStorage(
  kvs: KvsLike = realKvs as unknown as KvsLike,
  where: WhereFactory = WhereConditions as unknown as WhereFactory,
  sort: SortValues = Sort as unknown as SortValues,
): StoragePort {
  const entityOf = (ref: Ref) => (ref.entity ? kvs.entity(ref.entity) : undefined);

  const toWhere = (c: RangeCondition): unknown => {
    switch (c.op) {
      case 'eq':
        return where.equalTo(c.value);
      case 'lt':
        return where.lessThan(c.value as string | number);
      case 'lte':
        return where.lessThanEqualTo(c.value as string | number);
      case 'gt':
        return where.greaterThan(c.value as string | number);
      case 'gte':
        return where.greaterThanEqualTo(c.value as string | number);
      case 'between':
        return where.between(c.from as string | number, c.to as string | number);
      case 'beginsWith':
        return where.beginsWith(c.value);
    }
  };

  const failedFrom = (res: BatchResultLike, ignoreNotFound = false): BatchOutcome['failed'] =>
    res.failedKeys
      .filter((f) => !(ignoreNotFound && f.error.code === 'KEY_NOT_FOUND'))
      .map((f) => ({
        ref: { key: f.key, ...(f.entityName ? { entity: f.entityName } : {}) },
        code: f.error.code,
      }));

  return {
    async get<T>(ref: Ref) {
      try {
        const e = entityOf(ref);
        return (e ? await e.get(ref.key) : await kvs.get(ref.key)) as T | undefined;
      } catch (err) {
        throw wrap(err);
      }
    },

    async set<T>(ref: Ref, value: T, options: SetOptions = {}) {
      const opts: Record<string, unknown> = {
        ...ttlOption(options.ttlSeconds),
        ...(options.ifAbsent ? { keyPolicy: 'FAIL_IF_EXISTS' } : {}),
      };
      try {
        const e = entityOf(ref);
        if (e) await e.set(ref.key, value, Object.keys(opts).length ? opts : undefined);
        else await kvs.set(ref.key, value, Object.keys(opts).length ? opts : undefined);
        return true;
      } catch (err) {
        if (options.ifAbsent && codeOf(err) === 'KEY_CONFLICT') return false;
        throw wrap(err);
      }
    },

    async delete(ref: Ref) {
      try {
        const e = entityOf(ref);
        if (e) await e.delete(ref.key);
        else await kvs.delete(ref.key);
      } catch (err) {
        throw wrap(err);
      }
    },

    async batchGet<T>(refs: Ref[]) {
      try {
        const res = await kvs.batchGet(
          refs.map((r) => ({ key: r.key, ...(r.entity ? { entityName: r.entity } : {}) })),
        );
        const unexpected = res.failedKeys.filter((f) => f.error.code !== 'KEY_NOT_FOUND');
        if (unexpected.length > 0)
          throw new StorageError(
            'UNAVAILABLE',
            `batchGet failed for ${unexpected.length} key(s): ${unexpected[0]?.error.code}`,
          );
        return new Map(res.successfulKeys.map((s) => [s.key, s.value as T] as const));
      } catch (err) {
        throw wrap(err);
      }
    },

    async batchSet<T>(items: { ref: Ref; value: T; ttlSeconds?: number }[]) {
      try {
        const res = await kvs.batchSet(
          items.map((i) => ({
            key: i.ref.key,
            value: i.value,
            ...(i.ref.entity ? { entityName: i.ref.entity } : {}),
            ...(i.ttlSeconds ? { options: ttlOption(i.ttlSeconds) } : {}),
          })),
        );
        return { failed: failedFrom(res) };
      } catch (err) {
        throw wrap(err);
      }
    },

    async batchDelete(refs: Ref[]) {
      try {
        const res = await kvs.batchDelete(
          refs.map((r) => ({ key: r.key, ...(r.entity ? { entityName: r.entity } : {}) })),
        );
        return { failed: failedFrom(res, true) };
      } catch (err) {
        throw wrap(err);
      }
    },

    async query<T>(q: IndexQuery): Promise<QueryPage<T>> {
      try {
        let builder = kvs
          .entity(q.entity)
          .query()
          .index(q.index, q.partition?.length ? { partition: q.partition } : undefined);
        if (q.range) builder = builder.where(toWhere(q.range));
        if (q.sort) builder = builder.sort(q.sort === 'DESC' ? sort.DESC : sort.ASC);
        if (q.limit) builder = builder.limit(q.limit);
        if (q.cursor) builder = builder.cursor(q.cursor);
        const res = await builder.getMany();
        return {
          items: res.results.map((r) => ({ key: r.key, value: r.value as T })),
          ...(res.nextCursor ? { nextCursor: res.nextCursor } : {}),
        };
      } catch (err) {
        throw wrap(err);
      }
    },
  };
}
