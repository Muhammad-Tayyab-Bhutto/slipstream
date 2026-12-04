# Testing

## Automated tests

```
npm test            # Vitest: 485 tests in 43 files
npm run typecheck   # tsc, strict
npm run lint        # ESLint
npx forge lint      # manifest and Forge rules
```

All four run before every commit.

| Area             | Files | What is covered                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tests/engine`   | 7     | ETA order (due date, sprint end, release, parent epic), slip detection, severity rules and margins, the impact chain with projected ETA and cycle guard, date handling, and a purity check (no Forge imports). `demo.golden.test.ts` runs the demo scenario through the engine.                                                                                                               |
| `tests/jira`     | 7     | Retry and backoff (429, 5xx, `Retry-After`), budgets, pagination, safe path building, issue mapping from recorded live payloads, scoped search, user-to-app fallback.                                                                                                                                                                                                                         |
| `tests/storage`  | 9     | Repositories against an in-memory store that enforces Forge limits (batch size, key conflicts, index rules). The Forge adapter. A drift test that keeps `manifest.yml` entities equal to `schema.ts`.                                                                                                                                                                                         |
| `tests/teams`    | 2     | Team resolution order and caching, Teamwork Graph parsing and the connection check.                                                                                                                                                                                                                                                                                                           |
| `tests/analysis` | 2     | Neighbourhood loading, stored edges and snapshots, field discovery.                                                                                                                                                                                                                                                                                                                           |
| `tests/alerts`   | 4     | Alert policy, cooldown and carry-over, comment ADF (mentions, links, lists), and the outbox flow end to end, including retries and no duplicates.                                                                                                                                                                                                                                             |
| `tests/triggers` | 4     | Event planning and filtering, the consumer (locks, busy retry, every message type), the daily recompute with its cursor.                                                                                                                                                                                                                                                                      |
| `tests/services` | 2     | Panel and dashboard data on a slipped demo site.                                                                                                                                                                                                                                                                                                                                              |
| `tests/rovo`     | 1     | The three actions: correct data, input validation (bad keys, severities, limits), the issue-in-view fallback.                                                                                                                                                                                                                                                                                 |
| `tests/demo`     | 4     | The scenario matches the fixture. The seeder: full load, resume after interruption, key collision, missing Jira Software. The golden walkthrough through the real pipeline: baseline none, then S3 gives 🔴 SLIPPAY-1, 🟠 SLIPPAY-3 and 🟡 SLIPMOB-2 and SLIPMOB-1, then S4 makes both Mobile items High, then Rewind returns to none, with exact comment counts. Reset and the queue runner. |
| `tests/shared`   | 1     | Labels, severity order and plain-text explanations.                                                                                                                                                                                                                                                                                                                                           |

## Live checks

Behaviour that only a real Jira site can show (event payloads, delivery times, scopes, ADF acceptance, project creation as the app) was checked on a development site and is recorded in [VERIFIED.md](VERIFIED.md), with the evidence for each finding.

## Manual test on a fresh site (for judges)

1. Install the app and open **Slipstream settings → Demo → Load demo data**. Wait for **ready** (about two minutes).
2. Click **Simulate slip (to S3)**.
   - Expected: a message that 2 alert comments were posted.
3. Open the **Slipstream dashboard**.
   - Expected: counters 1 Critical, 1 High and 2 Watch, four rows, and Platform, Payments and Mobile in the team view.
4. Open **SLIPPAY-1** and pin the **Dependency risk** panel (see README).
   - Expected: SLIPPLAT-1 is Critical, SLIPMOB-1 is shown downstream "via SLIPPLAT-1", and the alert comment is on the issue.
5. Click **Simulate slip (to S4)**.
   - Expected: 4 more comments, and SLIPMOB-1 and SLIPMOB-2 are now High.
6. If Rovo is on, ask the **Slipstream** agent "What is at risk across teams right now?"
7. Click **Rewind**, then **Reset demo** to remove everything.

The step-by-step checklist used during development is in [MANUAL_CHECKS.md](../MANUAL_CHECKS.md).
