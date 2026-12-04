# Devpost submission draft

Draft text for the Codegeist 2026 submission form. Fill in the bracketed items at release.

## Name and tagline

**Slipstream**: when another team's Jira work slips, every team it blocks finds out within minutes.

## Links

- Install link: [production installation link]
- Video: [YouTube or Vimeo link, under 5 minutes]
- Code: [public repository URL]
- Categories: Main track. Bonus: Best Rovo Agent, Best Atlassian MCP App, Best Teamwork Graph Integration.

## Inspiration

In companies where several teams share one Jira site, the worst surprises come from someone else's backlog. A platform team moves a ticket to a later sprint for good reasons. Two teams downstream are building on it, and nobody tells them. Jira has the "blocks" link, but nothing happens when the blocking side moves. People find out at stand-up, or on release day.

## What it does

Slipstream watches the work items in the projects you choose. When a due date, sprint, fix version or status changes, it:

1. works out the item's new planned date;
2. follows the "blocks" links up to three levels downstream, and projects a date for items that have none of their own ("projected ETA via SLIPPLAT-1");
3. scores every dependency deterministically:
   - 🔴 **Critical:** the blocked item's release is now at risk.
   - 🟠 **High:** the blocked item's own date is at risk.
   - 🟡 **Watch:** the margin is thin.
   - **No ETA:** the blocker has no date at all.
4. posts one grouped comment on each blocked item that reaches an alerting level. The comment @mentions its assignee and the blocker's owner, and gives the old date, the new date and the release at risk.

On top of that:

- The **Dependency risk** panel on every work item shows what blocks it, what it blocks, the impact chain and the teams affected.
- The **Slipstream dashboard** shows the whole site: counters for each level, a table of at-risk cross-team dependencies, a team-to-team matrix and a 14-day slip timeline.
- The **Slipstream Rovo agent** answers "what is at risk?", "what will this slip hit?" and "help me write to the owner".
- The same three read-only tools are exposed through **MCP**, so outside AI clients can ask too.

For every blocker, Slipstream names the blocking team and **who to talk to**. With **Teamwork Graph** that is the assignee plus other members of their team. Without it, the Jira fallback gives the assignee or the project lead, with the team taken from the Jira Team field, a team name per project, or the project itself.

A built-in demo creates three teams' projects (Platform, Payments, Mobile) with sprints, a release and linked stories. One click on **Simulate slip** then shows the whole flow on any fresh site.

## How I built it

- **Forge only:** UI Kit pages (issue panel, global page, admin page), Jira event triggers, a queue consumer, a daily scheduled trigger, custom entities in Forge storage, `rovo:agent`, three `action` modules and `rovo:mcp`. There are no external services and no secrets.
- **Deterministic engine first.** ETA resolution, slip detection, severity and the impact chain are pure TypeScript with no Forge imports, covered by unit tests and a golden test of the demo scenario. Rovo only explains, so nothing in the core path uses Rovo credits.
- **Reliable alerts.** Alerts go to an outbox in storage before anything else is written, and are retried with backoff. A dedupe key (blocker, dependent, blocker date, severity) prevents duplicate comments. A per-item cooldown holds back bursts and later posts a single "also changed since last alert" summary.
- **One code path.** The panel, the dashboard, the Rovo actions and the MCP tools all call the same service functions, so they never disagree.
- **Verified, not assumed.** Before relying on a platform behaviour, I checked it on a live site and recorded the evidence: event payloads, delivery times, changelog field ids, ADF mentions, lazy storage TTL, and project creation as the app.
- 502 automated tests. Strict TypeScript, ESLint and `forge lint` run on every commit.

## Challenges

- **Events can be slow.** Jira usually delivers within seconds, but not always. The demo's Simulate slip therefore runs the analysis inside the resolver call. The panel and dashboard read Jira live, and a later duplicate event is recognised and ignored.
- **Teamwork Graph runs only as a user.** Background jobs cannot call it, so team data is cached from user-initiated calls, with a Jira fallback. The integration switches on only after a settings check proves it works.
- **Forge storage TTL is lazy** (verified live), so every expiring record stores its own expiry.
- **Seeding a demo takes longer than a resolver may run.** The seeder is a resumable state machine that runs in queue slices and saves after every unit. It only ever adopts or deletes projects that carry its marker property.

## Accomplishments

- A judge can install the app, load the demo and see a Platform delay hit Payments and Mobile in about three minutes, with no configuration.
- The three-level chain with projected dates: Mobile learns about a Platform slip it is not directly linked to.
- A Rovo agent and MCP tools that never contradict the UI, because they use the same code.

## What I learned

Forge's platform rules (one global page, user-only Teamwork Graph, lazy TTL, 15-minute event delays, the one-range index rule) shape the design more than the business logic does. Testing them early on a live site saved days.

## What's next

- Flag Confluence pages that still mention an old date or version after a slip.
- Per-team alert preferences.
- A Marketplace listing.

## Built with

Atlassian Forge, TypeScript, UI Kit, Forge storage (custom entities and KVS), Forge events and queues, Rovo agents and actions, Rovo MCP, Teamwork Graph, Jira REST and Agile APIs, Vitest, ESLint.
