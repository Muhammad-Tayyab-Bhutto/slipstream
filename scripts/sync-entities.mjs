// Writes app.storage.entities in manifest.yml from src/storage/schema.ts (the single source).
// Run: node scripts/sync-entities.mjs   (Node 24 strips the TypeScript types on import)
import { readFileSync, writeFileSync } from 'node:fs';
import { parseDocument } from 'yaml';
import { toManifestEntities } from '../src/storage/schema.ts';

const file = new URL('../manifest.yml', import.meta.url);
const doc = parseDocument(readFileSync(file, 'utf8'));
doc.setIn(['app', 'storage', 'entities'], toManifestEntities());
writeFileSync(file, String(doc));
console.log('manifest.yml entities updated');
