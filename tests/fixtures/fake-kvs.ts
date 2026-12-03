import { StorageError } from '../../src/storage';
import type { KvsLike, SortValues, WhereFactory } from '../../src/storage/forge';
import type { RangeCondition } from '../../src/storage';
import { MemoryStorage } from './memory-storage';

/** Mimics ForgeKvsAPIError: a `code` property and a message, as seen live. */
export class FakeForgeKvsError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ForgeKvsError';
  }
}

const TO_FORGE_CODE: Record<string, string> = {
  KEY_INVALID: 'INVALID_KEY',
  VALUE_TOO_LARGE: 'CONTENT_TOO_LARGE',
  BATCH_TOO_LARGE: 'TOO_MANY_BATCH_ENTITIES',
};

function translate(e: unknown): never {
  if (e instanceof StorageError)
    throw new FakeForgeKvsError(TO_FORGE_CODE[e.code] ?? e.code, e.message);
  throw e;
}

export const fakeWhere: WhereFactory = {
  equalTo: (value) => ({ op: 'eq', value }),
  lessThan: (value) => ({ op: 'lt', value }),
  lessThanEqualTo: (value) => ({ op: 'lte', value }),
  greaterThan: (value) => ({ op: 'gt', value }),
  greaterThanEqualTo: (value) => ({ op: 'gte', value }),
  between: (from, to) => ({ op: 'between', from, to }),
  beginsWith: (value) => ({ op: 'beginsWith', value }),
};
export const fakeSort: SortValues = { ASC: 'ASC', DESC: 'DESC' };

/** A Forge-shaped kvs backed by MemoryStorage: same error codes and batch result shapes observed on a live site. */
export function createFakeKvs(storage: MemoryStorage = new MemoryStorage()): {
  kvs: KvsLike;
  storage: MemoryStorage;
  calls: string[];
} {
  const calls: string[] = [];
  const ttl = (options?: Record<string, unknown>) =>
    (options?.ttl as { value: number } | undefined)?.value;
  const exists = async (key: string, entity?: string) =>
    (await storage.get({ key, entity })) !== undefined;

  const doSet = async (
    key: string,
    value: unknown,
    options?: Record<string, unknown>,
    entity?: string,
  ) => {
    calls.push(`set:${entity ?? ''}:${key}`);
    const ifAbsent = options?.keyPolicy === 'FAIL_IF_EXISTS';
    try {
      // One call, so the existence check and the write are atomic, as they are on the server.
      const written = await storage.set({ key, entity }, value, {
        ttlSeconds: ttl(options),
        ifAbsent,
      });
      if (!written)
        throw new FakeForgeKvsError(
          'KEY_CONFLICT',
          'Provided key already exists and cannot be overwritten',
        );
    } catch (e) {
      if (e instanceof FakeForgeKvsError) throw e;
      translate(e);
    }
  };

  const kvs: KvsLike = {
    get: async (key) => storage.get({ key }),
    set: (key, value, options) => doSet(key, value, options),
    delete: async (key) => storage.delete({ key }),
    entity: (name) => ({
      get: async (key) => storage.get({ key, entity: name }),
      set: (key, value, options) => doSet(key, value, options, name),
      delete: async (key) => storage.delete({ key, entity: name }),
      query: () => ({
        index: (index, options) => {
          const q = {
            entity: name,
            index,
            partition: options?.partition as never,
            range: undefined as RangeCondition | undefined,
            sort: undefined as 'ASC' | 'DESC' | undefined,
            limit: undefined as number | undefined,
            cursor: undefined as string | undefined,
          };
          const builder = {
            where: (c: unknown) => ((q.range = c as RangeCondition), builder),
            sort: (s: unknown) => ((q.sort = s as 'ASC' | 'DESC'), builder),
            cursor: (c: string) => ((q.cursor = c), builder),
            limit: (n: number) => ((q.limit = n), builder),
            getMany: async () => {
              calls.push(`query:${name}:${index}`);
              try {
                const page = await storage.query(q);
                return { results: page.items, nextCursor: page.nextCursor };
              } catch (e) {
                return translate(e);
              }
            },
          };
          return builder;
        },
      }),
    }),
    batchGet: async (items) => {
      if (items.length > 25) throw new FakeForgeKvsError('TOO_MANY_BATCH_ENTITIES', 'too many');
      const successfulKeys: { key: string; entityName?: string; value: unknown }[] = [];
      const failedKeys: {
        key: string;
        entityName?: string;
        error: { code: string; message: string };
      }[] = [];
      for (const i of items) {
        const value = await storage.get({ key: i.key, entity: i.entityName });
        if (value === undefined)
          failedKeys.push({
            key: i.key,
            entityName: i.entityName,
            error: { code: 'KEY_NOT_FOUND', message: 'Provided key does not exist' },
          });
        else successfulKeys.push({ key: i.key, entityName: i.entityName, value });
      }
      return { successfulKeys, failedKeys };
    },
    batchSet: async (items) => {
      if (items.length > 25)
        throw new FakeForgeKvsError(
          'TOO_MANY_BATCH_ENTITIES',
          'Number of entities to set was too large',
        );
      const successfulKeys: unknown[] = [];
      const failedKeys: {
        key: string;
        entityName?: string;
        error: { code: string; message: string };
      }[] = [];
      for (const i of items) {
        try {
          await doSet(i.key, i.value, i.options, i.entityName);
          successfulKeys.push({ key: i.key, entityName: i.entityName });
        } catch (e) {
          failedKeys.push({
            key: i.key,
            entityName: i.entityName,
            error: { code: (e as FakeForgeKvsError).code ?? 'UNKNOWN', message: String(e) },
          });
        }
      }
      return { successfulKeys, failedKeys };
    },
    batchDelete: async (items) => {
      if (items.length > 25) throw new FakeForgeKvsError('TOO_MANY_BATCH_ENTITIES', 'too many');
      const successfulKeys: unknown[] = [];
      const failedKeys: {
        key: string;
        entityName?: string;
        error: { code: string; message: string };
      }[] = [];
      for (const i of items) {
        if (await exists(i.key, i.entityName)) {
          await storage.delete({ key: i.key, entity: i.entityName });
          successfulKeys.push({ key: i.key, entityName: i.entityName });
        } else {
          failedKeys.push({
            key: i.key,
            entityName: i.entityName,
            error: { code: 'KEY_NOT_FOUND', message: 'Provided key does not exist' },
          });
        }
      }
      return { successfulKeys, failedKeys };
    },
  };
  return { kvs, storage, calls };
}
