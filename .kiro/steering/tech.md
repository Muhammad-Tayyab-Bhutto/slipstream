# Slipstream: tech rules

## Stack
- Atlassian Forge, runtime `nodejs24.x` (arm64), TypeScript (strict).
- UI: Forge UI Kit (`@forge/react`) only. Custom UI needs the user's explicit approval first.
- Libraries: `@forge/api`, `@forge/bridge`, `@forge/resolver`, `@forge/kvs` (Forge storage), `@forge/events` (queue).
- Tests: Vitest. Lint: ESLint + Prettier. Package manager: npm.

## Check docs before using an API (mandatory)
Forge changes often. Before writing a manifest entry, scope, event name, API call or function signature, read the current page on developer.atlassian.com. Never rely on memory. If a doc conflicts with the task prompt, follow the doc and tell the user. Record each verified item, with its URL, in `docs/VERIFIED.md`.

## Deterministic first, AI second
- `src/engine` is pure TypeScript: no `@forge/*` imports, no I/O, no `Date.now()` (take `now` as a parameter). It covers ETA resolution, slip detection, severity, impact chain and the dedupe key.
- LLM/Rovo code lives in `src/rovo` and only receives engine output as input. Rovo actions return engine JSON and never call an LLM.
- Backend code cannot call Rovo. The panel's "Explain risk" shows a deterministic explanation and offers `rovo.open()` from `@forge/bridge` as an optional extra.

## Forge constraints to design around
- Teamwork Graph runs only as the current user (`api.asUser().requestTeamworkGraph`). It cannot run in product-event triggers or scheduled triggers. Use it in user-initiated paths and cache results in storage.
- New apps use curated queries first, then persisted Cypher queries. Never raw Cypher.
- Product event delivery can lag up to about 3 minutes. The app never promises "within a minute".
- Default function timeout is 25 s (resolvers) or 55 s (triggers, actions). Scheduled triggers and queue consumers can use `timeoutSeconds` up to 900. Batch and checkpoint long work.
- Storage: values up to 240 KiB, custom entities max 20 per app, 7 indexes per entity. Prefer batch operations.
- Retry HTTP 429 and 5xx with exponential backoff and jitter, honouring `Retry-After`.

## Safety and logging
- No secrets in the repo. No external egress.
- Logs contain issue keys and counts only. No names, emails, account IDs, comment bodies or summaries.
- Writes to Jira (comments, demo data) happen only on the paths the spec lists. Demo data touches only projects with the `SLIP` key prefix that this app created and recorded.

## Workflow
- Commit small and often, in imperative mood (`engine: resolve ETA from sprint end`).
- Update `.kiro/specs/slipstream/tasks.md` in the same commit that finishes a task.
- Every engine change comes with a unit test. Run `npm test` and `npm run typecheck` before committing.
