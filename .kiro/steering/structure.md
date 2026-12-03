# Slipstream: folder layout

```
manifest.yml
src/
  engine/        pure TS, no @forge imports. eta.ts slip.ts severity.ts chain.ts dedupe.ts types.ts
  analysis/      the shared service: load neighbourhood from Jira, evaluate with the engine, store (used by the consumer, the daily job, the demo sync path)
  jira/          Jira REST access (asApp/asUser), pagination, retry, ADF builders, issue -> engine input mapping
  teams/         TeamResolver interface, TwgTeamResolver, JiraFallbackResolver, CompositeTeamResolver, twg queries
  storage/       typed repositories over @forge/kvs and custom entities (edges, snapshots, slips, alerts, settings)
  triggers/      event trigger, queue consumer (analysis), scheduled handlers. Thin: wire engine + jira + storage
  alerts/        alert policy (severity filter, quiet period, dedupe) and comment composer
  resolvers/     @forge/resolver functions called by UI Kit frontends
  frontend/      UI Kit apps: issue-panel/, dashboard/, settings/, shared components
  rovo/          action handlers (get-dependency-risk, list-at-risk-dependencies, get-impact-chain), agent prompt files
  demo/          seed scenario definition, seed/reset/simulate-slip logic
  index.ts       exports every function key named in manifest.yml
tests/
  engine/        unit tests (eta, slip, severity, chain incl. cycles, dedupe)
  teams/         TeamResolver fallback tests with fake TWG responses
  fixtures/      scenario fixtures shared by tests and the demo seed
docs/            ARCHITECTURE.md, TWG_SETUP.md, TESTING.md, VERIFIED.md
.kiro/
  steering/      product.md, tech.md, structure.md
  specs/slipstream/  requirements.md, design.md, tasks.md
README.md
CHANGELOG.md
```

## Dependency rules
- `engine` imports nothing from other folders.
- `triggers`, `resolvers`, `rovo` may import `engine`, `jira`, `teams`, `storage`, `alerts`. They contain wiring, not business rules.
- `frontend` talks to the backend only through `resolvers` (invoke). Shared types come from `src/engine/types.ts` and `src/shared/` DTOs.
- `rovo` handlers and `resolvers` call the same service functions so the panel, agent and MCP never disagree.
