Hi Kiro. I ran all of MANUAL_CHECKS.md in the browser on one-atlas-lbpl on 4 Dec. Full report: `qa/QA_REPORT.md`. Screenshots: `qa/screenshots/`.

Paste-back:
```
1: ok
2: ok
3: ok
4: ok
5: ok
6: Your access works. Teamwork Graph: Using Jira fallback: the last check failed.
7: ok, linked at 17:19 PKT (UTC+5), 4 Dec 2026
8: found it: Connected apps → slipstream → "TOOLS / Expose tools to MCP-compatible apps: Disabled / Enable tools" (one switch, not three tools). Not switched on yet.
```

Nothing blocks the demo. Please fix the items below, in priority order (biggest video impact first). Only touch what's listed.

**Bugs / wording**
1. Severity colours don't match the agreed spec: Critical renders light red, almost identical to High; Watch is light amber. Need Critical = bold red, High = subtle red, Watch = bold amber. Screenshot: `qa/screenshots/02-2-dashboard-badges-zoom.png`, `qa/screenshots/02-1-dashboard-at-risk.jpg`
2. The baseline dashboard (demo loaded, 3 projects watched, 0 risks) shows the setup hint "No at-risk dependencies yet. Watch some projects… load the demo data". When projects are watched and nothing is at risk, show an "All clear" state instead, for example "✅ All clear: nothing at risk across 3 watched projects". Screenshot: `qa/screenshots/05-3b-dashboard-after-rewind.jpg`
3. Rovo can't answer "What's at risk for release 4.2?". It replies "I don't have a specific filter for 'Release 4.2'…". Please add an optional release / fixVersion filter to `list-at-risk-dependencies` (or let the prompt use the release field) so it answers per release. Screenshot: `qa/screenshots/04-4-rovo-release-4-2-extra.jpg`
4. An alert for a newly created link (no slip) still has the header "Slipstream: a blocker of this issue slipped". Please use different wording for new links. Screenshot: `qa/screenshots/07-4-slipmob3-comment.jpg`
5. Check connection shows a Teamwork Graph failure inside a green success box ("Your access works. Teamwork Graph: Using Jira fallback: the last check failed.") and gives no reason. Show it as info or warning and say why it failed. Also: why does TWG fail on this site? Screenshot: `qa/screenshots/06-2-check-connection-result.jpg`
6. "Show for all work items" on the panel didn't keep the panel visible on other issues (SLIPMOB-2, SLIPMOB-3). If that's Jira dev-app behaviour, update README and MANUAL_CHECKS. Screenshots: `qa/screenshots/03-4a-slipmob2-panel-not-pinned.jpg`, `qa/screenshots/07-1-slipmob3-before.jpg`
7. "Dependencies tracked right now: 4" just after Rewind, 0 on the next load. Possibly stale. Screenshot: `qa/screenshots/06-1-integrations-tab.jpg`

8a. Rewind does not remove the alert comments that the demo posted, so repeated demo runs pile up comments. SLIPPAY-1 now shows an S3 comment *and* an older S4 comment ("now projected 2027-01-01") at the same time. Please have Rewind delete its own demo alert comments, or mark them as superseded. Screenshot: `qa/screenshots/09-rewind-keeps-old-comment.png`

**Polish**
8. Load times: settings about 15 s, dashboard about 18 s, panel 18–25 s of skeleton. Anything that renders counters or the first section sooner helps. Screenshots: `qa/screenshots/00-settings-loading.jpg`, `qa/screenshots/02-0-dashboard-loading.jpg`, `qa/screenshots/05-2a-slipmob2-panel-loading.jpg`
9. The dashboard "Getting started" banner is large (pink box, full-width "Got it"). Make it compact, and hide it automatically once projects are watched. Screenshot: `qa/screenshots/02-1-dashboard-at-risk.jpg`
10. Panel order: the "🟡 Watch items" box appears above "Blocked by", so a Critical issue starts with a Watch explanation. Move it below "Blocking other teams" (or next to the Watch rows), and remove the empty gap under "Team data". Screenshot: `qa/screenshots/03-2b-panel-slippay1.jpg`
11. Tab content has no top padding: headings touch the tab underline in Settings (all tabs) and on the dashboard (Team view rows). Screenshots: `qa/screenshots/01-1-demo-tab-ready.jpg`, `qa/screenshots/02-3-dashboard-team-view.jpg`
12. "Slips, last 14 days": 13 rows of "no slips" plus one tiny bar. A compact bar chart, or a one-line summary, would look better. Screenshot: `qa/screenshots/02-4-dashboard-slips-14d.jpg`
13. Team view is a plain list. A small team × team matrix with coloured cells, as the README describes, would show "three teams" better. Screenshot: `qa/screenshots/02-3-dashboard-team-view.jpg`
14. Demo tab wording: "2 alert comment(s) posted" should be "2 alert comments posted"; "is slipped to sprint 3" should be "has slipped to sprint 3". Add a spinner or "Simulating…" on the button while it runs. "Save settings" on the Demo and Integrations tabs is confusing; consider hiding it there. Screenshots: `qa/screenshots/01-2a-demo-simulating.jpg`, `qa/screenshots/01-2b-demo-slipped-s3.jpg`
15. Demo seed: every story is assigned to "field-demo-bot", so comments mention the same bot as both the assignee and the blocker owner. Every story also has Jira Priority "Critical", which clashes with a "Watch" item. If possible, use distinct assignees per team and mixed priorities (Medium/High). Screenshot: `qa/screenshots/03-3-alert-comment-slippay1.jpg`
16. Icons: the panel and app-actions menu use the generic placeholder icon, the Rovo agent picker shows no icon for "Slipstream (Jira)", and admin lists the app as lower-case "slipstream". Screenshots: `qa/screenshots/03-2a-app-actions-menu.jpg`, `qa/screenshots/04-1a-agent-search.jpg`, `qa/screenshots/08-1-admin-app-details.jpg`
17. At-risk table: column widths jump with content, the Release column is empty for Mobile rows, and the "Stale blockers" counter has no explanation (tooltip?). Screenshots: `qa/screenshots/07-3-dashboard-new-link-high.jpg`, `qa/screenshots/05-2d-dashboard-s4.jpg`

FYI: during QA a stray keyboard shortcut set SLIPMOB-2's assignee to me for 6 s. It was set back to field-demo-bot (the changelog shows both changes). No other data was changed outside the demo controls, apart from the check 7 link, which was created and then removed.
