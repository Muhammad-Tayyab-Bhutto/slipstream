# Changelog

All work on Slipstream was done during the Codegeist 2026 submission period (after 27 Oct 2026). The git history is the evidence.

## Unreleased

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

### Changed

- Alert cooldown now records suppressed changes and lists them as "Also changed since last alert" in the next alert. The hourly digest trigger was removed.
- Cooldown re-evaluation now uses a delayed queue event (max 15 minutes per hop). The daily recompute is only the safety net.
