# Slipstream: requirements

Notation: EARS. "The system" is the Slipstream Forge app. Terms are defined in the Glossary. Open decisions are marked **[DECISION]** and listed at the end of design.md.

## Glossary
- **Blocker / dependent**: for a configured dependency link, the issue that blocks and the issue that is blocked.
- **Edge**: one (blocker, dependent) pair derived from a configured link type. Cross-team when the two resolved teams differ.
- **ETA**: planned finish date of an issue, resolved in this order: due date, end date of its sprint (active, else earliest future), release date of its earliest fixVersion, ETA of its parent epic by the same rules, else unknown. The result records which source produced it.
- **Release date (of a dependent)**: release date of its earliest fixVersion, else its parent epic's.
- **Projected ETA**: the ETA a blocker is expected to reach, `max(own ETA, projected ETA of its own open blockers)`. Used for chain propagation.
- **Severity**: `critical` (blocker ETA after dependent's release date), `high` (blocker ETA after dependent's ETA), `watch` (margin under N days), `none`.
- **No ETA**: a separate state, not a severity of risk. It applies when exactly one side of an edge has no ETA: the blocker's (projected) ETA is unknown while the dependent has one, or the dependent has none while the blocker does. When both sides are unknown the edge is `none` (nothing to compare, and flagging every unplanned link would be noise). It is shown as a grey "No ETA" badge, has its own counter, is never counted as Watch and never alerts.
- **Slip**: a change that moves a blocker's ETA later, moves it back to a not-started status, or removes its sprint or version (a punt).
- **Stale**: an unresolved blocker with no update for N days.
- **Team data source**: `twg` (Teamwork Graph), `jira-field` (Jira Team field), `project` (project label or key).

---

## R1. Slip detection engine (F1)
**Story**: As a release manager, I want the app to notice slips on blockers automatically, so nobody depends on someone remembering to tell them.

1. WHEN Jira emits `avi:jira:updated:issue` AND the changelog contains a change to sprint, due date, fixVersions, status or issue links, THE SYSTEM SHALL schedule an analysis of that issue.
2. WHEN the changelog contains none of those fields, THE SYSTEM SHALL ignore the event without calling any Jira API.
3. WHEN Jira emits `avi:jira:created:issuelink` or `avi:jira:deleted:issuelink` for a configured link type, THE SYSTEM SHALL add or remove the matching edge and re-evaluate it.
4. WHEN an issue is deleted (`avi:jira:deleted:issue`), THE SYSTEM SHALL remove its edges and snapshots.
5. WHEN analysing an issue, THE SYSTEM SHALL load the issue, its configured links and the linked issues through the Jira REST API, handling pagination.
6. THE SYSTEM SHALL compute ETA with the documented source order and record the source.
7. WHEN the new ETA differs from the stored snapshot ETA in the direction "later", OR the status category moves from in-progress back to to-do, OR sprint/version is removed so the ETA becomes later or unknown, THE SYSTEM SHALL record a slip with timestamp, field changed, old ETA, new ETA and kind (`later`, `regress`, `punt`).
8. WHEN a slip is recorded, THE SYSTEM SHALL re-evaluate every outgoing edge of the blocker and walk the impact chain to depth 3 with cycle protection.
9. IF a blocker is resolved (status category done), THEN THE SYSTEM SHALL treat its edges as inactive with severity `none`.
10. WHEN the same issue receives several events within the coalescing window (20 s from the first event), THE SYSTEM SHALL run one analysis that reads the latest state.
11. WHEN the same slip is processed twice (retry, duplicate delivery, daily recompute), THE SYSTEM SHALL NOT create a second slip record or a second alert (idempotency key: edge + blocker ETA + severity).
12. THE SYSTEM SHALL run a daily scheduled recompute over the watched projects only (never site-wide), in batches that checkpoint progress, and SHALL detect stale dependencies.
13. IF a scheduled run cannot finish within its time budget, THEN THE SYSTEM SHALL save a cursor and continue on the next invocation, without double-processing.
14. IF Jira returns 429 or 5xx, THEN THE SYSTEM SHALL retry with exponential backoff and jitter, up to a bounded number of attempts, then log and continue with the next item.
15. THE SYSTEM SHALL NOT depend on `avi:jira:updated:issue` firing for link changes, nor on Jira Software sprint events. Link changes come from the issue-link events plus the changelog; sprint changes come from the issue changelog; the daily recompute is the safety net for anything missed.
16. THE SYSTEM SHALL search, analyse and alert only for the projects chosen in settings. An empty selection means nothing is watched, not everything. An edge is tracked only when both of its projects are watched. Sites can hold thousands of projects and sprints, so no query may be site-wide.
16a. THE SYSTEM SHALL minimise invocations by using the trigger `filter` (`ignoreSelf` and, where the platform accepts it, `expression`) and SHALL return early after the field check.
17. IF the app user cannot see a linked issue, THEN THE SYSTEM SHALL record the edge as `restricted` and continue, without failing the analysis.

## R2. Team and owner context (F2)
**Story**: As a developer whose work is blocked, I want to see which team owns the blocker and who to talk to, so I contact the right person.

1. THE SYSTEM SHALL expose one `TeamResolver` interface with a Teamwork Graph implementation and a Jira fallback implementation.
2. THE SYSTEM SHALL resolve a team in this order: Teamwork Graph team, Jira Team field, project (admin label, else project key).
3. WHEN the Teamwork Graph returns a result that is empty, errored or reports a missing scope, THE SYSTEM SHALL fall back to the Jira Team field, then project, and SHALL mark the result `degraded` with a reason.
4. WHEN code runs without a user context (event trigger, scheduled trigger), THE SYSTEM SHALL NOT call Teamwork Graph and SHALL use cached Teamwork Graph results if fresh, else the fallback.
5. WHEN a user opens the panel, dashboard or settings page, THE SYSTEM SHALL refresh team data through Teamwork Graph for the visible issues and cache it (default TTL 24 h).
6. WHEN no team can be found for either issue, THE SYSTEM SHALL treat issues in different projects as different teams.
7. THE SYSTEM SHALL resolve the blocker owner as: assignee, else team lead or project lead (whichever the active source provides), else "unassigned".
8. WHERE Teamwork Graph is connected, THE SYSTEM SHALL list the blocker team's members and the team's other open work items that are affected.
9. THE SYSTEM SHALL show a "Team data: Teamwork Graph" or "Team data: Jira fallback" indicator in the panel, dashboard and settings.

## R3. Issue panel "Dependency risk" (F3)
**Story**: As an assignee, I want to open an issue and see what blocks me and what I block.

1. THE SYSTEM SHALL provide a UI Kit issue panel with three sections: Blocked by, Blocking, Impact chain (collapsible).
2. THE SYSTEM SHALL show for each blocker: key, summary, team, owner, ETA with source, severity lozenge with text, and "slipped from X to Y" when the latest slip is recorded. WHEN the state is No ETA, THE SYSTEM SHALL show a grey "No ETA" badge and a hint naming the issue that has no ETA, which may be the blocker, an upstream blocker, or the dependent itself ("Set a sprint, due date or version on SLIPPLAT-3"), using the engine's `missingEtaKey`.
3. THE SYSTEM SHALL show for "Blocking" the dependents in other teams that this issue puts at risk, with severity.
4. THE SYSTEM SHALL show the impact chain with depth, issue, team and severity, and a list of affected teams. WHEN a row's blocker ETA is a projection, THE SYSTEM SHALL label it "projected ETA (via SLIPPLAT-1)", naming the upstream issue that sets it. The chain walk SHALL keep cycle protection and the depth limit of 3.
5. WHEN the user chooses "Notify blocker owner", THE SYSTEM SHALL post a structured comment on the blocker that mentions its owner, and SHALL show the result.
6. WHEN the user chooses "Explain risk", THE SYSTEM SHALL show a deterministic explanation immediately. WHERE Rovo is enabled, THE SYSTEM SHALL also offer to open the Slipstream agent with a prefilled prompt.
7. WHEN the user chooses "Mark accepted risk" on an edge, THE SYSTEM SHALL suppress alerts for that edge until the blocker ETA changes.
8. WHILE data loads, THE SYSTEM SHALL show a loading state. WHEN there are no dependencies, THE SYSTEM SHALL show an empty state that explains how to link issues. WHEN a call fails, THE SYSTEM SHALL show an error state with a retry action.
9. IF a linked issue is not visible to the user, THEN THE SYSTEM SHALL show "Restricted issue" for that row and keep the rest.
10. THE SYSTEM SHALL show severity with both colour and a text label (Critical, High, Watch, No ETA).

## R4. Alerts (F4)
**Story**: As the assignee of a blocked issue, I want to be told the moment my blocker slips, with what it means and who owns it.

1. WHEN a slip creates a new at-risk edge or raises an edge's severity, THE SYSTEM SHALL post a comment on the dependent issue.
2. THE comment SHALL state what changed (old ETA to new ETA), the new severity, the blocker key with link and owner, and SHALL mention the dependent's assignee.
3. IF the dependent has no assignee, THEN THE SYSTEM SHALL mention the reporter, and if none, post without a mention.
4. WHERE the configured alert severities do not include the new severity, THE SYSTEM SHALL record the alert as `suppressed:severity` and post nothing.
4a. THE SYSTEM SHALL NEVER alert for the No ETA state or for `none`, regardless of settings, and SHALL NOT offer No ETA as an alert severity.
5. WHERE a cooldown is configured (default 15 minutes) AND an alert was posted on that dependent inside the period, THE SYSTEM SHALL post nothing, SHALL record the change in storage as `suppressed:cooldown` with a one-line summary, and SHALL schedule a delayed async event that re-evaluates that dependent's edges when the cooldown ends.
5a. WHEN the delayed event fires, THE SYSTEM SHALL reload the current state and, for each edge still at risk whose alert key has not been sent, post one alert that includes an "Also changed since last alert" list of the recorded suppressed changes (up to 5 lines, then "and N more"), then mark them included. IF the edge is no longer at risk, THE SYSTEM SHALL post nothing and mark the rows `resolved`.
5b. IF the cooldown is longer than the platform's maximum event delay (15 minutes, verified in the async events docs), THEN THE SYSTEM SHALL re-schedule itself in steps of at most that delay until the cooldown ends. IF the cooldown has not ended when the event fires (settings changed, another alert sent), THE SYSTEM SHALL re-schedule for the remaining time.
5c. THE SYSTEM SHALL keep at most one pending re-evaluation per dependent.
5d. THE daily recompute SHALL act only as a safety net: for an at-risk edge that has `suppressed:cooldown` rows, no pending re-evaluation and an ended cooldown, it SHALL post the alert. THE SYSTEM SHALL NOT run a separate digest job. Analyses started by the demo actions SHALL bypass the cooldown (never the dedupe key).
6. WHERE an edge is marked accepted risk and the blocker ETA is unchanged, THE SYSTEM SHALL record `suppressed:accepted` and post nothing.
7. THE SYSTEM SHALL write every alert outcome (`sent`, `deferred`, `suppressed:*`, `failed`) to the alert log with the dedupe key.
8. IF posting a comment fails (permissions, 4xx), THEN THE SYSTEM SHALL record `failed` with a short reason and SHALL NOT retry the same dedupe key more than the bounded retry count.
9. THE SYSTEM SHALL NOT trigger alert loops: comments it posts never cause a new analysis.

## R5. Dashboard (F5)
**Story**: As a program manager, I want one page that shows every at-risk dependency across teams.

1. THE SYSTEM SHALL provide a Jira global page "Slipstream dashboard" (UI Kit).
2. THE SYSTEM SHALL show counters: critical, high, watch, no ETA, stale, slipped this week. The No ETA counter is separate and is not included in Watch.
3. THE SYSTEM SHALL show a table of at-risk edges with columns blocker, dependent, teams, ETAs, severity, last slip, and filters for team, project, severity (including No ETA) and release.
4. THE SYSTEM SHALL sort by severity then by blocker ETA, and allow reversing either.
5. THE SYSTEM SHALL show a "Getting started" card until dismissed, explaining the one-time step: open any issue, click the Slipstream button, and (admins) choose "Show for all work items".
6. WHEN the user turns on "Team view", THE SYSTEM SHALL show a matrix or list of blocking team to blocked team with counts and worst severity.
7. THE SYSTEM SHALL show a slip timeline for the last 14 days grouped by day.
8. WHILE no data exists, THE SYSTEM SHALL show an empty state with a link to settings and the demo loader. WHEN a query fails, THE SYSTEM SHALL show an error state.
9. WHEN more edges exist than one page, THE SYSTEM SHALL paginate server-side.

## R6. Settings (F6)
**Story**: As a Jira admin, I want to choose what Slipstream watches and when it alerts.

1. THE SYSTEM SHALL provide a Jira admin page (admin only) with: projects to watch, dependency link types (and which side is the blocker), watch margin days (default 3), stale days (default 10), alert severities (critical, high, watch), cooldown minutes, and project team labels.
2. THE SYSTEM SHALL validate inputs (integers in range, known projects and link types) and show errors beside the field.
3. THE SYSTEM SHALL default to: no projects watched (the admin picks them; loading the demo data adds the SLIP* projects), link type "Blocks" (outward = blocker), severities critical and high, cooldown 15 minutes (per dependent).
4. THE SYSTEM SHALL show Teamwork Graph status: `connected`, `no scopes granted or no data`, `no user context`, or `error`, with a retry button and a link to docs/TWG_SETUP.md.
5. THE SYSTEM SHALL show Rovo status (available or not, from `rovo.isEnabled()`).
6. THE SYSTEM SHALL provide "Load demo data", "Simulate slip" and "Reset demo data" (R9).
7. THE SYSTEM SHALL save settings atomically and apply them on the next analysis.

## R7. Rovo agent and actions (F7)
**Story**: As a team lead, I want to ask Rovo about dependency risk in plain language.

1. THE SYSTEM SHALL define a `rovo:agent` "Slipstream" with a prompt limited to dependency risk, and conversation starters for release risk, blocking teams and message drafting.
2. THE SYSTEM SHALL define `rovo:action` modules `get-dependency-risk(issueKey)`, `list-at-risk-dependencies(project, team, severity, release, limit)` and `get-impact-chain(issueKey)`, all with verb GET.
3. EACH action SHALL return structured JSON computed by the engine, with no LLM call.
4. WHEN an action input is malformed or missing, THE SYSTEM SHALL return `{ ok: false, error: <code>, message }`, never throw.
5. THE agent prompt SHALL instruct it to base every claim on action output, to say so when data is missing, and to refuse unrelated requests.
6. WHEN the user asks to draft a message to an owner, THE agent SHALL use the owner and ETA fields from `get-dependency-risk`.
7. THE actions SHALL read issue visibility as the invoking user where the platform provides it; results the user cannot see SHALL be omitted.

## R8. MCP exposure (F8)
1. THE SYSTEM SHALL define one `rovo:mcp` module exposing the three read-only actions as tools.
2. THE SYSTEM SHALL define `app.rovo` metadata (`tag` up to 8 chars, `description` up to 100 chars, `keywords` totalling up to 50 chars).
3. THE SYSTEM SHALL NOT expose write actions (notify, accept risk, demo) as MCP tools.
4. THE README SHALL document how an admin enables external MCP exposure (Atlassian Administration, Connected apps) and the endpoint format.

## R9. Demo data (critical for judges)
1. WHEN a site admin chooses "Load demo data" (the controls are shown to site admins only), THE SYSTEM SHALL create three projects with keys `SLIPPLAT`, `SLIPPAY`, `SLIPMOB` and names beginning "Slipstream Demo", sprints, release "4.2", epics, stories, and 8 links (7 cross-team, 1 same-team) including the chain PLAT to PAY to MOB. **[DECISION: keys]**
2. IF any of those project keys already exists and is not recorded as created by this app, THEN THE SYSTEM SHALL abort without changes and explain why.
3. THE SYSTEM SHALL compute all demo dates relative to the load date so the demo works on any day.
4. THE SYSTEM SHALL record the IDs of everything it created, and "Reset demo data" SHALL delete only those IDs after a confirmation dialog.
5. WHEN the admin chooses "Simulate slip", THE SYSTEM SHALL, in the same resolver call, (a) move SLIPPLAT-1 to the next later sprint as the current user, (b) run the engine synchronously for that issue with cooldown bypass, (c) post the alert comments, and (d) return the refreshed result so the UI updates without waiting for event delivery. The demo SHALL NOT depend on trigger delivery. When the delayed event later arrives, THE SYSTEM SHALL recognise the unchanged snapshot and create no duplicate slip or alert.
5a. Simulate slip SHALL be stepwise: SLIPPLAT-1 moves S1 to S3, then S3 to S4, so each press changes the blocker ETA and alerts again by the normal dedupe rule. "Rewind slip" SHALL return it to S1 and clear the demo alert state so a take can be repeated.
6. AFTER the first "Simulate slip", THE SYSTEM SHALL produce, before the resolver returns, one critical, one high and two watch edges, alert comments, and updated dashboard counters.
7. WHEN the same step is run twice, THE SYSTEM SHALL behave idempotently (load: already loaded message; simulate: already slipped message).
8. THE SYSTEM SHALL load demo data as a background job (queue consumer) with progress shown in the UI, because seeding exceeds the 25 s resolver limit, and SHALL analyse the demo projects synchronously at the end of the job.
9. THE REPOSITORY SHALL ship `scripts/seed` (Node, REST with an API token read from the environment, never committed) that does the same as the in-app loader.
10. IF the site lacks Jira Software (no sprints), THEN THE SYSTEM SHALL explain the requirement and create nothing.

## R10. Non-functional
1. **Graceful degradation**: no feature shows a blank panel or throws to the user when Teamwork Graph, Rovo, a scope or an issue is unavailable.
2. **Performance**: panel renders in under 3 s for an issue with up to 25 links on a warm start. The daily job processes at least 2,000 issues per run within 15 minutes, otherwise it checkpoints.
3. **Limits**: designed around invocation timeouts, 240 KiB value size, 100 egress requests per runtime minute (non-Jira calls) and storage operation quotas. Documented in docs/ARCHITECTURE.md.
4. **Privacy**: logs contain no names, emails, account IDs, summaries or comment text.
5. **Security**: least-privilege scopes. No secrets. No external egress. Inputs from Rovo (LLM-extracted) are validated and never used for authorization.
6. **Accessibility**: severity uses colour plus text; all actions are reachable by keyboard (UI Kit defaults); text contrast follows UI Kit tokens.
7. **Testability**: engine and TeamResolver fallback have unit tests. A golden test runs the demo scenario fixture through the engine and asserts the expected severities.
8. **Docs**: README (including every scope with its reason, and the pin-panel step with a screenshot), ARCHITECTURE (Mermaid), TWG_SETUP, TESTING, CHANGELOG. History starts after 27 Oct 2026.

## R11. Stretch: linked docs check (F9, only after F1 to F8 are tested)
1. WHEN an epic or release date changes, THE SYSTEM SHALL find linked Confluence pages (Jira remote links, then Teamwork Graph) and flag pages that literally contain the old date or old version string.
2. THE SYSTEM SHALL show flags in the panel and the dashboard, and use only literal matching.
