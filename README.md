# Slipstream

When another team's Jira work item slips, every team it blocks finds out within minutes, along with what is now at risk and who to talk to.

Slipstream is an Atlassian Forge app for Jira Cloud, built for Codegeist 2026. It runs entirely on Atlassian's infrastructure, needs no external services, and works on a fresh Jira site in about two minutes with built-in demo data.

- **Install link:** _added at release (production environment)_
- **Video:** _added at release_
- **Docs:** [Architecture](docs/ARCHITECTURE.md) · [Teamwork Graph setup](docs/TWG_SETUP.md) · [Testing](docs/TESTING.md) · [Live-verified behaviour](docs/VERIFIED.md) · [Changelog](CHANGELOG.md)

## The problem

Cross-team dependencies live in Jira as "blocks" links. When the blocking item's date moves, Jira tells nobody on the blocked side. Teams find out at stand-up, at sprint review, or on release day. By then the options have narrowed to "slip the release" or "cut scope".

## What Slipstream does

1. **Notices the slip.** Slipstream listens to Jira events. When a work item's due date, sprint, fix version or status changes, it works out the item's new planned date (its ETA).
2. **Follows the links.** It walks the "blocks" links downstream, up to three levels deep. Where an item has no date of its own, it uses the date of the work that blocks it, shown as "projected ETA (via SLIPPLAT-1)".
3. **Scores the risk** of every link, without AI:

   | Level       | Meaning                                                                                                    | Alert comment?                                   |
   | ----------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
   | 🔴 Critical | The blocker now finishes after the blocked item's release date.                                            | Yes (default)                                    |
   | 🟠 High     | The blocker now finishes after the blocked item's own date.                                                | Yes (default)                                    |
   | 🟡 Watch    | Not late yet, but less than 3 days of margin (configurable).                                               | Off by default. Shown in the panel and dashboard |
   | No ETA      | The blocker has no date at all, so the risk cannot be judged. Slipstream names the item that needs a date. | Never                                            |

4. **Tells the right people.** On each blocked item that reaches an alerting level, Slipstream posts one grouped comment. The comment @mentions the item's assignee and the blocker's owner, names the blocking team, and gives the old and new dates and the release at risk. It also names the upstream item when the date is projected. With Teamwork Graph it mentions up to 3 more members of the blocking team; without it, it mentions the project lead when the blocker is unassigned.
5. **Shows the whole picture.**
   - The **Dependency risk** issue panel shows what blocks an item, what it blocks, the impact chain and the teams affected. It reads Jira live, with your permissions.
   - The **Slipstream dashboard** shows counters for each risk level, a filterable table of at-risk cross-team dependencies, a team-to-team matrix and a 14-day slip timeline.
6. **Explains on request.** The **Slipstream Rovo agent** answers questions such as "What will a slip in SLIPPLAT-1 hit?" The same three read-only tools are also available to outside AI clients through MCP.

**Who to talk to.** For every blocker, the panel and the alert comment name the blocking team and the people to talk to about the date:

- **With Teamwork Graph connected:** the blocker's assignee, then other members of the assignee's team. The panel lists up to 5 members by name, and the comment @mentions up to 3.
- **Jira fallback:** the assignee, or, if nobody is assigned, the project lead. The team name comes from the Jira Team field or from a team name the admin gives each project. Failing those, each project counts as its own team.

## Design principles

- **Deterministic first, AI second.** Slip detection, link traversal and risk scoring are plain TypeScript with unit tests (`src/engine`). Rovo only explains and drafts. Nothing in the core path uses Rovo credits.
- **Every feature degrades gracefully.** Missing Teamwork Graph scopes, Rovo being off, or a linked item you cannot see all lead to a clear fallback, never a blank panel.
- **Severity is never colour alone.** Every level carries a word and an emoji as well as its colour.
- **Forge-hosted only.** There are no external services, no outbound network calls and no secrets in the repository.

## Install and set up (about 5 minutes)

You need a Jira Cloud site with Jira Software (scrum boards), and you must be a Jira administrator.

1. Open the install link above, choose your site, and approve the permissions. Forge may take a minute to finish setting up storage after install.
2. **Load the demo (recommended for a first look).** Click the gear icon → **Apps** → **Slipstream settings** → **Demo** tab → **Load demo data**. After about two minutes the label says **ready**. The demo creates three projects and touches nothing else. See [Demo walkthrough](#demo-walkthrough).
3. **Or watch your own projects.** In **Slipstream settings** → **What to watch**:
   - Pick the projects to watch. Nothing is watched until you do.
   - Confirm which link types count as dependencies ("Blocks" by default).
   - Optionally give each project a team name.
   - Click **Save settings**.
4. **Pin the issue panel (one time).** Open any work item and click the **Dependency risk** button near the top (it may be under **•••** or **Apps**). As an admin, choose **Show for all work items**. Jira shows Forge issue panels behind a button until someone pins them. Only users who can edit an item see the panel.
5. **Optional: Teamwork Graph.** In **Slipstream settings** → **Integrations**, click **Check connection**. If it reports **Connected**, teams and "who to talk to" members come from Teamwork Graph. See [docs/TWG_SETUP.md](docs/TWG_SETUP.md).
6. **Optional: MCP for outside AI clients.** See [MCP](#mcp-tools-for-outside-ai-clients).

## Demo walkthrough

The demo has three teams:

| Project    | Team     | Stories |
| ---------- | -------- | ------- |
| `SLIPPLAT` | Platform | 4       |
| `SLIPPAY`  | Payments | 3       |
| `SLIPMOB`  | Mobile   | 4       |

It also has four one-week sprints per project and release **4.2**. There are eight "blocks" links, including the chain SLIPPLAT-1 → SLIPPAY-1 → SLIPMOB-1. All dates count from the day you load the demo, so it works on any day.

1. **Settings → Demo → Load demo data.** At the start, nothing is at risk.
2. **Simulate slip (to S3).** This moves SLIPPLAT-1 "Auth token service v2" from sprint 1 to sprint 3, two weeks later, and analyses it straight away, without waiting for Jira events:
   - 🔴 **SLIPPAY-1** Checkout on the new auth (Payments): the blocker now lands after release 4.2.
   - 🟠 **SLIPPAY-3** Saved cards migration (Payments): the blocker lands after its due date.
   - 🟡 **SLIPMOB-2** Biometric login (Mobile): only a thin margin is left.
   - 🟡 **SLIPMOB-1** Mobile checkout (Mobile): two levels away. Its blocker SLIPPAY-1 has no date of its own, so the date is **projected via SLIPPLAT-1**.

   Two alert comments are posted, on SLIPPAY-1 and SLIPPAY-3. The Watch items show on the dashboard and in the panel, without comments.

3. **Open the dashboard.** Three teams appear in the matrix, and the counters read 1 Critical, 1 High and 2 Watch.
4. **Open SLIPPAY-1.** The panel shows SLIPPLAT-1 as Critical, SLIPMOB-1 downstream "via SLIPPLAT-1", and the alert comment with the old and new dates.
5. **Simulate slip (to S4).** The slip deepens: SLIPMOB-2 and SLIPMOB-1 become High and are alerted. Payments hears about the new date too.
6. **Ask Rovo.** Open Rovo chat, pick the **Slipstream** agent, and ask "What is at risk across teams right now?"
7. **Rewind** returns SLIPPLAT-1 to sprint 1 and clears the demo alerts, so you can run the walkthrough again. **Reset demo** deletes the three demo projects after a confirmation.

Demo actions skip the alert cooldown, but they never post the same alert twice.

If the in-app loader cannot run on your site, `scripts/seed` creates the same data with your own API token:

```
SLIPSTREAM_SITE=https://your-site.atlassian.net SLIPSTREAM_EMAIL=you@example.com \
SLIPSTREAM_TOKEN=<api token> node scripts/seed/run.mjs --yes
```

The token is read from the environment only and is never stored.

## Permissions (scopes) and why each is needed

| Scope                            | Why                                                                                                                         |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `storage:app`                    | Stores dependency edges, issue snapshots, the slip history, the alert log and outbox, settings and caches in Forge storage. |
| `read:jira-work`                 | Reads work items, links, sprints, versions and fields to compute dates and risk.                                            |
| `write:jira-work`                | Posts alert comments and "notify owner" comments. Creates the demo work items and links.                                    |
| `read:jira-user`                 | Shows the names of assignees, project leads and team members, and @mentions them in alerts.                                 |
| `read:board-scope:jira-software` | Reads boards and sprints to get sprint end dates.                                                                           |
| `write:sprint:jira-software`     | Demo only: creates and starts the demo sprints, and moves SLIPPLAT-1 between sprints for "Simulate slip".                   |
| `read:project:jira`              | Reads project details: the project lead for "who to talk to", and the settings project picker.                              |
| `write:project:jira`             | Demo only: creates the three demo projects.                                                                                 |
| `delete:project:jira`            | Demo only: "Reset demo" deletes the demo projects. Only projects carrying Slipstream's marker property are ever deleted.    |
| `manage:jira-project`            | Demo only: sets the marker property on the demo projects. Without it, Jira refuses the property write (tested).             |
| `read:graph:user:atlassian`      | Teamwork Graph: finds which teams an assignee belongs to.                                                                   |
| `read:graph:team:atlassian`      | Teamwork Graph: reads those teams' names and members.                                                                       |

Slipstream makes no calls outside Atlassian. Logs contain no names, emails, account IDs, summaries or comment text.

## How alerts behave

- **One comment per blocked item per change**, grouped when several of its blockers change together. The comment @mentions the blocked item's assignee and the blocker's owner. Slipstream reacts only to changes, never to an unchanged state: re-saving an item does not alert again.
- **Outbox.** An alert is written to Forge storage before anything else is stored, and then posted. If posting fails, Slipstream retries after 30 s, 2 min, 10 min, 30 min and 2 h. A daily recompute is the last safety net.
- **Cooldown.** Each blocked item has a cooldown, 15 minutes by default (set it in Settings).
  - While the cooldown runs, Slipstream posts no further comment on that item. It records each held-back change and schedules one delayed event for when the cooldown ends. Forge delays an event by at most 15 minutes, so a longer cooldown re-schedules itself in steps.
  - When the event fires, Slipstream re-reads the current state. If the dependency is still at risk, it posts one alert with a short "Also changed since last alert" list (up to 5 lines, then "and N more"). If the risk has gone, nothing is posted.
- **Accepted risk.** "Mark accepted risk" in the panel silences a dependency until the blocker's date changes again.
- **Timing.** Jira delivers events to apps within seconds, but sometimes takes a few minutes. The panel and dashboard read Jira live, so they are current as soon as you open them.

## Rovo agent

The **Slipstream** agent (`rovo:agent`) uses three read-only actions:

| Action                      | Input                                                       | Returns                                                                                                                      |
| --------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `get-dependency-risk`       | `issueKey` (or the item you are viewing)                    | What blocks the item and what it blocks, with each link's risk level, dates, owners and teams, plus a plain explanation.     |
| `list-at-risk-dependencies` | `project`, `minSeverity`, `limit`, `release` (all optional) | The worst cross-team dependencies first, with the count for each level. With `release` (for example 4.2), only that release. |
| `get-impact-chain`          | `issueKey`                                                  | Everything downstream, level by level, and the teams affected.                                                               |

The agent uses only what these actions return. It never changes anything, and when asked it drafts (but does not send) a message to the blocker's owner. Inputs come from an LLM, so they are validated, and bad input gets a plain `{ok:false}` message. Access is always decided by Jira, as the asking user. The panel's **Explain risk** button always shows a deterministic explanation. **Ask the Slipstream agent** appears only when Rovo is on.

## MCP tools for outside AI clients

The same three actions are exposed as MCP tools (`rovo:mcp`, named "Slipstream dependency risk"), with `app.rovo` metadata (tag `slipstrm`). Exposure to outside clients is off until an admin turns it on:

1. Open [admin.atlassian.com](https://admin.atlassian.com) → **Apps** → **Sites** → your site → **Connected apps** → **Slipstream**.
2. Turn on the tools **Get dependency risk**, **List at-risk dependencies** and **Get impact chain**.
3. In your MCP client, add the remote server `https://mcp.atlassian.com/forge/71a9e2f8-ba82-4617-b060-d89f13a17156`. The client opens an Atlassian consent screen, where you pick the site.

The tools act with the signed-in user's own Jira permissions. Write actions (notify, accept risk, demo controls) are not exposed.

## Codegeist 2026 bonus categories

| Category                            | What Slipstream ships                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Best Rovo Agent**                 | The `Slipstream` agent: a prompt stored as a resource, conversation starters, three validated read-only actions shared with the UI, and an "Ask the Slipstream agent" hand-off from the issue panel through `rovo.open`.                                                                                                                                                                                                                                                            |
| **Best Atlassian MCP App**          | `rovo:mcp` exposes the three actions as tools, with `app.rovo` metadata, read-only by design, and documented admin enablement and endpoint.                                                                                                                                                                                                                                                                                                                                         |
| **Best Teamwork Graph Integration** | Two curated Teamwork Graph queries run as the user: `atlassianUserInTeams` finds the blocking team and `atlassianTeamMembers` its members. Together they give a "who to talk to" list in the issue panel, the Rovo answers and the alert comments, cached for 24 h so that background alerts can use it. The integration is switched on only after Settings → Check connection proves it works. Otherwise the Jira fallback answers, and the UI always says which source is in use. |
| Best Marketplace Published App      | Not targeted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

## Limits

- The daily recompute and every search cover the watched projects only. An empty watch list means nothing is read.
- The impact chain stops at 3 levels. One analysis reads at most 80 linked items (the panel says when it was cut short), and the dashboard table shows the worst 500 dependencies.
- Jira may take minutes to deliver events. "Simulate slip" does not depend on that.
- Teamwork Graph can be called only as a signed-in user. Background jobs (events, daily recompute) therefore use cached teams or the Jira fallback.

More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Development

```
npm install
npm test            # Vitest, 502 tests
npm run typecheck
npm run lint
npx forge lint
```

Node 22.12 or later. The Forge CLI is pinned as a dev dependency (`npx forge ...`). The demo, dashboard, panel and alerts were verified live on a development site; see [docs/VERIFIED.md](docs/VERIFIED.md).

## Licence

MIT
