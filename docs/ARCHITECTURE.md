# Architecture

Slipstream is one Forge app (TypeScript, UI Kit, runtime `nodejs24.x`). Everything runs on Forge. There are no external services and no outbound network calls.

```mermaid
flowchart LR
  subgraph Jira
    E1[issue updated: due date, sprint, version, status]
    E2[issue link created / deleted, issue deleted]
    S1[scheduled: daily recompute]
  end
  E1 & E2 --> T[trigger handler: filter, coalesce]
  T --> Q[(queue: analyze)]
  S1 -->|batches with a cursor| Q
  Q --> C[consumer: analyse one issue]
  C --> ENG[engine: ETA, slip, severity, chain, dedupe. Pure TS]
  C --> TR[teams: cache, then Jira fallback]
  C --> OB[(outbox: alert rows)]
  OB --> AL[alerts: grouped comment with mentions] --> J[Jira REST]
  C --> ST[(storage: edges, snapshots, slips, settings)]
  UI[UI Kit: issue panel, dashboard, settings] --> RES[resolvers]
  ROVO[rovo:agent and 3 actions] --> SVC[services]
  MCP[rovo:mcp: same 3 actions] --> SVC
  RES --> SVC
  SVC --> ENG & ST & J
  RES --> TWG[Teamwork Graph as the user] --> ST
  DEMO[Demo tab] --> RES
  RES -->|load / reset| Q
```

## Layers

| Folder         | Role                                                                                                                                                                                | Forge imports                   |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| `src/engine`   | ETA resolution, slip detection, severity, impact chain with projected ETA, alert dedupe key.                                                                                        | None (pure)                     |
| `src/jira`     | REST client: retry with backoff and `Retry-After`, request and time budgets, typed errors, pagination, safe path builder, user-to-app fallback.                                     | `forge.ts` only                 |
| `src/storage`  | Repositories over a storage port: settings, edges, snapshots, slips, alerts (outbox and log), meta (locks, markers, caches, demo state).                                            | `forge.ts` only                 |
| `src/teams`    | Team resolution: Teamwork Graph (team and members), then the Jira Team field, then the project team label, then the project itself. `contacts.ts` builds the "who to talk to" list. | `forge.ts` only                 |
| `src/analysis` | Loads an issue's neighbourhood (3 levels, at most 80 items), evaluates it, and stores edges and snapshots.                                                                          | None                            |
| `src/alerts`   | Alert policy, cooldown, carry-over list, ADF comment builder, outbox drain.                                                                                                         | None                            |
| `src/triggers` | Event handler (filter, coalesce, queue), consumer, daily recompute. `wire.ts` connects them to Forge.                                                                               | `forge.ts`, `wire.ts`           |
| `src/services` | Panel, dashboard, settings and actions. Shared by the resolvers and Rovo.                                                                                                           | `wire.ts` only                  |
| `src/rovo`     | The three Rovo actions: input validation and output shaping.                                                                                                                        | via `wire.ts`                   |
| `src/demo`     | Demo scenario, resumable seeder, slip, rewind and reset, queue runner.                                                                                                              | `wire.ts` only                  |
| `src/frontend` | Three UI Kit pages.                                                                                                                                                                 | `@forge/react`, `@forge/bridge` |

The resolvers, triggers and Rovo actions are thin wrappers over the same service functions, so the panel, the dashboard, the agent and MCP always agree.

## Flow of one slip

1. Jira sends `avi:jira:updated:issue`. The manifest filter passes only changes to the due date, status, fix versions or custom fields (such as Sprint), and `ignoreSelf` drops the app's own writes.
2. The handler checks the project is watched, then pushes one analysis per issue to the queue with a 20 s delay. Further edits inside that window are coalesced.
3. The consumer takes a per-issue lock, reads the issue and its neighbourhood, and runs the engine. It compares the result with the stored snapshot to detect a slip.
4. Before storing anything, it writes an outbox row for each change that should alert (dedupe key: blocker, dependent, blocker ETA, severity).
5. It stores the edges and the snapshot, then drains the outbox. The drain posts one grouped comment per dependent. It @mentions the assignee and the blocker's owner, names the blocking team, and adds up to 3 cached Teamwork Graph members (or the project lead when the blocker is unassigned). A failed post is retried after 30 s, 2 min, 10 min, 30 min and 2 h.
6. If the dependent is in its cooldown, the change is held, and one delayed event re-evaluates it when the cooldown ends.
7. The daily recompute re-analyses watched projects in batches. It is a safety net for lost events, and it also marks stale blockers.

The demo's **Simulate slip** runs steps 3 to 5 inside the resolver call, so it never waits for event delivery. A later duplicate event finds an unchanged snapshot and does nothing.

## Storage

Forge custom entities, with indexes as declared in `manifest.yml` (generated from `src/storage/schema.ts`; a test checks they match):

| Entity     | Key                     | Used for                                                                                                                                       |
| ---------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `edge`     | `blockerId:dependentId` | Current risk of each dependency, plus the last slip, accepted risk and stale flag. Indexed by severity, blocker, dependent, project and stale. |
| `snapshot` | issue id                | The last seen ETA and planning fields, for slip detection.                                                                                     |
| `slip`     | issue and time          | Slip history for the 14-day timeline and the "slipped this week" counter.                                                                      |
| `alert`    | dedupe key              | The outbox (`queued`), the claim (`pending`) and the log (`sent`, `suppressed:*`, `failed`, `resolved`).                                       |

Key-value entries hold the settings, field ids, locks, coalescing markers, re-evaluation markers, team caches, the Teamwork Graph status and the demo state. Forge TTL is lazy (verified live), so every expiring entry stores its own expiry, which is checked on read.

## Limits and how they are handled

| Limit               | Value                                          | Handling                                                                                  |
| ------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Resolver invocation | 25 s                                           | Jira budget of 20 s per call. Demo load and reset run in the queue.                       |
| Queue consumer      | 120 s (set in manifest)                        | Jira budget of 90 s. The demo load runs in 70 s slices that re-queue themselves.          |
| Scheduled trigger   | 900 s                                          | Daily recompute with a cursor, continued through the queue.                               |
| Event delay         | up to 15 min per push                          | Longer cooldowns re-schedule in steps.                                                    |
| Trigger delivery    | usually 1 to 2 s (measured), sometimes minutes | The panel and dashboard read live. The demo does not depend on delivery.                  |
| KVS batch           | 25 items                                       | All batch operations are chunked.                                                         |
| Storage value       | 240 KiB                                        | Records are small, flat rows.                                                             |
| Teamwork Graph      | user context only                              | Used only in user-initiated calls. Teams and members are cached 24 h for background jobs. |
| Rovo action payload | 5 MB                                           | Rows are capped at 15, 20 or 30 per answer.                                               |
| Jira rate limits    | 429                                            | Retry with jitter and `Retry-After`. The consumer re-queues with the given delay.         |

## Security and privacy

- Reads in the UI and Rovo run as the user when possible, so Jira's own permissions apply. If the user's access is unavailable, the app's access is used, and the UI says so.
- Rovo inputs are validated (issue and project key patterns, severities, limits) and never used for authorisation.
- Jira paths are built with an encoding template, and only `/rest/api` and `/rest/agile` paths are allowed.
- Logs contain outcomes and counts only: no names, emails, account ids, summaries or comment text.
- The demo deletes only projects that carry Slipstream's marker property. A key collision with an unmarked project aborts before anything changes.
