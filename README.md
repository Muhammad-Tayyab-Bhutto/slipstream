# Slipstream

When another team's Jira ticket slips, every team it blocks finds out within minutes, along with what is now at risk and who to talk to.

An Atlassian Forge app built for Codegeist 2026. Status: in development (see `.kiro/specs/slipstream/tasks.md`). Screenshots, the installation link and the full setup guide are added during the documentation milestone.

## Design principles

- **Deterministic first, AI second.** Slip detection, link traversal and risk scoring are pure TypeScript with unit tests (`src/engine`). Rovo only explains and drafts. Rovo credits are scarce for customers, so nothing in the core path consumes them.
- **Every feature degrades gracefully.** If Teamwork Graph scopes are missing, Rovo is off, or a linked issue is not visible, the app shows a fallback instead of a blank panel.
- **Forge-hosted only.** No external services and no secrets in the repository.

## Alert cooldown

Each blocked issue has a cooldown (default 15 minutes, set in Settings). While it runs, Slipstream does not post another comment on that issue. It records each suppressed change in Forge storage instead. The next alert posted on that issue after the cooldown includes a short "Also changed since last alert" list (up to 5 lines, then "and N more"). If nothing else changes, the daily recompute posts the pending alert, so a suppressed change waits at most one day. There is no digest job. The demo actions skip the cooldown but never the duplicate check.

## Development

```
npm install
npm test           # Vitest
npm run typecheck
npm run lint
```

Node 22.12 or later. Forge CLI 16 is installed globally (`npm i -g @forge/cli`), not as a dependency.
