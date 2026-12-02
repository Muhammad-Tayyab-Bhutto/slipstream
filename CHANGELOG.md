# Changelog

All work on Slipstream was done during the Codegeist 2026 submission period (after 27 Oct 2026). The git history is the evidence.

## Unreleased

### Added

- Spec: requirements, design and tasks under `.kiro/specs/slipstream/`; steering files under `.kiro/steering/`.
- Project scaffold: TypeScript (strict), Vitest, ESLint, Prettier, pinned Forge packages.
- Engine (pure TypeScript): ETA resolution, slip detection, severity, impact chain with projected ETA, alert dedupe key, stale check.

### Changed

- Alert cooldown now records suppressed changes and lists them as "Also changed since last alert" in the next alert. The hourly digest trigger was removed.
