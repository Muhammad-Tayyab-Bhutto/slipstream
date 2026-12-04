// Bundles scripts/seed/main.ts and runs it. Usage: see the header of main.ts.
import { build } from 'esbuild';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import process from 'node:process';
const dir = await mkdtemp(join(tmpdir(), 'slipstream-seed-'));
const out = join(dir, 'seed.mjs');
try {
  await build({
    entryPoints: ['scripts/seed/main.ts'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    outfile: out,
    logLevel: 'error',
  });
  const r = spawnSync(process.execPath, [out, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exitCode = r.status ?? 1;
} finally {
  await rm(dir, { recursive: true, force: true });
}
