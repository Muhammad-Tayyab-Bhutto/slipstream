import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { toManifestEntities } from '../../src/storage';

describe('manifest.yml stays in step with src/storage/schema.ts', () => {
  it('declares exactly the entities and indexes of the schema (run `node scripts/sync-entities.mjs` after changing it)', () => {
    const manifest = parse(readFileSync(join(__dirname, '../../manifest.yml'), 'utf8')) as {
      app: { storage?: { entities?: unknown } };
    };
    expect(manifest.app.storage?.entities).toEqual(toManifestEntities());
  });
});
