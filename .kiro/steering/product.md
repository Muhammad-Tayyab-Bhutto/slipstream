# Slipstream: product

## Pitch
When another team's Jira ticket slips, every team it blocks finds out within minutes, along with what is now at risk and who to talk to.

## Context
- Atlassian Forge app for Codegeist 2026 (Devpost). Hard deadline: 22 Dec 2026, 12:00 PT. About 14 working days, one developer.
- Theme: "Build with context. Ship with confidence." Organizational context comes from Teamwork Graph.
- Judges install from a Forge installation link onto a fresh Jira Cloud dev site. Minimal setup is a hard requirement.
- Judging (20% each): Technological Implementation, Design, Potential Impact, Innovation, Presentation (video under 5 min).

## Audience
- Engineering managers, program/release managers and tech leads in orgs where several teams share a Jira site.
- Secondary: individual assignees who need to know that their blocker moved.

## In scope (build order)
F1 slip detection engine, F2 team and owner context (Teamwork Graph with Jira fallback), F3 issue panel "Dependency risk", F4 alerts, F5 dashboard, F6 settings, F7 Rovo agent and actions, F8 rovo:mcp, demo seed data. F9 (linked docs check) is a stretch goal, only after F1 to F8 are tested.

## Out of scope
Bitbucket features, Gantt or timeline editors, editing dependencies, auto-rescheduling sprints, external databases or servers, Slack/Teams integrations, anything that needs a paid Atlassian plan to demo.

## Principles
1. Deterministic first, AI second. Slip detection, link traversal and risk scoring are pure TypeScript with unit tests. Rovo or an LLM only explains and drafts. Rovo credits are scarce, so nothing in the core path consumes them.
2. Every feature degrades gracefully: missing Teamwork Graph scopes, Rovo unavailable, or an invisible linked issue must produce a sensible fallback, never a blank panel or a crash.
3. Severity is always shown with both colour and a text label.
4. Forge-hosted only. No external services, no secrets in the repo.
