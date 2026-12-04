# Decisions

One line each: decision, reason, how to undo. Newest last.

1. New edges found by a plain refresh or the daily recompute are a baseline and never alert; only a slip, a worsening, or a just-created link alerts. Reason: enabling a watched project on a site with existing risky links must not flood it with comments. Undo: treat `kind: 'new'` as alertable in `src/alerts/policy.ts`.
2. Alert comments are grouped per dependent: one comment lists every edge that is due for that issue, plus the "Also changed" carry-over. Reason: avoids several comments in one minute and keeps the cooldown meaningful. Undo: post per edge in `drainOutbox`.
3. The outbox is the `alert` entity with outcome `queued` (new attributes added to the entity; they can only be added). Rows are written before the edges so a crash can only repeat work, never lose an alert. Undo: n/a (schema is additive).
4. Outbox retries use the queue (delay up to 900 s per hop) with backoff 30 s, 2 min, 10 min, 30 min, 2 h, then the row is `failed`. Reason: bounded retries, no polling job. Undo: change `BACKOFF_SECONDS` in `src/storage/alerts.ts`.
5. Posting is at least once: a crash between posting and recording `sent` can duplicate one comment. Reason: Jira offers no idempotency key for comments. Undo: add a hidden marker and check existing comments before posting.
6. Blocker "owner" in a comment is its assignee, else "unassigned" (no project-lead lookup yet). Reason: one fewer API call and scope. Undo: add `GET /project/{key}` lead lookup in `drainOutbox`.
7. The dependent's mention is its assignee, else its reporter, else none. Reason: matches the spec (R4.3).
8. The daily recompute pushes batches of 10 issues to the queue instead of analysing inline. Reason: stays inside the 120 s consumer limit and checkpoints naturally. Undo: raise `RECOMPUTE_BATCH`.
9. Pages read Jira as the signed-in user and fall back to the app's access if the user's access fails before reaching Jira (`createFallbackClient`); the panel then says it is showing what the app can see. Reason: works without user consent. Undo: use the user client only in `src/resolvers/index.ts`.
10. Teamwork Graph is queried only after Settings "Check connection" stored `connected`; until then the Jira fallback answers. Reason: the app must work fully without it. Undo: pass `() => true` as the `enabled` argument of `TwgTeamResolver`.
11. The spike global page was removed because a Forge app may declare only one `jira:globalPage` (the dashboard); its asUser and Teamwork Graph checks moved into Settings, Integrations. Undo: n/a.
12. The issue panel uses the documentation's hosted icon URL for now. Reason: the panel requires an icon; a packaged icon comes in the polish step. Undo: replace `icon:` in `manifest.yml`.
13. The settings resolver does not re-check site-admin rights (the page is only reachable by admins through `jira:adminPage`). Reason: one fewer asUser dependency. Undo: add a `mypermissions` check in the settings resolvers.
14. The dashboard reads at most 500 cross-team edges (worst first) and filters and pages in memory. Reason: bounded storage reads; sites past that show a "worst first" notice. Undo: raise `EDGE_CAP`.

- Demo runs as the app, not the user (new write/delete:project:jira scopes, verified live). Undo: drop those scopes and use scripts/seed.
- Seeder is a resumable state machine with per-unit saves, at least one unit of progress per call. Undo: none needed; reset clears state.
- Stories are created before the epic so keys stay stable; epic parent-setting is best effort. Undo: reorder in seed.ts.
- Only projects carrying the `slipstream.demo` property are adopted or deleted; a key collision without it aborts. Undo: remove the check in seed.ts.
- Demo controls are gated by Forge's admin-only settings page. The resolver only refuses when Jira positively says "not admin"; if the user check cannot run, the controls work. Reason: asUser is not yet verified live and must not block the demo. Undo: make `denyUnlessAdmin` in `src/resolvers/index.ts` deny when unverified.
- Demo load and reset run as queue events (slices of 70 s that re-push themselves); Simulate slip and Rewind run inside the resolver. Reason: the resolver limit is 25 s. Undo: none needed.
- At default alert levels (High, Critical), S3 posts 2 comments and S4 posts 4 (the Payments dependents hear about the new date again). Watch-level dependents get no comment. Reason: dedupe key includes the blocker ETA. Undo: change `alertSeverities`.
- `scripts/seed` bundles with esbuild (devDependency, pinned) and runs the same seeder with an API token from env. The links it creates fire real events, so the app finds them itself. Undo: delete `scripts/seed` and the devDependency.
- S2 done early: spike issues and versions were already gone; MOBL and PLAT dropped from watch settings; 5 old slip rows pruned; spike triggers, webtrigger and `src/spike/` removed. No probe kept: check 1 uses the settings button, and its outcome is now logged (`access check`, no user data). Undo: `git revert` the S2 commit.
- Without the webtrigger, live checks now go through the UI or `forge logs`. Reason: the user asked for the real app only. Undo: re-add a webtrigger module.
- `manage:jira-project` stays: without it Jira refused to set the demo project marker property (tested live 4 Dec). Undo: none.
- Watch is shown in amber (Lozenge `moved`) with 🟡 in its label, and High with 🟠, so Watch is visibly at risk. Styling per the user: Critical bold red, High light (subtle) red, Watch bold amber; emoji and word kept. Panel and dashboard say Watch items get no comment. Reason: the demo video must show every affected team. Undo: `SEVERITY_BADGE` in `src/shared/view.ts`.
- Rovo actions use the same services as the panel and dashboard, read as the user with app fallback, accept the issue key from input or from the issue in view, and cap rows (15, 30, 20). Undo: `src/rovo/`.
- `app.rovo`: tag `slipstrm`, description 67 chars, keywords dependencies/blockers/risk/slips (32 chars). Undo: manifest.
- Dropped `read:graph:issue:jira`: the only Teamwork Graph queries are `echo` and `atlassianUserInTeams`. Undo: re-add the scope (needs a major-version upgrade).
- Docs describe only what runs: `atlassianTeamMembers` exists in `src/teams/twg.ts` but is unused, so the docs do not claim it. There is no persisted query. Undo: none.
- UI polish is held until the user sends screenshots from MANUAL_CHECKS.md. Install link and video URL are placeholders until release. Undo: none.
- Submission text is written in the first person singular (solo developer). Undo: edit `docs/SUBMISSION.md`.
- "Who to talk to" is built now behind the existing Teamwork Graph gate (it uses members only when Check connection stored `connected`); check 6 has not been run yet. Undo: remove the `members` call in `TwgTeamResolver.resolve`.
- Alert comments mention at most 3 team members per blocker and never repeat the person being alerted, so a comment never pings a whole team. The panel lists up to 5. Undo: `MAX_MEMBERS` in `src/alerts/comment.ts`, `maxMembers` in `whoToTalkTo`.
- Jira fallback for "who to talk to": the assignee, else the project lead (one `GET /project/{key}` per blocker project, memoised per call). No new scope: `read:jira-user`, `read:project:jira` and both graph scopes already cover it. Undo: `needsProjectLead`.
- Pruning in the daily run is best effort (logged, never fails the run) and pages in 100s. Undo: none needed.
- UI polish still waits for screenshots: none arrived with this request, so I fixed only what the logs showed. Undo: none.
- Bold severity badges are drawn with Box + Text tokens (danger.bold, warning.bold) because Lozenge `isBold` is deprecated and renders subtle in UI Kit. Undo: `SeverityBadge` in `src/frontend/shared/components.tsx`.
- Rewind deletes app-authored comments that start with "Slipstream:" on the demo issues only (best effort). Reason: repeated demo runs left stale alerts that contradicted the current state. Undo: drop `deleteDemoAlertComments` from `rewindSlip`.
- The Rovo release filter resolves a version name to its release date(s) in the watched projects and filters rows by date, because edges store the release date, not the name. Undo: `releaseDates` in `src/rovo/actions.ts` and the `release` input in the manifest.
- Teamwork Graph queries must be named `company_operation`; all three use the `slip_` prefix. Verified live 4 Dec: the unnamed echo query was rejected, named queries return the user's teams.
