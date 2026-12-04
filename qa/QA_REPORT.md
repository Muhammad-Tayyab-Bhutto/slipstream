# Slipstream QA report: MANUAL_CHECKS.md, run 4 Dec 2026

Site: https://one-atlas-lbpl.atlassian.net (app version 15.2.0, Development). Browser: the user's signed-in Chrome, window 1567×784. Screenshots are viewport captures in `qa/screenshots/` (see `qa/NOTES.md` for why they are not full-page 1920×1080 captures).

## Summary

| # | Check | Result |
|---|-------|--------|
| 1 | Demo tab | **PASS** |
| 2 | Dashboard | **PASS** |
| 3 | Issue panel | **PASS** (panel pinning did not carry to other issues, see B1) |
| 4 | Rovo agent | **PASS** |
| 5 | Finish demo walkthrough | **PASS** |
| 6 | Check connection | **Ran.** Teamwork Graph is **not** connected (Jira fallback) |
| 7 | Link made in the UI | **PASS** |
| 8 | MCP admin | **Found, not switched on.** Tools are *Disabled*. Left for the owner to enable (see note) |

**Gate: nothing blocks the demo.** Every page rendered, the demo buttons work, Simulate slip changes severities as expected, and the panel is populated. All issues below are cosmetic or wording issues → continue to the video (v1).

## Paste-back lines

```
1: ok
2: ok
3: ok
4: ok
5: ok
6: Your access works. Teamwork Graph: Using Jira fallback: the last check failed.
7: ok, linked at 17:19 PKT (UTC+5), 4 Dec 2026
8: could not finish: the page shows "TOOLS / Expose tools to MCP-compatible apps: Disabled / Enable tools" (a single switch, not three tools). Not switched on by QA.
```

Check 6, step 4 was skipped because the message did not say Connected.

## Details per check

### 1. Demo tab: PASS
- 1.1 Expected a green **ready** label and "SLIPPLAT-1 (Auth token service v2) is planned (sprint 1)." Both seen. [01-1](screenshots/01-1-demo-tab-ready.jpg)
- 1.2 Expected "SLIPPLAT-1 moved to sprint 3. 2 alert comment(s) posted." and "slipped to sprint 3". Both seen (text reads "is slipped to sprint 3"). While the action runs, the buttons only grey out, with no spinner and no "Working…" text. [01-2a](screenshots/01-2a-demo-simulating.jpg), [01-2b](screenshots/01-2b-demo-slipped-s3.jpg)
- The settings page took about 15 s to render (blank skeleton, then a spinner). [00-settings-loading](screenshots/00-settings-loading.jpg)

### 2. Dashboard: PASS
- 2.1 Counters 🔴 Critical 1, 🟠 High 1, 🟡 Watch 2, No ETA 0 ✔, plus the "🟡 Watch items are not late yet…" line ✔. [02-1](screenshots/02-1-dashboard-at-risk.jpg)
- 2.2 Four rows in order SLIPPAY-1 Critical, SLIPPAY-3 High, SLIPMOB-1 Watch, SLIPMOB-2 Watch ✔. SLIPMOB-1's blocker is SLIPPAY-1, with "2026-12-25 (projected ETA via SLIPPLAT-1)" ✔.
- 2.3 Team view: "Platform blocks Payments: 2", "Payments blocks Mobile: 1", "Platform blocks Mobile: 1" ✔. [02-3](screenshots/02-3-dashboard-team-view.jpg)
- About 18 s to first render. [02-0](screenshots/02-0-dashboard-loading.jpg)

### 3. Issue panel: PASS
- 3.2 The panel was not shown at first. It was opened via **View app actions → Dependency risk**, then **••• → Show for all work items** was clicked. [03-1](screenshots/03-1-slippay1-no-panel.jpg), [03-2a](screenshots/03-2a-app-actions-menu.jpg)
  - Blocked by (1): SLIPPLAT-1 🔴 Critical ✔
  - Blocking other teams (1): SLIPMOB-1 🟡 Watch ✔
  - "Teams affected: Mobile" ✔, the yellow box "🟡 Watch items" ✔
  - "Who to talk to (Platform team): field-demo-bot (assignee)" ✔

  [03-2b](screenshots/03-2b-panel-slippay1.jpg), [03-2c](screenshots/03-2c-panel-slippay1-full.jpg)
- 3.3 The comment reads "Slipstream: a blocker of this issue slipped @field-demo-bot / 🔴 Critical SLIPPLAT-1 Auth token service v2: now projected 2026-12-25 (was 2026-12-11)…". The "Owner of the blocker: @field-demo-bot (Platform team)" line ✔. [03-3](screenshots/03-3-alert-comment-slippay1.jpg)
- 3.4 SLIPMOB-2: Blocked by SLIPPLAT-1 🟡 Watch ✔, no Slipstream comment ✔ (comment count 0, checked via the read-only REST API). The panel was **not** visible on SLIPMOB-2 despite "Show for all work items", and had to be opened again from app actions. [03-4a](screenshots/03-4a-slipmob2-panel-not-pinned.jpg), [03-4c](screenshots/03-4c-slipmob2-panel-watch.jpg)

### 4. Rovo agent: PASS
- 4.1 The agent shows as "Slipstream (Jira)" in the agent search, with **no icon** next to the name in the picker list. [04-1a](screenshots/04-1a-agent-search.jpg), [04-1b](screenshots/04-1b-agent-starters.jpg)
- 4.2 "What is at risk across teams right now?" → SLIPPAY-1 Critical, SLIPPAY-3 High, SLIPMOB-1 and SLIPMOB-2 Watch ✔ (about 15 s). [04-2](screenshots/04-2-rovo-at-risk.jpg)
- 4.3 "What will a slip in SLIPPLAT-1 hit?" → Level 1: SLIPPAY-1, SLIPPAY-3, SLIPMOB-2; Level 2: SLIPMOB-1 "projected via SLIPPLAT-1"; teams Payments and Mobile ✔. [04-3](screenshots/04-3-rovo-impact-chain.jpg)
- Extra (needed by the video brief): "What's at risk for release 4.2?" → "I don't have a specific filter for 'Release 4.2', but here are the current cross-team risks across all projects:" followed by the same 4 items. See B3. [04-4](screenshots/04-4-rovo-release-4-2-extra.jpg)

### 5. Finish the demo walkthrough: PASS
- 5.1 "SLIPPLAT-1 moved to sprint 4. 4 alert comment(s) posted." ✔ The button becomes "Simulate slip (last step reached)" (disabled). [05-1](screenshots/05-1-demo-slipped-s4.jpg)
- 5.2 SLIPMOB-2 shows 🟠 High plus one Slipstream comment ✔. The dashboard reads Critical 1, High 3, Watch 0. [05-2b](screenshots/05-2b-slipmob2-panel-high.jpg), [05-2c](screenshots/05-2c-slipmob2-comment.jpg), [05-2d](screenshots/05-2d-dashboard-s4.jpg)
- 5.3 Rewind → "SLIPPLAT-1 is back in sprint 1." ✔ The dashboard after reload shows Critical 0, High 0, Watch 0 ✔. [05-3a](screenshots/05-3a-rewind.jpg), [05-3b](screenshots/05-3b-dashboard-after-rewind.jpg)

### 6. Check connection
- Message: **"Your access works. Teamwork Graph: Using Jira fallback: the last check failed."** It appears in a *green success* box. No consent prompt appeared. [06-2](screenshots/06-2-check-connection-result.jpg)
- Before the check, the status read "Using Jira fallback: not checked yet", and "Dependencies tracked right now: 4" was shown right after Rewind (it showed 0 once the page refreshed). [06-1](screenshots/06-1-integrations-tab.jpg)

### 7. Link made in the UI: PASS
- Linked SLIPMOB-3 "is blocked by" SLIPPAY-3 at 17:19 PKT. [07-2](screenshots/07-2-slipmob3-linked.jpg)
- After about 1 minute, the dashboard showed a new row: 🟠 High, SLIPPAY-3 → SLIPMOB-3, Payments → Mobile ✔. [07-3](screenshots/07-3-dashboard-new-link-high.jpg)
- SLIPMOB-3 got the comment "🟠 High SLIPPAY-3 Saved cards migration: projected 2026-12-21. This issue: planned 2026-12-18." ✔. Its header still says "a blocker of this issue **slipped**" although nothing slipped (see B2). [07-4](screenshots/07-4-slipmob3-comment.jpg)
- Link removed. After about 1 minute the row was gone (counters back to 0) ✔. [07-5b](screenshots/07-5b-dashboard-row-gone.jpg)
- The comment on SLIPMOB-3 stays after the link is removed (expected, but it remains in the demo data).

### 8. MCP admin: found, not enabled
- admin.atlassian.com → one-atlas-lbpl → Apps → Sites → one-atlas-lbpl → Connected apps → **slipstream** (lower-case, DEV) → View app details. [08-1](screenshots/08-1-admin-app-details.jpg)
- The page shows **one** switch: "Expose tools to MCP-compatible apps: Disabled", with an "Enable tools" button and the warning "Enabling this gives access to perform any action the app is capable of, on behalf of users". It does not list the three tools separately, as MANUAL_CHECKS.md says it would. [08-2](screenshots/08-2-admin-mcp-tools-disabled.jpg)
- QA did not click "Enable tools". This org-wide security setting exposes the site to outside AI clients, so the owner should switch it on. It is one click.

## Bugs (functional or wording), with steps to reproduce

**B1. Panel pin does not persist across issues.**
1. On SLIPPAY-1, open the panel and choose ••• → Show for all work items.
2. Open SLIPMOB-2 or SLIPMOB-3. The panel is not shown and has to be opened again via View app actions.

This may be Jira behaviour for dev apps. If it is, MANUAL_CHECKS.md and the README "pin once" instructions should say so. [03-4a](screenshots/03-4a-slipmob2-panel-not-pinned.jpg), [07-1](screenshots/07-1-slipmob3-before.jpg)

**B2. The alert header says "slipped" for a newly created link.**
1. Link SLIPMOB-3 "is blocked by" SLIPPAY-3. Nothing moved.
2. The comment header reads "Slipstream: a blocker of this issue slipped".

Suggested header for new links: "Slipstream: a new blocker puts this issue at risk". [07-4](screenshots/07-4-slipmob3-comment.jpg)

**B3. Rovo cannot answer per release.**
1. Ask "What's at risk for release 4.2?"
2. The answer opens with "I don't have a specific filter for 'Release 4.2'…" and lists everything.

The obvious judge question gets a disclaimer. Fix: add an optional `release`/`fixVersion` filter to `list-at-risk-dependencies`, or have the prompt answer from the Release column. [04-4](screenshots/04-4-rovo-release-4-2-extra.jpg)

**B4. Check connection shows a failure inside a green success box.** "Your access works. Teamwork Graph: Using Jira fallback: the last check failed." No reason is given. Show TWG failure as an info (blue) or warning box and say why it failed (scope? no teams? not available on this site?). [06-2](screenshots/06-2-check-connection-result.jpg)

**B5. Severity colours don't match the agreed spec.** Critical renders as a *light* red lozenge (same weight as High), not **bold red**. High is light red and correct. Watch is light amber, not **bold amber**. At video resolution, Critical and High look almost the same. [02-2](screenshots/02-2-dashboard-badges-zoom.png)

**B6. The baseline empty state reads like setup is missing.** After Rewind, the dashboard says "No at-risk dependencies yet. Watch some projects in Slipstream settings… You can also load the demo data", yet 3 projects are watched and the demo is loaded. With watched projects and 0 risks, it should say something like "✅ All clear: no cross-team dependency is at risk across 3 watched projects (N links tracked)." [05-3b](screenshots/05-3b-dashboard-after-rewind.jpg)

**B7. "Dependencies tracked right now"** showed 4 straight after Rewind and 0 after the next load, so the count may be stale. Minor. [06-1](screenshots/06-1-integrations-tab.jpg)

**B8. Rewind leaves the old alert comments.** I ran the demo twice (QA, then the video capture). After Rewind → Simulate slip (to S3), SLIPPAY-1 shows the new S3 comment *and* the older S4 comment ("now projected 2027-01-01") from the earlier run. Every demo run piles up more comments, and the stale ones contradict the current state. Suggest that Rewind deletes the demo alert comments it posted, or marks them as superseded. Screenshot: [09](screenshots/09-rewind-keeps-old-comment.png). The v1 video masks the older comment.

## UI polish suggestions, ranked by impact on the video

1. **Severity lozenges** (B5): make Critical bold red and Watch bold amber, so the three levels are distinct at a glance. Every scene shows them.
2. **Baseline "all clear" state** (B6): the video's "nothing at risk" beat currently shows a setup hint.
3. **Load time**: settings about 15 s, dashboard about 18 s, panel about 18–25 s of skeleton. The video will cut these out, but judges trying the app will notice. Consider rendering the counters first and showing the skeleton per section.
4. **Getting started banner** on the dashboard: a large pink box with a full-width "Got it" button pushes the content down 170 px. Make it collapsible or compact, and hide it once projects are watched. In the video it takes a third of the screen.
5. **Panel order**: the yellow "🟡 Watch items" box sits *above* "Blocked by", so the first thing a viewer reads on SLIPPAY-1 (a Critical item) is a Watch explanation. Put Blocked by / Critical first and the Watch note under "Blocking other teams". There is also an empty gap between "Team data" and "Teams affected".
6. **Demo data persona**: every item is assigned to "field-demo-bot", so comments say "@field-demo-bot … Owner of the blocker: @field-demo-bot", and the same bot is both the alerted person and the owner. Seed distinct display names per team (for example Platform lead, Payments dev) if possible. At least the Jira **Priority** of the demo stories should not all be "Critical": a Watch item showing "Priority: Critical" in Jira's sidebar confuses the story.
7. **Tab spacing**: in Settings and on the dashboard, the tab content sits flush under the tab underline with no top padding ("Demo data" and "Teamwork Graph" headings touch the tabs, and Team view rows touch the tab bar).
8. **Slips, last 14 days**: 13 rows of "no slips" and one tiny bar. A small bar chart, or "1 slip in the last 14 days (today): SLIPPLAT-1 +14 days", would look better on camera.
9. **Team view** is a plain list. A 3×3 Platform/Payments/Mobile matrix with coloured cells would sell "across three teams" (README already calls it a matrix).
10. **Demo tab wording**: "2 alert comment(s) posted" should be "2 alert comments posted", and "is slipped to sprint 3" should be "has slipped to sprint 3". Add a spinner or "Simulating…" label on the button while it runs. The "Save settings" button on the Demo tab (and Integrations tab) is confusing because nothing there needs saving.
11. **Icons**: the issue panel and app-actions menu use the generic Atlassian placeholder icon (DECISIONS #12), and the Rovo agent picker shows no icon next to "Slipstream (Jira)". The app shows as lower-case "slipstream" in admin Connected apps.
12. **At-risk table**: column widths change with content (the 1-row table becomes narrow), and the Release column is empty for Mobile rows although their epic is "Mobile release 4.2".
13. **"Stale blockers 4"** counter has no explanation. Add a tooltip, or drop it from the counter row.

## Incident during QA (my error, reverted)

In check 4 I typed "Slipstream" while focus was still on the SLIPMOB-2 issue page. Jira's keyboard shortcut "i" assigned SLIPMOB-2 to the site owner at 07:07:59 (UTC-5). The changelog shows it back on field-demo-bot at 07:08:05. I verified (read-only REST) that the assignee is field-demo-bot, there are no comments, and the watchers are unchanged. [04-0](screenshots/04-0-INCIDENT-typing-hit-jira-shortcuts.jpg)

## State left behind

The demo is rewound to sprint 1 (baseline). The test link SLIPMOB-3 → SLIPPAY-3 was removed. The Slipstream comments from checks 1, 5 and 7, and from the video capture run, remain on SLIPPAY-1, SLIPPAY-3, SLIPMOB-1, SLIPMOB-2 and SLIPMOB-3 (Rewind does not remove them; see B8). The dashboard's "Getting started" banner was dismissed ("Got it") during the video capture. The MCP tools switch is still Disabled.
