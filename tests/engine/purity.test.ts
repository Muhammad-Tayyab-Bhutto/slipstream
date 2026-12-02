import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = join(__dirname, '../../src/engine');

describe('engine purity', () => {
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
  it('has engine files to check', () => {
    expect(files.length).toBeGreaterThan(5);
  });
  it.each(files)('%s imports only sibling engine files', (file) => {
    const source = readFileSync(join(dir, file), 'utf8');
    const specs = [...source.matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
    for (const spec of specs) expect(spec, `${file} imports ${spec}`).toMatch(/^\.\/[\w-]+$/);
  });
  it.each(files)('%s does not read the clock or use I/O globals', (file) => {
    const source = readFileSync(join(dir, file), 'utf8');
    expect(source).not.toMatch(/Date\.now\(|new Date\(\)|Math\.random|process\.|fetch\(|console\./);
  });
});
