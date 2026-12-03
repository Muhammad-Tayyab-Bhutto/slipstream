# Slipstream: design

## 0. What the docs say that changes the plan
Read on developer.atlassian.com. "Verified" means I read the page. Items marked **T0** are checked against live behaviour in the first spike (see tasks.md) and logged in `docs/VERIFIED.md`.

| # | Finding (source) | Effect on the design |
|---|---|---|
| 1 | Trigger events "may take up to 3 minutes to reach your app" ([trigger](https://developer.atlassian.com/platform/forge/manifest-reference/modules/trigger/)). | The pitch says "within a minute". Alerts will arrive within a few minutes. The issue panel and dashboard compute from live Jira data on open, so they are instantly current. README and video say "within minutes" (approved). Community reports (ECO-1848) show ~6 min at peak. **Demo path never waits on delivery**: "Simulate slip" updates the issue and runs the engine synchronously in the same resolver (section 6b). |
| 2 | Teamwork Graph "always run[s] as the current user; Forge apps can't call the Teamwork Graph API as the app" ([requestTeamworkGraph](https://developer.atlassian.com/platform/forge/apis-reference/ui-api-bridge/requestTeamworkGraph/)). | TWG cannot run in event or scheduled triggers. TWG is used in user-initiated paths (panel, dashboard, settings, Rovo action) and results are cached in storage. Background paths use cache, then the Jira fallback. This is the main reason `TeamResolver` exists. |
| 3 | Persisted Cypher: registered by an app contributor through TWG Labs or `POST /gateway/api/twg/cypher-queries`, ~1 minute to propagate, key is a UUID stored in app config, immutable ([persisted queries](https://developer.atlassian.com/platform/teamwork-graph/persisted-cypher-queries/)). Community reports 502 on registration and browser-session-only registration. | The core path uses curated queries only (`atlassianUserInTeams`, `atlassianTeamMembers`, `atlassianUserAssignedJiraWorkItems`), which need no registration. One persisted query (team open work) is an optional enhancement behind a config key. Judges never need to register anything. |
| 4 | **Curated catalog confirmed by the docs**: `atlassianUserInTeams(userId: ID!)` and `atlassianTeamMembers(teamAri: ID!)` are both in the current table, with `atlassianUserAssignedJiraWorkItems(userId)`. Live schema introspection is still a T0 step before code depends on field names. | Names unchanged. |
| 4b | Curated queries cap `first` at 25 ([curated queries](https://developer.atlassian.com/platform/teamwork-graph/curated-queries/)). No curated query returns a team lead. | Team lead comes from TWG only if the schema exposes it on `AtlassianTeam` (T0 introspection). Otherwise owner = assignee, else Jira project lead. |
| 5 | Missing TWG scopes return empty results, not errors ([call the API](https://developer.atlassian.com/platform/teamwork-graph/call-the-teamwork-graph-api/)). Scopes are per object type (`read:graph:user:atlassian`, `read:graph:team:atlassian`, `read:graph:issue:jira`, `read:graph:page:confluence`). | Resolver treats "no rows" as `degraded` unless a probe proves scopes work. Settings runs a probe (`echo`, then `atlassianUserInTeams` for the current user). |
| 6 | `jira:issuePanel` shows via a button; only users who can edit the issue see it; admins can "Show for all work items" ([issuePanel](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-issue-panel/)). | "Panel on every issue" is not automatic on install. The README and TESTING.md include the one-time step (open any issue, click the Slipstream button, admin picks "Show for all work items"). Dashboard does not depend on it. |
| 7 | `jira:globalPage` allows one per app; `jira:adminPage` subpages work only with Custom UI ([global page](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-global-page/), [admin page](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-admin-page/)). | Dashboard = `jira:globalPage` (cross-project, so not a project page). Settings = a single UI Kit `jira:adminPage` with Tabs. Dashboard routes inside the global page, if used, via `view.createHistory()`. |
| 8 | Backend cannot call Rovo; `rovo.open()` and `rovo.isEnabled()` exist in `@forge/bridge` ([rovo bridge](https://developer.atlassian.com/platform/forge/apis-reference/ui-api-bridge/rovo/)). | "Explain risk" = deterministic explanation (always) plus "Ask Slipstream agent" via `rovo.open()` when `isEnabled()`. No backend LLM. Zero credits in the core path. Forge LLM API is out unless you approve. |
| 9 | `rovo:action` inputs are only `string, integer, number, boolean`; inputs come from an LLM and "should never be used for authorization"; `GET` actions are the safe ones ([action](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/)). | `list-at-risk-dependencies` takes flat string/integer inputs. All three actions are GET and read-only. Input validation returns `{ok:false}` instead of throwing. |
| 10 | `rovo:mcp`: max one module, max 50 tools, `app.rovo` required (tag ≤ 8, description ≤ 100, keywords total ≤ 50 chars) from 5 Jan 2027. External exposure is off until an admin enables it under Connected apps; endpoint `https://mcp.atlassian.com/forge/<appId>` ([rovo:mcp](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-mcp/), [manifest](https://developer.atlassian.com/platform/forge/manifest-reference/)). | Matches the prompt. Added to manifest on day 10 as planned. |
| 11 | Scheduled triggers: `fiveMinute/hour/day/week`, max 5 per app, no user context, no retry on error, duplicate invocations possible, `timeoutSeconds` up to 900 ([scheduled trigger](https://developer.atlassian.com/platform/forge/manifest-reference/modules/scheduled-trigger/)). | One daily recompute trigger (idempotent). No hourly trigger. Progress checkpointed in storage. |
| 12 | Trigger `filter` supports `ignoreSelf` and `expression`; changelog items give `from/to` and `fromString/toString` for status, fixVersions, duedate ([events](https://developer.atlassian.com/platform/forge/events-reference/jira/)). Link events: `avi:jira:created:issuelink`, `avi:jira:deleted:issuelink` with `sourceIssueId`, `destinationIssueId`, `issueLinkType`. | Field filtering is done in code (reliable) and optionally also in the manifest `expression` once T0 confirms syntax. `ignoreSelf` probably covers only `asApp` writes (a community thread on avoiding loops works around it by writing `asApp`; I could not open it to confirm). Our asUser writes are therefore treated as non-self events and must be safe either way. Link changes may not emit `avi:jira:updated:issue`, so the link events are subscribed explicitly (they exist in the docs) and the daily recompute is the safety net. Sprint events are not used. A reported `COMPLEXITY: Expression is too complex` deploy error means the filter expression must stay trivial; field filtering stays in code. The payload has `timestamp` and an optional `webhookTraceValue` (sent as `X-Atlassian-Webhook-Trace`), useful for correlating our own writes. |
| 13 | Async events: `Queue.push` with `delayInSeconds` (up to 15 min), consumer up to 900 s, 50 events per push ([async events](https://developer.atlassian.com/platform/forge/runtime-reference/async-events-api/)). | Used for debounce and to keep the trigger handler fast. |
| 14 | Storage: values ≤ 240 KiB; 20 entities, 7 indexes each; named indexes have `partition` and one `range` attribute; indexing runs on deploy and blocks installs until ACTIVE ([custom entities](https://developer.atlassian.com/platform/forge/storage-reference/entities-manifest/), [limits](https://developer.atlassian.com/platform/forge/limits-kvs-ce/)). | Entity set below. Entity and index deletion is not allowed after deploy, so the schema is finalized on day 3 before any shared deployment. |
| 15 | The Jira Team field value is `{id, name, ...}`; the field key differs per site ([Team field](https://developer.atlassian.com/platform/teams/components/team-field-in-jira-rest-api/)). | Fallback tier 2 finds the field by schema `com.atlassian.teams:rm-teams-custom-field-team` through `GET /rest/api/3/field`, cached in settings. T0: confirm Team field ID equals the TWG team ARI suffix. |
| 16 | Current packages: `@forge/cli 16.0.0`, `@forge/react 12.6.0`, `@forge/api 8.5.1`, `@forge/bridge 7.4.0`, `@forge/kvs 2.1.3`, `@forge/resolver 2.0.2` (npm). Runtime `nodejs24.x` recommended. | Pinned in package.json. |

**Not yet verified (T0)**: Jira REST details for sprint objects and fields (sprint endDate in `GET /rest/api/3/issue`, `POST /rest/api/3/search/jql` pagination, Agile endpoints and granular scope names), ADF mention node format, whether Forge offers a notification API better than an @mention comment (I found none in the docs I read), project/sprint/version creation permissions for the demo seed, UI Kit component availability (DynamicTable, Lozenge, Tabs, Select, Modal, Toggle, charts), `ignoreSelf` behaviour, changelog `field` names for Sprint and Link.

## 1. Architecture

```mermaid
flowchart LR
  subgraph Jira
    E1[avi:jira:updated:issue]
    E2[avi:jira:created/deleted:issuelink]
    E3[avi:jira:deleted:issue]
    S1[scheduled: daily recompute]
  end
  E1 & E2 & E3 --> T[trigger handler: filter fields, coalesce, push to queue]
  T --> Q[(queue: analyze, delay 20s)]
  S1 -->|batches + cursor| Q
  Q --> C[consumer: analyze issue]
  C --> J[jira/ REST client asApp, retry, pagination]
  C --> ENG[engine/ pure TS: ETA, slip, severity, chain, dedupe]
  C --> TR[teams/ TeamResolver: cache then Jira fallback]
  ENG --> ST[(storage: edges, snapshots, slips, alerts, settings, team cache)]
  C --> AL[alerts/ policy + comment composer] --> J
  S2 --> AL
  UI[UI Kit: issue panel, dashboard, settings] --> RES[resolvers/]
  RES --> ENG & ST & J
  RES --> TWG[TwgTeamResolver asUser, refresh cache]
  TWG --> ST
  ROVO[rovo:agent + 3 rovo:action] --> SVC[services shared with resolvers]
  MCP[rovo:mcp tools = same 3 actions] --> ROVO
  SVC --> ENG & ST
```

Principle: `triggers/`, `resolvers/` and `rovo/` are thin wrappers over the same service functions, so the panel, the agent and MCP always agree.

## 2. Modules and functions

| Module | Key | Function / resource | Notes |
|---|---|---|---|
| `trigger` | `slip-events` | `onJiraEvent` | events: `avi:jira:updated:issue`, `avi:jira:deleted:issue`, `avi:jira:created:issuelink`, `avi:jira:deleted:issuelink` |
| `consumer` | `analyze-consumer` | `analyzeConsumer` (timeout 120 s) | queue `analyze` |
| `scheduledTrigger` | `daily-recompute` | `dailyRecompute` (timeout 900 s) | `interval: day` |
| `jira:issuePanel` | `dependency-risk-panel` | resource `panel` + resolver | UI Kit (`render: native`) |
| `jira:globalPage` | `slipstream-dashboard` | resource `dashboard` + resolver | UI Kit |
| `jira:adminPage` | `slipstream-settings` | resource `settings` + resolver | UI Kit, single page with tabs |
| `rovo:agent` | `slipstream-agent` | prompt resource | 3 actions |
| `action` | `get-dependency-risk`, `list-at-risk-dependencies`, `get-impact-chain` | `rovoGetDependencyRisk`, `rovoListAtRisk`, `rovoGetImpactChain` | verb GET |
| `rovo:mcp` | `slipstream-mcp` | tools = the 3 actions | day 10 |
| `function` | `resolver` | `index.resolver` | `@forge/resolver` definitions |

## 3. Manifest skeleton
Names and shapes follow the pages listed in section 0. `app.id` is filled by `forge register`. Scopes are the proposed minimum; T0 finalizes granular scope names.

```yaml
modules:
  trigger:
    - key: slip-events
      function: onJiraEvent
      events:
        - avi:jira:updated:issue
        - avi:jira:deleted:issue
        - avi:jira:created:issuelink
        - avi:jira:deleted:issuelink
  consumer:
    - key: analyze-consumer
      queue: analyze
      function: analyzeConsumer
  scheduledTrigger:
    - key: daily-recompute
      function: dailyRecompute
      interval: day
  jira:issuePanel:
    - key: dependency-risk-panel
      title: Dependency risk
      icon: resource:static;icons/panel.svg   # T0: confirm icon syntax
      resource: panel
      render: native
      resolver:
        function: resolver
  jira:globalPage:
    - key: slipstream-dashboard
      title: Slipstream dashboard
      resource: dashboard
      render: native
      resolver:
        function: resolver
  jira:adminPage:
    - key: slipstream-settings
      title: Slipstream settings
      resource: settings
      render: native
      resolver:
        function: resolver
  rovo:agent:
    - key: slipstream-agent
      name: Slipstream
      description: Explains cross-team dependency risk, impact chains and release risk.
      prompt: resource:agent;prompts/slipstream.md
      conversationStarters:
        - What's at risk for release 4.2?
        - Which teams are blocking Payments?
        - Draft a message to the Platform lead about SLIPPLAT-12
      actions:
        - get-dependency-risk
        - list-at-risk-dependencies
        - get-impact-chain
  action:
    - key: get-dependency-risk
      name: Get dependency risk
      function: rovoGetDependencyRisk
      actionVerb: GET
      description: Returns blockers and dependents of one Jira issue with ETA, team, owner and severity.
      inputs:
        issueKey: { title: Issue key, type: string, required: true, description: "Jira issue key, for example SLIPPAY-12" }
    - key: list-at-risk-dependencies
      name: List at-risk dependencies
      function: rovoListAtRisk
      actionVerb: GET
      description: Lists at-risk cross-team dependencies, optionally filtered.
      inputs:
        project:  { title: Project key, type: string,  required: false, description: "Only edges involving this project" }
        team:     { title: Team name,   type: string,  required: false, description: "Blocking or blocked team name" }
        severity: { title: Severity,    type: string,  required: false, description: "critical, high, watch or no-eta" }
        release:  { title: Release,     type: string,  required: false, description: "Release (fixVersion) name, for example 4.2" }
        limit:    { title: Limit,       type: integer, required: false, description: "Maximum rows, default 20, maximum 50" }
    - key: get-impact-chain
      name: Get impact chain
      function: rovoGetImpactChain
      actionVerb: GET
      description: Returns downstream issues and teams affected if a blocker slips, to depth 3.
      inputs:
        issueKey: { title: Issue key, type: string, required: true, description: "Jira issue key of the blocker" }
  rovo:mcp:
    - key: slipstream-mcp
      name: Slipstream
      tools: [get-dependency-risk, list-at-risk-dependencies, get-impact-chain]
  function:
    - { key: resolver,       handler: index.resolver }
    - { key: onJiraEvent,    handler: index.onJiraEvent }
    - { key: analyzeConsumer, handler: index.analyzeConsumer, timeoutSeconds: 120 }
    - { key: dailyRecompute, handler: index.dailyRecompute, timeoutSeconds: 900 }
    - { key: rovoGetDependencyRisk, handler: index.rovoGetDependencyRisk }
    - { key: rovoListAtRisk,        handler: index.rovoListAtRisk }
    - { key: rovoGetImpactChain,    handler: index.rovoGetImpactChain }
resources:
  - { key: panel,     path: src/frontend/issue-panel/index.tsx }
  - { key: dashboard, path: src/frontend/dashboard/index.tsx }
  - { key: settings,  path: src/frontend/settings/index.tsx }
  - { key: agent,     path: src/rovo/resources }
permissions:
  scopes:
    - storage:app
    - read:jira-work
    - write:jira-work            # comments, demo seed
    - read:jira-user
    - manage:jira-project        # demo seed only (asUser, admin): create projects and versions
    - read:board-scope:jira-software  # demo seed: find a project's board (also needs read:project:jira)
    - read:project:jira               # demo seed: board lookup
    - write:sprint:jira-software      # demo seed: create sprints and move issues
    - read:graph:user:atlassian
    - read:graph:team:atlassian
    - read:graph:issue:jira
    # F9 only: read:graph:page:confluence
app:
  runtime: { name: nodejs24.x, memoryMB: 512, architecture: arm64 }
  rovo:
    tag: slipstrm            # 8 chars max
    description: Cross-team Jira dependency slips, risk and owners.   # < 100 chars
    keywords: [dependency, slip, risk, release]                       # combined < 50 chars
  storage:
    entities: [ ... see section 4 ... ]
```

Scope hygiene (approved): `manage:jira-project` and the sprint write scopes are kept for the in-app seed. The README lists every scope with its reason, and `scripts/seed` is the fallback.

## 4. Data model (Forge storage)

Custom entities (queryable, indexed). Keys follow `^[a-zA-Z0-9:._\s-#]+$`.

| Entity | Key | Attributes | Indexes |
|---|---|---|---|
| `edge` | `{blockerId}:{dependentId}` | blockerKey, dependentKey, blockerId, dependentId, blockerProject, dependentProject, blockerTeam, dependentTeam, teamSource, severity (string), severityRank (int), blockerEta, dependentEta, release, restricted (bool), acceptedEta, lastSlipAt (int), evaluatedAt (int), crossTeam (bool), projectedVia, missingEtaKey, reason | `by-severity` (partition `crossTeam`, range `severityRank`), `by-blocker` (range `blockerId`), `by-dependent` (range `dependentId`), `by-project` (partition `blockerProject`, range `severityRank`), `by-dependent-project` (partition `dependentProject`, range `severityRank`) |
| `snapshot` | `{issueId}` | key, project, eta, etaSource, statusCategory, sprintIds (any), versionIds (any), updatedAt, teamId, teamName, teamSource, checkedAt | `by-project` (partition `project`) |
| `slip` | `{issueId}:{toEta|unknown}:{kind}:{at}` | issueId, issueKey, kind, fields (any), fromEta, toEta, maxSeverity, severityRank (int), affectedCount (int), at (int, epoch s), bucket (const "all") | `by-time` (partition `bucket`, range `at`), `by-issue` (partition `issueId`, range `at`) |
| `alert` | dedupe key `{blockerId}:{dependentId}:{eta|unknown}:{severity}` | dependentKey, blockerKey, severity, outcome (`sent`, `failed`, `suppressed:severity`, `suppressed:accepted`, `suppressed:cooldown`), reason, commentId, at, updatedAt, attempts (int), severityRank (int), summary (short text, ≤ 200 chars), included (bool, set when listed in a later comment), bucket (const "all"), dependentId, blockerId | `by-time` (partition `bucket`, range `at`), `by-dependent` (partition `dependentId`, range `at`), `by-outcome` (partition `outcome`, range `at`) |. Outcomes also include `pending` (claimed, not yet posted) and `resolved` (cooldown row whose edge is no longer at risk). Severity rank: none 0, no-eta 1, watch 2, high 3, critical 4.

KVS (simple keys): `settings` (one object, well under 240 KiB), `fieldIds` (sprint and team field IDs), `team-cache:{teamId}` and `user-team:{accountHash}` (TTL timestamps), `scheduled:{issueId}` (coalescing marker), `lock:{issueId}`, `reeval:{dependentId}` (each stores its own expiry; TTL is cleanup only because Forge TTL is lazy), `cursor:daily` (batch checkpoint), `twg:status` (last probe), `demo:state` (created IDs), `accepted:{edgeKey}` is stored on the edge itself.

Sizing: each edge ~600 B. 5,000 edges is ~3 MB across rows; each row is far under 240 KiB. Dashboard reads use index queries with `limit` + cursor, and filter team/release in memory per page. The daily job prunes slips and alerts older than 30 days.

## 5. Engine (pure TypeScript, `src/engine`)

```ts
type EtaSource = 'dueDate' | 'sprint' | 'fixVersion' | 'epic' | 'unknown';
interface IssueFacts {
  id: string; key: string; project: string;
  statusCategory: 'new' | 'indeterminate' | 'done';
  dueDate?: string;                         // YYYY-MM-DD
  sprints: { id: number; state: 'future'|'active'|'closed'; endDate?: string }[];
  fixVersions: { id: string; name: string; releaseDate?: string }[];
  parent?: IssueFacts;                      // one level, epic
  updatedAt: string;
}
resolveEta(facts): { date?: string; source: EtaSource }      // never throws
detectSlip(prev: Snapshot | undefined, next: Snapshot): SlipEvent | undefined
evaluateEdge(blockerProjectedEta, dependent, cfg): { severity; marginDays?; reason }
walkImpactChain(rootId, edges, getFacts, cfg, maxDepth = 3): ChainResult
alertKey(edge, severity, blockerEta): string
```

Rules:
- **ETA order**: `dueDate`, then active sprint end (else earliest future sprint end), then earliest fixVersion `releaseDate`, then parent epic by the same rules (one level, guarded), else unknown. Closed sprints are ignored. Dates are compared as `YYYY-MM-DD` (sprint end timestamps are converted to the site date; T0 checks the timezone offset risk).
- **Dependent release date**: earliest fixVersion `releaseDate` of the dependent, else its epic's.
- **Severity** (applies only when both issues are not done; margin in whole days):
  1. blocker ETA > dependent release date: `critical`.
  2. exactly one side unknown: `no-eta` (own state, rank between none and watch, never alerts, counted in the No ETA counter). Blocker (projected) ETA unknown and dependent ETA known: `missingEtaKey` is the blocker, or the upstream issue whose missing ETA makes the projection unknown. Dependent ETA unknown and blocker ETA known: `missingEtaKey` is the dependent. Both unknown: `none`.
  3. blocker ETA > dependent ETA: `high`.
  4. 0 ≤ dependentEta − blockerEta < N: `watch`.
  5. otherwise `none`. Rule 1 (critical) still applies when the dependent has no ETA but the blocker passes its release date.
  Only `watch`, `high` and `critical` count as risk (`isAtRisk`). Chain `affected` and `affectedTeams` use only those; `no-eta` nodes are reported separately in `noEta`.
- **Slip kinds**: `later` (new ETA strictly after old), `punt` (sprint or version removed and ETA became later or unknown), `regress` (status category went from `indeterminate` or `done` to `new`).
- **Impact chain** (approved): BFS from the root over blocker-to-dependent edges, depth ≤ 3, `visited` set (cycles terminate and set `cycleDetected`). Each hop uses the **projected ETA** of its blocker, `max(own ETA, projected ETA of the upstream blocker)`. Unknown upstream propagates as unknown (hop becomes `no-eta` if it has an ETA). Each node also carries `projectedVia` (the key of the upstream issue that sets its projected ETA, absent when its own ETA is the later one) so the UI can show "projected ETA (via SLIPPLAT-1)". Output: nodes with depth, path, severity, team, projectedVia; plus the distinct affected teams. **[DECISION: projection]** This is my interpretation of "a slip propagates". It makes the PLAT → PAY → MOB demo meaningful and is easy to test.
- **Team crossing**: an edge is cross-team when resolved team IDs differ (or names, when IDs are absent). With no team on either side, different projects count as different teams.
- **Link direction**: settings store `{ typeName, blockerSide: 'outward' | 'inward' }`. For "Blocks", an `outwardIssue` entry means the current issue blocks the linked one.
- **Dedupe**: `alertKey = blockerId:dependentId:{blockerEta|unknown}:{severity}`. A repeated key means no new alert. Accepting a risk stores the blocker ETA on the edge; any other ETA clears it.

## 6. Pipeline details
**Trigger handler** (`onJiraEvent`, target < 1 s): filter changelog fields (`duedate`, `fixVersions`, `status`, Sprint field, Link entries, with names confirmed in T0) → `scheduleOnce(issueId)`: the first event for an issue sets a marker and pushes `{ type: 'analyze-issue', issueId }` with `delayInSeconds: 20`; later events inside the window push nothing; the consumer clears the marker when it starts, so edits made while it runs schedule a fresh analysis. Link events push `{ type: 'link-created' | 'link-deleted', edge }` (3 s delay; the source issue of a Blocks link is the blocker); deletes push `{ type: 'issue-deleted' }`. The trigger never calls Jira. Sprint is recognised by the discovered field id, else by `field: "Sprint"`. The updated-issue trigger module uses `ignoreSelf` and the expression `event.changelog != null && event.changelog.items.some(i => i.fieldId == 'duedate' || i.fieldId == 'status' || i.fieldId == 'fixVersions' || i.fieldtype == 'custom')` (the `custom` clause lets the sprint field through without hard-coding its id; the handler narrows it).
**Consumer** (`analyzeConsumer`): drop if token is stale → load issue and links (batched `POST /rest/api/3/search/jql` for linked issues, parent fetch in the same batch) → build facts → TeamResolver (cache then fallback) → `resolveEta` → compare with stored snapshot → `detectSlip` → recompute outgoing edges (and incoming edges, to keep the "blocked by" side current) → walk chain → persist in transaction batches (≤ 25 ops) → alert policy → post comments → write alert log.
**Self-loop control**: the app never writes fields that trigger analysis. Comments do not emit `avi:jira:updated:issue` events (T0 confirms), and the consumer drops events whose actor is the app.
**Daily recompute**: list issues with configured links in watched projects using JQL (`issueFunction`-free: `issueLinkType in (...)`, T0 confirms JQL), page 50 at a time, push batches of 25 issue IDs to `analyze` with concurrency key; checkpoint `cursor:daily`; stale detection compares `updatedAt` to now; prune old rows.
**Alert policy** (`alerts/`, pure): input slip + edge before/after + settings + last sent time for the dependent + pending cooldown rows → `send(withCarryOver) | suppress(reason)`. `no-eta` and `none` never send. `bypassCooldown` skips only the cooldown, never dedupe.

**Cooldown re-evaluation (primary path)**: when a change is suppressed by cooldown, the consumer stores a `suppressed:cooldown` row (with `summary`) and, unless one is already pending, pushes `{ type: 'reevaluate-dependent', dependentId }` to the `analyze` queue with `delayInSeconds = min(remainingCooldown + 5 s, 900)`. Verified in the async events docs: delays up to 15 minutes, so the default 15 minute cooldown fits in one hop, and longer cooldowns re-push in steps. A `reeval:{dependentId}` key (TTL = delay + 1 h) marks the pending event. When it fires the consumer re-reads Jira, recomputes the dependent's edges, and for each edge still at risk with an unsent key posts one comment with the "Also changed since last alert" list (cap 5 lines plus "and N more"), marks rows `included`, and clears the marker. Edges no longer at risk mark their rows `resolved`. If the cooldown has not ended yet, it re-pushes for the remainder. **The daily recompute is only the safety net**: it handles at-risk edges with suppressed rows, an ended cooldown and no pending marker (a lost event). There is no digest job.
**Comment format**: ADF panel with heading "Slipstream: dependency at risk", a table of old/new ETA, severity text and emoji, blocker link, owner mention, and a footer line "Posted by Slipstream. Change alert settings in Apps > Slipstream". The "Notify blocker owner" comment uses the same builder with different wording.
**6b. Synchronous demo path**: `analyzeIssue(issueId, { mode: 'sync', bypassCooldown: true })` is the same service function the queue consumer calls. `simulateSlip` resolver: check site-admin, move the issue (Agile `POST /sprint/{id}/issue`) as the user, call `analyzeIssue` (loads about 6 issues, well under the 25 s resolver limit, with a request budget), post comments, return `{ slip, edges, alerts }`, and the UI re-renders from it. When the delayed event arrives, the consumer compares against the already-updated snapshot, finds no slip, and the alert key already exists, so nothing is duplicated. A best-effort `lock:{issueId}` key stops a concurrent consumer from racing the sync path. Seeding is the opposite case (too long for 25 s): it runs in a queue consumer with progress in `demo:state`, then analyses synchronously at the end.

**Rate limit and retry**: `jira/http.ts` wraps `requestJira` with retry on 429/5xx (max 4 attempts, `Retry-After` else 500 ms × 2^n + jitter) and a per-invocation request budget.
**Permissions**: background work uses `asApp()`. If the app user cannot browse a project, edges to its issues are `restricted`. Panel actions that post comments use `asUser()` where the user clicked (so the comment is attributed to them and permission-checked); alerts use `asApp()`.

## 7. TeamResolver

```ts
interface TeamResolver {
  readonly source: 'twg' | 'jira-field' | 'project';
  isAvailable(ctx: ResolveContext): Promise<boolean>;
  resolve(issue: IssueRef, ctx: ResolveContext): Promise<TeamResult>;
}
interface TeamResult {
  team?: { id?: string; name: string; source: Source };
  owner?: { accountId?: string; role: 'assignee' | 'lead' | 'project-lead' };
  members?: { accountId: string }[];          // TWG only
  degraded: boolean; reason?: 'no-user-context' | 'no-scope-or-empty' | 'error' | 'not-found';
}
```
- `TwgTeamResolver`: requires `ctx.asUser`. Steps: (1) assignee ARI `ari:cloud:identity::user/{accountId}` → `atlassianUserInTeams(userId, first: 25)`; choose the team by rule: the team whose ID equals the issue's Team field if present, else the most recently updated (curated order). (2) `atlassianTeamMembers(teamAri)` for members. (3) optional persisted query `teamOpenWork` when `settings.twg.teamOpenWorkQueryKey` is set; otherwise intersect `atlassianUserAssignedJiraWorkItems` for up to 5 members with the affected dependents. All calls: `first ≤ 25`, `errors[]` inspected, empty result = degraded `no-scope-or-empty`, `QUERY_NOT_FOUND` = retry once after 60 s then degrade.
- `JiraFallbackResolver`: Team field (ID, name) → project label from settings → project key. Owner = assignee, else project lead.
- `CompositeTeamResolver([Twg, JiraFallback], cache)`: tries in order, writes TWG success to `team-cache`, reads the cache when `isAvailable` is false, never throws.
- Tests inject a fake `requestTeamworkGraph` returning: ok, empty, GraphQL errors, thrown error, partial data.

### TWG setup (curated, no registration needed)
```graphql
query slip_userTeams($userId: ID!) {
  atlassianUserInTeams(userId: $userId, first: 25) {
    edges { node { ... on AtlassianTeam { id displayName } } }
  }
}
query slip_teamMembers($teamAri: ID!) {
  atlassianTeamMembers(teamAri: $teamAri, first: 25) {
    edges { node { ... on AtlassianUser { id name } } }   # T0: exact fields via schema introspection
  }
}
```
### Optional persisted query (docs/TWG_SETUP.md will hold the steps)
`teamOpenWork`, params `teamAri: ARI`:
```
MATCH (team:AtlassianTeam {ari: $teamAri})<-[:atlassian_user_is_in_atlassian_team]-(u:AtlassianUser)-[:atlassian_user_assigned_jira_work_item]->(item:JiraWorkItem)
RETURN collect(distinct item) AS items
```
Relationship names come from the TWG tutorial; the reversed pattern is validated in the Query Builder first (T0). Registration (app contributor): open TWG Labs Query Builder, validate with `teamAri`, submit against this app, copy the returned `queryKey`, wait ~1 minute, paste it into Settings > Teamwork Graph > "Team open work query key". Alternative: `POST https://<site>.atlassian.net/gateway/api/twg/cypher-queries` with `{appId, name, cypher, paramsSchema}`. The feature is optional; the app is complete without it.

## 8. UI Kit
- **Panel** (`resolver: getPanelData(issueKey)`): `Stack` with a header row (title, team data indicator, refresh), `Heading` per section, rows via `DynamicTable` or `Stack`/`Inline`, `Lozenge` (`removed` = critical, `moved`/`inprogress` = high, `default` = watch; grey `default` with the text "No ETA" for the no-eta state plus a hint naming `missingEtaKey`; text always shown), `Button`s, collapsible chain via `Expand` or `Toggle` + conditional render (T0 picks), `SectionMessage` for empty/error, `Spinner` for loading. State machine: `loading → ready | empty | error`; each action has local pending/success/error.
- **Dashboard**: `Tabs` (Overview, Team view, Timeline), counters (critical, high, watch, **no ETA**, stale, slipped this week) as `Box` cards, `Select` filters, `DynamicTable` with sortable heads, `Pagination`.
- **Settings**: `Tabs` (Scope, Thresholds, Alerts, Integrations & status, Demo), `Form`/`Textfield`/`Select`/`Checkbox`, `Modal` for reset confirmation.
- A shared `SeverityLozenge` and `TeamSourceIndicator` live in `src/frontend/shared`.

## 9. Demo scenario (shared fixture `tests/fixtures/demo.ts`)
Dates are offsets from the load day D. Sprints per project: S1 ends D+7, S2 D+14, S3 D+21, S4 D+28 (S1 active, others future). Release 4.2 on D+18, created in all three projects.

| Issue | Planning | ETA |
|---|---|---|
| SLIPPLAT-1 Auth token service v2 | S1 | D+7 (this is the slip target) |
| SLIPPLAT-2 Rate-limit gateway | S1 | D+7 |
| SLIPPLAT-3 Event bus schema | S1 | D+7 |
| SLIPPLAT-4 Gateway docs | S2 | D+14 |
| SLIPPAY-1 Checkout on new auth | S2, fixVersion 4.2 | D+14, release D+18 |
| SLIPPAY-2 Refund API on gateway | S2 | D+14 |
| SLIPPAY-3 Saved cards migration | due date D+17, no sprint | D+17 |
| SLIPMOB-1 Mobile checkout | S3 | D+21 |
| SLIPMOB-2 Biometric login | S3 | D+21 |
| SLIPMOB-3 Push events | S2 | D+14 |
| SLIPMOB-4 Refund screen | S3 | D+21 |

Links (8, "Blocks"): SLIPPLAT-1→SLIPPAY-1, SLIPPLAT-1→SLIPPAY-3, SLIPPLAT-1→SLIPMOB-2, **SLIPPAY-1→SLIPMOB-1** (3-level chain SLIPPLAT-1 → SLIPPAY-1 → SLIPMOB-1), SLIPPLAT-2→SLIPPAY-2, SLIPPLAT-3→SLIPMOB-3, SLIPPAY-2→SLIPMOB-4, SLIPPLAT-2→SLIPPLAT-4 (same team, never alerts).

Before the slip every edge is `none`. "Simulate slip" step 1 moves SLIPPLAT-1 from S1 to S3 (ETA D+21). Expected result (asserted by the golden test):
- SLIPPAY-1 🔴 Critical (D+21 is after release D+18; also after its D+14 ETA).
- SLIPPAY-3 🟠 High (D+21 after due D+17).
- SLIPMOB-2 🟡 Watch (margin 0 days, under 3).
- SLIPMOB-1 🟡 Watch through the chain (SLIPPAY-1 projected ETA D+21, margin 0).
So three direct dependents turn amber or red, plus one more through the chain (MOB-1 shows "projected ETA (via SLIPPLAT-1)").
Step 2 (second press) moves SLIPPLAT-1 to S4 (D+28): PAY-1 stays 🔴, PAY-3 stays 🟠, MOB-2 rises to 🟠 High and MOB-1 to 🟠 High, each with a new alert because the blocker ETA changed. "Rewind slip" returns to S1 and clears demo alert state. Stale cannot be seeded because Jira sets `updated`; the demo sets "stale days" to 0 in Settings to show it, and unit tests cover it.
Seed mechanics (T0 checks each call): `POST /rest/api/3/project` with scrum template, boards via `GET /rest/agile/1.0/board?projectKeyOrId=`, `POST /rest/agile/1.0/sprint`, `POST /rest/api/3/version`, issues via `POST /rest/api/3/issue/bulk`, sprint assignment via `POST /rest/agile/1.0/sprint/{id}/issue`, links via `POST /rest/api/3/issueLink`, project property `slipstream.demo=true` on each created project. Reset deletes only recorded IDs whose project property matches. All seed calls run `asUser` from the admin who clicked, with backoff on 429.
Demo project keys (approved): `SLIPPLAT`, `SLIPPAY`, `SLIPMOB` (a hyphen is not valid in Jira keys). Issue keys in the fixture, golden test and docs are `SLIPPLAT-1` etc. The loader shows only to site admins; `scripts/seed` provides the same data from a token in the environment.

## 10. Limits and degradation matrix
| Condition | Behaviour |
|---|---|
| TWG scopes not granted / empty | Jira Team field, then project. Indicator "Jira fallback". Settings explains the fix. |
| No user context (triggers) | TWG skipped. Cache or fallback. |
| Rovo disabled (`rovo.isEnabled()` false) | Hide "Ask agent". Deterministic explanation remains. |
| Linked issue invisible | Row shows "Restricted issue". Edge `restricted`. Analysis continues. |
| Jira 429/5xx | Backoff, bounded retry, then skip item and log. |
| Blocker has no ETA | `no-eta` badge and hint naming the issue to fix. Counted separately, never alerts. |
| Function timeout approaching | Checkpoint cursor and push remaining batches. |
| Storage write conflict or limit | Retry once, then log and continue. |
| Comment post forbidden | Alert log `failed:permission`. UI shows a hint to give the app Add Comments permission. |
| Event lag (up to ~3 min) | Panel and dashboard compute live on open. |

## 11. Decisions (all approved)
1. Pitch says "within minutes". The demo never waits on trigger delivery (section 6b).
2. Demo keys `SLIPPLAT`, `SLIPPAY`, `SLIPMOB`, used everywhere.
3. Cooldown per dependent, default 15 minutes, bypassed by demo actions. Dedupe is never bypassed, so repeated Simulate slip presses step the blocker to a later sprint (S1, S3, S4) and "Rewind slip" resets. This stepping is my addition so that a second press still alerts honestly.
4. Projected ETA, shown as "projected ETA (via KEY)", with cycle guard and depth 3.
5. "Explain risk" = deterministic text plus `rovo.open()` when `rovo.isEnabled()`. Agent and actions still ship for the Agents bonus.
6. Seed scopes kept, admin-only loader, README scope table, `scripts/seed` fallback.
7. Pin-panel step goes in the README (with screenshot) and a dashboard "Getting started" card.
8. Waiting on you: confirm the app ID and the dev site (Day 1 starts then).
