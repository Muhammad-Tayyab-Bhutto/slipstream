# Changelog

All work on Slipstream was done during the Codegeist 2026 submission period (after 27 Oct 2026). The git history is the evidence.

## Unreleased

### Polish after the 4 Dec QA run (`qa/QA_REPORT.md`)

- Teamwork Graph now works: the echo check had no operation name, and the API rejects unnamed queries (`company_operation` required), so every check reported "error". All queries are named, a test guards it, and the check shows the API's own reason when it fails.
- Severity badges: Critical is bold red and Watch bold amber (Box + Text, because UI Kit's Lozenge `isBold` is deprecated and renders subtle); High stays subtle red.
- Dashboard: "All clear" state when watched projects have no risk; the Getting started card shows only until a project is watched; Team view is a team × team matrix; the 14-day slips tab is a bar chart with a one-line summary; tab content has room under the tab bar.
- Rovo: `list-at-risk-dependencies` takes an optional `release` (version name such as 4.2, or a date); counts are then for that release. The agent prompt uses it for release questions.
- Alerts: the header says "slipped" only when a blocker's date moved; a new or newly risky link says "a blocker puts this issue at risk".
- Demo: Rewind deletes the Slipstream alert comments on the demo issues, so repeated runs start clean; wording "has slipped to sprint 3", "2 alert comments posted"; a spinner while a demo action runs.
- Settings: Save appears only on the tabs it applies to; Check connection shows Teamwork Graph results as success, information or warning, with the reason.
- Issue panel: the Watch note moved below the Blocked by and Blocking lists.

### Added

- Spec: requirements, design and tasks under `.kiro/specs/slipstream/`; steering files under `.kiro/steering/`.
- Project scaffold: TypeScript (strict), Vitest, ESLint, Prettier, pinned Forge packages.
- Engine (pure TypeScript): ETA resolution, slip detection, severity, impact chain with projected ETA, alert dedupe key, stale check.

### Added (continued)

- `no-eta` state: unknown blocker ETA is no longer Watch. It never alerts, has its own counter, and names the issue to fix (`missingEtaKey`).
- Retrying Jira client (`src/jira`): 429 and 5xx backoff with jitter and `Retry-After`, request and time budgets, typed errors, offset and token pagination, safe path builder, Forge adapter.
- Storage layer (`src/storage`): schema, repositories (settings, edges, snapshots, slips, alerts, meta), idempotent alert claim, and an in-memory fake that enforces Forge limits.
- Cooldown scheduling helper and carry-over list builder (`src/alerts`).
- `docs/VERIFIED.md`.

- A dependent without an ETA, whose blocker has one, is also `no-eta` (names the dependent). Both sides unknown stays `none`.

### Added (live spike, December 2026)

- Mapper from Jira REST issue JSON to engine facts, with sprint instants converted to the site time zone; link direction for issue payloads and link events.
- Event planner and trigger handler: relevant-field filter, watched-project filter, coalescing of rapid edits, queue push.
- Watch-scoped search: queries never leave the projects chosen in settings.
- `@forge/kvs` adapter, verified against real entities with a 24-check self-test.
- Entity schema synced into `manifest.yml` by `scripts/sync-entities.mjs`, with a drift test.

### Added (queue consumer)

- TeamResolver interface, Jira fallback resolver and composite resolver with Teamwork Graph cache and fallback.
- Analysis service (`src/analysis`): neighbourhood loader, analysis with slip detection and change reporting, field discovery.
- Queue consumer with per-issue lock, busy requeue and contained alert-stage failures. Trigger and consumer modules are wired in the manifest.

### Added (alerts)

- Alert policy (severity filter, accepted risk, cooldown, baseline rule), ADF comment composer, and the outbox (written before the edges, grouped per dependent, backoff retries through the queue).
- Cooldown carry-over: held changes, one delayed re-evaluation per dependent, "Also changed since last alert".
- Daily recompute (watched projects only, batches, checkpoint and resume, housekeeping, safety net) and a stale flag on edges.

### Added (UI)

- Services shared by the pages and Rovo: panel, dashboard, settings, actions. Resolvers for the three UI Kit pages (issue panel, global dashboard, admin settings) with a user-then-app access fallback.
- Teamwork Graph team resolver (curated queries only), enabled after the settings connection check; cache for triggers.

### Changed

- Alert cooldown now records suppressed changes and lists them as "Also changed since last alert" in the next alert. The hourly digest trigger was removed.
- Cooldown re-evaluation now uses a delayed queue event (max 15 minutes per hop). The daily recompute is only the safety net.
- Locks, scheduling markers and caches store their own expiry (Forge TTL is lazy). Watched projects default to none.
- Jira client treats an empty 2xx body as success (POST /issueLink).
- Demo data: resumable seeder, Simulate slip (S3, S4), Rewind and Reset, a Demo tab in settings, and a `scripts/seed` fallback that uses an API token.
- Rovo agent "Slipstream" with three read-only actions (dependency risk, at-risk list, impact chain), exposed as MCP tools; `app.rovo` metadata.
- Watch items shown in amber with an explanation in the panel and dashboard.
- Removed all spike code, triggers and the webtrigger; spike data deleted from the dev site.
- Severity styling: Critical bold red, High light red, Watch amber.
- README rewritten (what it does, setup, scopes with reasons, alerts, Rovo, MCP, bonus mapping, demo walkthrough, limits); `docs/ARCHITECTURE.md`, `docs/TWG_SETUP.md`, `docs/TESTING.md`, `docs/SUBMISSION.md`, `docs/VIDEO_SCRIPT.md`.
- Dropped the unused `read:graph:issue:jira` scope.
- "Who to talk to" for every blocker in the issue panel, alert comments and Rovo answers: Teamwork Graph team members (via `atlassianTeamMembers`) when connected, else the assignee or project lead.
- Fixed: the daily recompute failed while pruning (Forge allows 100 rows per query page).
