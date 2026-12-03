# Slipstream: tasks

Deadline: 22 Dec 2026, 12:00 PT. Day 1 is the day you approve this spec. Tick a box in the same commit that finishes the task. `[T]` = has unit tests. `[D]` = must read docs first and log them in `docs/VERIFIED.md`. `[U]` = needs you.

## Day 0: gate (before code)
- [x] [U] Spec approved with changes (design.md section 11).
- [ ] [U] `forge login`, `forge register` (gives `app.id`), Jira Cloud dev site with Jira Software, and you added as app contributor.

## Days 1-2: scaffold, trigger, link loading, ETA and slip engine
- [x] D1.1 [D] Scaffold repo: `git init`, TypeScript strict, Vitest, ESLint/Prettier, `npm test`, `npm run typecheck`, pinned Forge packages (design finding 16), `.gitignore`, CHANGELOG.md (entry dated after 27 Oct 2026).
- [~] D1.2 [D] T0 spike (DONE except the `asUser` rows: ignoreSelf for user writes, UI-created link events, sprint removal changelog; waiting on UI clicks) (also: subscribe to `avi:jira:created/deleted:issuelink` and confirm they fire when a link is added in the UI; confirm sprint moves appear in the `avi:jira:updated:issue` changelog; test whether `ignoreSelf` drops our `asUser` and `asApp` writes; count invocations with and without `filter`) on the dev site: deploy a minimal manifest with the trigger, log one real `avi:jira:updated:issue` payload for sprint, due date, fixVersion, status and link changes (record exact changelog `field` names). Check `ignoreSelf` with `asUser` writes, whether our comments emit update events, and the `expression` filter syntax. Write `docs/VERIFIED.md`.
- [x] D1.3 [D] T0 Jira REST check (done, see docs/VERIFIED.md; scopes frozen by 15 Dec): issue fetch fields (sprint objects with `endDate`, `fixVersions.releaseDate`, `parent`, `issuelinks`), `POST /rest/api/3/search/jql` pagination, field discovery (`Sprint`, Team field), granular scope names. Finalize `permissions.scopes`.
- [x] D1.4 [T] `engine/types.ts` and `engine/eta.ts`: due date, sprint (active then earliest future, ignore closed), fixVersion earliest, epic, unknown. Cases: all sources, ties, missing dates, closed sprints, epic without dates, parent loop guard.
- [x] D1.5 [T] `engine/slip.ts`: `later`, `punt`, `regress`, no-change, unknown→known, known→unknown.
- [x] D1.6 [T] `engine/severity.ts`: critical, high, watch (margin), `no-eta` (unknown blocker ETA, own state, never alerts), none, boundaries (margin = N−1, N, 0, negative), dependent without ETA, done issues, configurable N.
- [x] D1.7 [T] `engine/chain.ts`: depth 3 limit, cycles (A→B→A, A→B→C→A, self-link), diamonds, projected ETA, team aggregation, unknown propagation. `engine/dedupe.ts`: key stability.
- [x] D1.8 `jira/` client: retry with backoff and jitter (429 always, 5xx and network errors on idempotent calls), `Retry-After`, request budget and time budget, pagination helpers (offset and token), typed results with permission errors mapped, path builder that encodes values, Forge adapter (`@forge/api`) kept separate. [T] with fakes. Response shapes for pagination are confirmed in D1.3.
- [x] D1.9 `jira/map.ts`, `jira/dates.ts`: REST issue JSON → `IssueFacts` (sprint instants converted to the site time zone), link direction by configured `blockerSide` for issue payloads and link events, tested against payloads captured live. [T] using captured payloads from D1.3.
- [x] D1.10 `triggers/plan.ts` (pure event classification), `triggers/handler.ts` (coalescing, queue push), `triggers/forge.ts` (Queue adapter), `jira/search.ts` (watch-scoped JQL; unwatched projects are never queried, tested). [T] The manifest wiring comes with the consumer (D3.6).
- [ ] D1.11 Commit and tag `m1`.

## Added after the live spike
- [ ] S1 Wait for the `asUser` spike results (UI clicks), then finish D1.2 and VERIFIED.md.
- [ ] S2 **Before the final build:** delete the spike issues (`summary ~ "Slipstream spike"`: PLAT-33510, MOBL-58..MOBL-62 or later) and the versions `spike-*` in MOBL; remove the spike page, webtrigger, probe and resolver modules, `src/spike/`, and the spike triggers from the manifest; revoke the webtrigger URL.
- [ ] S3 Freeze the final scope list by 15 Dec (each change forces a major version and re-approval). Current list in docs/VERIFIED.md.
- [ ] S4 Settings page: project picker (paged `GET /project/search`; this site has 25 projects, real sites more). The daily recompute and event handling only touch the projects picked there.
- [ ] S5 Pin `@forge/cli` to an exact version in package.json.

## Days 3-4: TeamResolver, storage, alerts (F2, F4)
- [~] D3.1 [D] (entities deployed to development and verified live with 24 self-test checks; `src/storage/forge.ts` is the real adapter) Read storage query docs. Finalize entity schema from design section 4 (entities and indexes cannot be deleted after deploy). Deploy to development and wait for index status ACTIVE.
- [x] D3.2 `storage/` ports and repositories (settings, edges, snapshots, slips, alerts, meta/TTL keys), schema definition, and an in-memory fake that enforces Forge limits (key regex, 240 KiB, 25-op batches, attribute types, index rules, TTL, FAIL_IF_EXISTS). [T] The real `@forge/kvs` adapter is added with D3.1 once the entity docs are re-read and a dev site exists.
- [x] D3.3 [D] (interface, JiraFallbackResolver, CompositeTeamResolver with cache and fallback tests are done; the Teamwork Graph resolver is D3.4) `teams/TeamResolver` interface, `JiraFallbackResolver` (Team field → project label → project key), `CompositeTeamResolver` with cache. [T] fallback order, no-team different-project rule, cache hit/miss/expiry.
- [ ] D3.4 [D] `TwgTeamResolver` with curated queries (`atlassianUserInTeams`, `atlassianTeamMembers`, both listed in the docs; confirm by schema introspection first and report any name change). T0: GraphQL introspection of `AtlassianTeam` for lead fields, ARI formats (user, team, issue), check Team field ID vs TWG team ID. [T] with a fake `requestTeamworkGraph`: ok, empty, GraphQL errors, thrown error, partial, `QUERY_NOT_FOUND`.
- [ ] D3.5 [D] TWG probe service (`echo`, then `atlassianUserInTeams` for the current user) producing `connected | empty-or-no-scope | no-user-context | error`; store in `twg:status`.
- [x] D3.6 `analysis/load.ts`, `analysis/analyze.ts`, `analysis/fields.ts`, `triggers/consumer.ts`, `triggers/wire.ts`: load the neighbourhood (3 hops, one search per 50 ids, parents), facts, ETA, slip, edges, chain, persist; per-issue lock; busy requeue. Idempotent. Wired in the manifest (two trigger modules, consumer, `analyzeConsumer` with a 120 s timeout) and run live end to end. [T] 40+ tests: duplicate runs, neighbour snapshots, restricted issues, deleted focus, Jira failures, scope, epics.
- [x] D3.7 [D] (policy, ADF comment, outbox written before the edges, grouped posting, backoff retries through the queue; verified live: comments with mentions and links) `alerts/` policy (pure, [T]): severity filter, accepted risk, cooldown (default 15 min, `bypassCooldown`), dedupe. Comment composer (ADF with mention; T0 confirm node format) [T] snapshot of output. Check docs once more for any better Forge notification mechanism than an @mention comment; record the result.
- [x] D3.8 Cooldown: store `suppressed:cooldown` rows, push delayed `reevaluate-dependent` event (delay = min(remaining + 5 s, 900), one pending per dependent, re-push when early), build "Also changed since last alert" list (cap 5 + "and N more"), mark `included` or `resolved`. [T] with fake queue and clock; the pure delay helper already exists in `src/alerts/cooldown.ts`.
- [x] D3.9 `dailyRecompute` with batching, cursor, stale detection, pruning, and safety-net posting for at-risk edges that have suppressed rows, an ended cooldown and no pending marker. [T] cursor resume without double processing.
- [ ] D3.10 End-to-end on the dev site by hand: change a sprint, see the edge, slip and comment. Commit and tag `m2`.

## Days 5-7: issue panel, dashboard, settings, demo seed (F3, F5, F6)
- [ ] D5.1 [D] Check UI Kit component docs (DynamicTable, Lozenge, Tabs, Select, Modal, Expand/collapse, Pagination, charts, Form). Fix the component list in `docs/VERIFIED.md`.
- [ ] D5.2 `resolvers/` service layer shared by UI and Rovo: `getIssueRisk`, `listAtRisk`, `getChain`, `notifyOwner`, `acceptRisk`, `explainRisk` (deterministic). [T]
- [ ] D5.3 Issue panel UI: three sections, loading/empty/error, restricted rows, team indicator, grey "No ETA" badge with a hint naming the issue to fix, actions with feedback. Manual a11y check.
- [ ] D5.4 "Explain risk" deterministic text builder [T] plus `rovo.isEnabled()` / `rovo.open()` button.
- [ ] D5.5 Dashboard: counters (critical, high, watch, no ETA, stale, slipped this week), filters, sort, server-side pagination, Team view, 14-day timeline, empty/error states.
- [ ] D5.6 Settings: all fields with validation, TWG and Rovo status, project team labels, save/load. [T] validation functions.
- [ ] D5.7 [D] Demo fixture `tests/fixtures/demo.ts` (SLIPPLAT/SLIPPAY/SLIPMOB keys, sprints S1 to S4) and golden test: baseline all `none`; step 1 SLIPPAY-1 critical, SLIPPAY-3 high, SLIPMOB-2 and SLIPMOB-1 watch (MOB-1 `projectedVia` SLIPPLAT-1); step 2 SLIPMOB-2 and SLIPMOB-1 high.
- [ ] D5.8 [D] Demo seed (`demo/`): preflight (key collision, Jira Software present), projects, boards, sprints, release 4.2, epics, stories, 8 links, project property marker, state record. Idempotent.
- [ ] D5.9 `simulateSlip` (synchronous: move issue, `analyzeIssue` with cooldown bypass, comments, return fresh data; stepwise S1 to S3 to S4), `rewindSlip`, and "Reset demo data" (confirmation modal; deletes only recorded IDs with marker). [T] with fakes: no duplicate alert when the delayed event arrives afterwards. Admin-only controls.
- [ ] D5.9b Demo seed runs as a queue job with progress; `scripts/seed` (Node, token from env) as fallback.
- [ ] D5.9c Dashboard "Getting started" card (pin the panel).
- [ ] D5.10 Commit and tag `m3`.

## Days 8-9: Rovo agent and actions (F7)
- [ ] D8.1 [D] Re-read `rovo:agent` and `rovo:action` pages. Add three actions with input validation returning `{ok:false}` on bad input. [T]
- [ ] D8.2 Agent prompt file (scope, refusal of unrelated topics, output format with severity emoji and text, use only action output, draft-message template). Conversation starters.
- [ ] D8.3 T0: user identity in action context (`context.principal`), TWG inside actions (known failure reports); degrade to fallback. Test in Rovo chat on the dev site with the three example questions.
- [ ] D8.4 Day 9 checkpoint: F1 to F8 (except F8) tested on a clean dev site. If not, F9 is cancelled.

## Day 10: MCP (F8)
- [ ] D10.1 [D] Re-read `rovo:mcp` page and the hello-world MCP tutorial. Add `rovo:mcp` and `app.rovo` (tag ≤ 8, description ≤ 100, keywords ≤ 50 chars total). `forge lint`.
- [ ] D10.2 Enable exposure as admin, connect an MCP client, call the three tools. Write exact steps in README.
- [ ] D10.3 Commit and tag `m4`.

## Days 11-12: fresh-site install, fixes, docs
- [ ] D11.1 Create a new Jira Cloud dev site. Install from the installation link (`forge install` sharing link per current docs). Walk `docs/TESTING.md` end to end. File and fix defects.
- [ ] D11.2 Verify with a non-admin user and a user without access to some projects.
- [ ] D11.3 Performance and limits check: 2,000-issue daily run, 25-link panel, log line and egress budgets.
- [ ] D11.4 README (what it does, cooldown carry-over behaviour (draft exists), screenshots, install link, scope table with a reason per scope, one-time "pin the panel" step with screenshot, post-install setup for TWG scopes, MCP and Rovo, demo walkthrough, bonus mapping, deterministic-first and Rovo-credit principle). `docs/ARCHITECTURE.md` with the Mermaid diagram and limits table. `docs/TWG_SETUP.md`. `docs/TESTING.md`. CHANGELOG.
- [ ] D11.5 Screenshots for README and Devpost.

## Days 13-14: buffer, optional F9, freeze
- [ ] D13.1 Fix list from fresh-site re-test.
- [ ] D13.2 [optional, only if day-9 checkpoint passed] F9 linked docs check: remote links first, then TWG (`read:graph:page:confluence`), literal match of old date and version string, show in panel and dashboard. [T] matcher.
- [ ] D13.3 Freeze: `forge deploy -e production`, run the install link on a clean site once more, tag `v1.0.0`. Video recorded separately.
- [ ] D13.4 Submit on Devpost before 22 Dec 2026, 12:00 PT. Aim for 20 Dec.

## Definition of done (every task)
Tests green, `npm run typecheck` and lint clean, no secrets, no PII in logs, graceful fallback verified, docs and this file updated, small commit.
