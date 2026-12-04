# Manual checks (need you in a browser)

Do these when convenient. Paste back exactly what is asked. I keep working meanwhile and switch features on after you confirm.

## 1. Connection check as you (blocks: Teamwork Graph, user-level visibility)

1. Open Jira, **Apps → Slipstream settings** (https://one-atlas-lbpl.atlassian.net/jira/settings/apps ... pick "Slipstream settings"), tab **Integrations**.
2. If Jira asks you to approve app access, click **Allow / Grant**.
3. Click **Check connection**.
4. Paste back: the exact message that appears under the button.

## 2. The three pages render and look sane (blocks: nothing; I fix what you report)

1. **Dashboard**: Jira top bar → **Apps → Slipstream dashboard**. You should see six counters, a table with 2 rows (MOBL-58 → PLAT-33510 and PLAT-33510 → MOBL-59, both High), tabs "Team view" and "Slips, last 14 days", and the "Getting started" card.
2. **Issue panel**: open https://one-atlas-lbpl.atlassian.net/browse/PLAT-33510, find the Slipstream button in the issue's top bar (an icon, or the **...** menu), click it. Admins can then choose **Show for all work items**. You should see "Blocked by (1)", "Blocking other teams (1)", the impact chain toggle, and buttons Explain risk, Notify blocker owner, Mark accepted risk.
3. **Settings**: Apps → Slipstream settings. Tabs: What to watch, Thresholds and alerts, Integrations. MOBL and PLAT should be selected.
4. Paste back: "dashboard ok / issue panel ok / settings ok", or for each problem: what you saw (and a screenshot description if useful).

## 3. A user-made link fires the trigger (confirms link events for real users)

1. Open MOBL-61, **Link work item** → **is blocked by** → `PLAT-33510` → Link.
2. Wait 1 minute, then paste back: `done at HH:MM` (say which time zone).

## 4. The Demo tab works in the browser (blocks: nothing; I fix what you report)

The demo data is already loaded on the dev site (the backend ran it as the app). To check the buttons:

1. Apps → **Slipstream settings** → tab **Demo**. It should say `ready` and "SLIPPLAT-1 (Auth token service v2) is planned (sprint 1)."
2. Click **Rewind** if it is enabled, then **Simulate slip (to S3)**. Open https://one-atlas-lbpl.atlassian.net/browse/SLIPPAY-1: there should be one red "a blocker of this issue slipped" comment.
3. Click **Simulate slip (to S4)**, then **Rewind**.
4. Optional: **Reset demo** → confirm → wait until it says `not loaded` → **Load demo data** → wait about a minute until `ready`.
5. Paste back: "demo tab ok", or what you saw instead.
