/**
 * Fallback loader for the demo data: creates the same three projects as Settings -> Demo, but with
 * your own Jira API token, so it works even when the in-app loader cannot run. Because you create the
 * links (not the app), Slipstream's link events fire and it finds the dependencies itself.
 *
 *   SLIPSTREAM_SITE=https://your-site.atlassian.net SLIPSTREAM_EMAIL=you@example.com \
 *   SLIPSTREAM_TOKEN=...  node scripts/seed/run.mjs [--yes]
 *
 * The token is read from the environment only and is never written anywhere.
 */
import { createJiraClient } from '../../src/jira/client';
import type { HttpResponse, Requester } from '../../src/jira/types';
import { runSeed } from '../../src/demo/seed';
import { createRepos } from '../../src/storage';
import { MemoryStorage } from '../../tests/fixtures/memory-storage';

const env = (name: string): string => {
  const v = process.env[name];
  if (!v) {
    console.error(`Missing environment variable ${name}. See the header of scripts/seed/main.ts.`);
    process.exit(2);
  }
  return v;
};

const site = env('SLIPSTREAM_SITE').replace(/\/+$/, '');
if (!/^https:\/\/[a-z0-9-]+\.atlassian\.net$/i.test(site)) {
  console.error('SLIPSTREAM_SITE must look like https://your-site.atlassian.net');
  process.exit(2);
}
const auth = `Basic ${Buffer.from(`${env('SLIPSTREAM_EMAIL')}:${env('SLIPSTREAM_TOKEN')}`).toString('base64')}`;

const request: Requester = async (path, init) => {
  const res = await fetch(`${site}${path}`, {
    method: init.method,
    body: init.body,
    headers: {
      Authorization: auth,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...init.headers,
    },
  });
  return res as unknown as HttpResponse;
};

async function main() {
  const jira = createJiraClient({ request, maxRequests: 2000, maxAttempts: 3 });
  const me = await jira.get<{ accountId: string; displayName: string }>('/rest/api/3/myself');
  if (!me.ok) {
    console.error(`Jira refused the token (${me.error.kind}). Check the site, email and token.`);
    process.exit(1);
  }
  if (!process.argv.includes('--yes')) {
    console.log(
      `This creates the projects SLIPPLAT, SLIPPAY and SLIPMOB on ${site} as ${me.data.displayName}.`,
    );
    console.log('Run again with --yes to continue.');
    return;
  }
  const repos = createRepos(new MemoryStorage());
  for (let round = 1; round <= 30; round++) {
    const r = await runSeed({
      jira,
      repos,
      now: Date.now,
      leadAccountId: me.data.accountId,
      budgetMs: 20_000,
      analyze: async () => undefined, // the app analyses the issues from the link events
    });
    console.log(r.state.progress);
    if (r.done) {
      if (r.state.status === 'failed') {
        console.error(r.state.error);
        process.exit(1);
      }
      console.log(
        'Done. In Jira open Apps > Slipstream settings and choose SLIPPLAT, SLIPPAY and SLIPMOB under Projects to watch,',
      );
      console.log(
        'then re-save a link or open the dashboard. Use Settings > Demo for Simulate slip.',
      );
      return;
    }
  }
}
await main();
