import { ENTITIES, MAX_BATCH, StorageError } from '../../src/storage';
import type {
  AttributeType,
  BatchOutcome,
  EntityDef,
  IndexQuery,
  QueryPage,
  RangeCondition,
  Ref,
  Scalar,
  SetOptions,
  StoragePort,
} from '../../src/storage';

const KEY_RE = /^(?!\s+$)[a-zA-Z0-9:._\s#-]+$/;
const MAX_VALUE_BYTES = 240 * 1024;
const INT_MIN = -2_147_483_648;
const INT_MAX = 2_147_483_647;

interface Row {
  value: unknown;
  expiresAtMs?: number;
}

export interface MemoryStorageOptions {
  now?: () => number;
  /**
   * Forge TTL is lazy (verified live: a 5 s TTL was still readable after 17 s), so by default the
   * fake never expires rows. Set true to model a store that does honour TTL.
   */
  honourTtl?: boolean;
  /** Return an Error to make an operation fail (for error-path tests). */
  failOn?: (op: string, ref?: Ref) => Error | undefined;
}

/**
 * In-memory StoragePort that enforces what Forge enforces: key format and length, 240 KiB values,
 * 25-item batches, strict attribute types (32-bit integers, no null), index definitions, TTL and
 * FAIL_IF_EXISTS. Counts operations so tests can assert batching.
 */
export class MemoryStorage implements StoragePort {
  private readonly rows = new Map<string, Row>(); // `${entity ?? ''}|${key}`
  readonly stats = { reads: 0, writes: 0, queries: 0, batchWrites: 0 };
  now: () => number;
  honourTtl: boolean;
  failOn?: MemoryStorageOptions['failOn'];

  constructor(options: MemoryStorageOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.honourTtl = options.honourTtl ?? false;
    this.failOn = options.failOn;
  }

  // -- helpers ------------------------------------------------------------------------------
  private id(ref: Ref): string {
    return `${ref.entity ?? ''}|${ref.key}`;
  }

  private check(op: string, ref?: Ref): void {
    const err = this.failOn?.(op, ref);
    if (err) throw err;
  }

  private validateKey(key: string): void {
    if (key.length === 0 || key.length > 500 || !KEY_RE.test(key)) {
      throw new StorageError('KEY_INVALID', `Invalid key: ${key.slice(0, 40)}`);
    }
  }

  private def(entity: string): EntityDef {
    const def = (ENTITIES as Record<string, EntityDef | undefined>)[entity];
    if (!def) throw new StorageError('SCHEMA', `Unknown entity ${entity}`);
    return def;
  }

  private validateValue(ref: Ref, value: unknown): void {
    const bytes = Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8');
    if (bytes > MAX_VALUE_BYTES) throw new StorageError('VALUE_TOO_LARGE', `${bytes} bytes`);
    if (!ref.entity) return;
    const def = this.def(ref.entity);
    if (typeof value !== 'object' || value === null)
      throw new StorageError('SCHEMA', 'Entity value must be an object');
    for (const [attr, v] of Object.entries(value)) {
      const type = def.attributes[attr];
      if (type === undefined)
        throw new StorageError('SCHEMA', `${ref.entity}: unknown attribute ${attr}`);
      if (v === null || v === undefined)
        throw new StorageError('SCHEMA', `${ref.entity}.${attr} is ${String(v)}`);
      if (!matchesType(type, v))
        throw new StorageError('SCHEMA', `${ref.entity}.${attr} is not ${type}: ${String(v)}`);
    }
  }

  private live(id: string): Row | undefined {
    const row = this.rows.get(id);
    if (!row) return undefined;
    if (this.honourTtl && row.expiresAtMs !== undefined && row.expiresAtMs <= this.now()) {
      this.rows.delete(id);
      return undefined;
    }
    return row;
  }

  // -- port ---------------------------------------------------------------------------------
  async get<T>(ref: Ref): Promise<T | undefined> {
    this.check('get', ref);
    this.stats.reads++;
    const row = this.live(this.id(ref));
    return row ? (structuredClone(row.value) as T) : undefined;
  }

  async set<T>(ref: Ref, value: T, options: SetOptions = {}): Promise<boolean> {
    this.check('set', ref);
    this.validateKey(ref.key);
    this.validateValue(ref, value);
    const id = this.id(ref);
    if (options.ifAbsent && this.live(id)) return false;
    this.stats.writes++;
    this.rows.set(id, {
      value: structuredClone(value),
      ...(options.ttlSeconds ? { expiresAtMs: this.now() + options.ttlSeconds * 1000 } : {}),
    });
    return true;
  }

  async delete(ref: Ref): Promise<void> {
    this.check('delete', ref);
    this.stats.writes++;
    this.rows.delete(this.id(ref));
  }

  async batchGet<T>(refs: Ref[]): Promise<Map<string, T>> {
    this.check('batchGet');
    if (refs.length > MAX_BATCH) throw new StorageError('BATCH_TOO_LARGE', `${refs.length} items`);
    this.stats.reads++;
    const out = new Map<string, T>();
    for (const ref of refs) {
      const row = this.live(this.id(ref));
      if (row) out.set(ref.key, structuredClone(row.value) as T);
    }
    return out;
  }

  async batchSet<T>(items: { ref: Ref; value: T; ttlSeconds?: number }[]): Promise<BatchOutcome> {
    this.check('batchSet');
    if (items.length > MAX_BATCH)
      throw new StorageError('BATCH_TOO_LARGE', `${items.length} items`);
    this.stats.batchWrites++;
    const failed: BatchOutcome['failed'] = [];
    for (const item of items) {
      try {
        await this.set(
          item.ref,
          item.value,
          item.ttlSeconds ? { ttlSeconds: item.ttlSeconds } : {},
        );
      } catch (e) {
        failed.push({ ref: item.ref, code: e instanceof StorageError ? e.code : 'UNAVAILABLE' });
      }
    }
    return { failed };
  }

  async batchDelete(refs: Ref[]): Promise<BatchOutcome> {
    this.check('batchDelete');
    if (refs.length > MAX_BATCH) throw new StorageError('BATCH_TOO_LARGE', `${refs.length} items`);
    this.stats.batchWrites++;
    for (const ref of refs) this.rows.delete(this.id(ref));
    return { failed: [] };
  }

  async query<T>(q: IndexQuery): Promise<QueryPage<T>> {
    this.check('query');
    this.stats.queries++;
    const def = this.def(q.entity);
    const index = def.indexes.find((i) => i.name === q.index);
    if (!index) throw new StorageError('INDEX', `${q.entity}: no index ${q.index}`);
    const partitionAttrs = index.partition ?? [];
    const rangeAttr = index.range?.[0];
    if ((q.partition?.length ?? 0) !== partitionAttrs.length) {
      throw new StorageError(
        'INDEX',
        `${q.index}: expected ${partitionAttrs.length} partition value(s)`,
      );
    }
    if (q.range && !rangeAttr) throw new StorageError('INDEX', `${q.index} has no range attribute`);
    // Forge: "Page limit value should be >=1 and <=100" (seen live).
    if (q.limit !== undefined && (q.limit < 1 || q.limit > 100))
      throw new StorageError('INDEX', 'limit out of range');

    const matches: { key: string; value: Record<string, Scalar>; sortValue?: Scalar }[] = [];
    for (const [id, row] of this.rows) {
      if (!id.startsWith(`${q.entity}|`) || !this.live(id)) continue;
      const value = row.value as Record<string, Scalar>;
      if (
        !partitionAttrs.every(
          (attr, i) => value[attr] !== undefined && value[attr] === q.partition?.[i],
        )
      )
        continue;
      const sortValue = rangeAttr ? value[rangeAttr] : undefined;
      if (rangeAttr && sortValue === undefined) continue; // not in the index
      if (q.range && !rangeMatches(q.range, sortValue as Scalar)) continue;
      matches.push({ key: id.slice(q.entity.length + 1), value, sortValue });
    }
    const dir = q.sort === 'DESC' ? -1 : 1;
    matches.sort(
      (a, b) => dir * compare(a.sortValue, b.sortValue) || dir * a.key.localeCompare(b.key),
    );

    let offset = 0;
    if (q.cursor) {
      const m = /^c(\d+)$/.exec(q.cursor);
      if (!m) throw new StorageError('CURSOR', 'bad cursor');
      offset = Number(m[1]);
    }
    const limit = q.limit ?? 25;
    const slice = matches.slice(offset, offset + limit);
    const next = offset + limit < matches.length ? `c${offset + limit}` : undefined;
    return {
      items: slice.map((m) => ({ key: m.key, value: structuredClone(m.value) as T })),
      ...(next ? { nextCursor: next } : {}),
    };
  }

  // -- test helpers -------------------------------------------------------------------------
  /** All live rows of an entity (or the plain store when omitted), for assertions. */
  dump(entity?: string): { key: string; value: unknown }[] {
    const out: { key: string; value: unknown }[] = [];
    for (const [id, row] of this.rows) {
      const [e = '', ...rest] = id.split('|');
      if (e !== (entity ?? '') || !this.live(id)) continue;
      out.push({ key: rest.join('|'), value: row.value });
    }
    return out;
  }
}

function matchesType(type: AttributeType, v: unknown): boolean {
  switch (type) {
    case 'string':
      return typeof v === 'string' && v.trim().length > 0;
    case 'integer':
      return typeof v === 'number' && Number.isInteger(v) && v >= INT_MIN && v <= INT_MAX;
    case 'float':
      return typeof v === 'number' && Number.isFinite(v);
    case 'boolean':
      return typeof v === 'boolean';
    case 'any':
      return true;
  }
}

function compare(a: Scalar | undefined, b: Scalar | undefined): number {
  if (a === b) return 0;
  if (a === undefined) return -1;
  if (b === undefined) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a) < String(b) ? -1 : 1;
}

function rangeMatches(cond: RangeCondition, v: Scalar): boolean {
  const sameType = (x: Scalar) => typeof x === typeof v;
  switch (cond.op) {
    case 'eq':
      return sameType(cond.value) && v === cond.value;
    case 'lt':
      return sameType(cond.value) && compare(v, cond.value) < 0;
    case 'lte':
      return sameType(cond.value) && compare(v, cond.value) <= 0;
    case 'gt':
      return sameType(cond.value) && compare(v, cond.value) > 0;
    case 'gte':
      return sameType(cond.value) && compare(v, cond.value) >= 0;
    case 'between':
      return sameType(cond.from) && compare(v, cond.from) >= 0 && compare(v, cond.to) <= 0;
    case 'beginsWith':
      return typeof v === 'string' && v.startsWith(cond.value);
  }
}
