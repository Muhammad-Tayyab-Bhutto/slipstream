# Manual checks

These need a person in a web browser. You do not need any technical knowledge. Do them in the order below, at any time. After each check, copy the **Paste back** line, fill it in, and send it to me. Please also send a screenshot of each page you look at in checks 1 to 5. I polish the screens from those. I keep working meanwhile.

Before you start:

- Use a desktop browser (Chrome, Edge, Firefox or Safari), signed in to https://one-atlas-lbpl.atlassian.net as a Jira administrator.
- "Settings page" below always means: click the **gear icon** (⚙, top right) → **Apps**. Then, in the left-hand list, click **Slipstream settings**.
- "Dashboard" always means: open **Apps** (in the top bar, or in the left sidebar) → **Slipstream dashboard**.
- If Jira ever shows a box asking you to allow or approve access for Slipstream, click **Allow** (or **Accept**), and tell me you saw it.

The demo data (projects SLIPPLAT, SLIPPAY and SLIPMOB) is already loaded and at its starting point.

---

## 1. Demo tab

1. Open the settings page. Click the **Demo** tab.
   - Expected: a green label **ready**, and the text "SLIPPLAT-1 (Auth token service v2) is planned for sprint 1."
2. Click **Simulate slip (to S3)**. Wait for the message.
   - Expected: a green message like "SLIPPLAT-1 moved to sprint 3. 2 alert comments posted." The text above the buttons now says "has slipped to sprint 3".
3. Leave the demo at this step: checks 2, 3 and 4 need it.

**Paste back:** `1: ok`, or `1: step <number> showed <what you saw>`

---

## 2. Dashboard

1. Open the dashboard.
   - Expected, top row of numbers: **🔴 Critical 1**, **🟠 High 1**, **🟡 Watch 2**, No ETA 0.
   - Expected, a short line under the numbers that begins "🟡 Watch items are not late yet".
2. Look at the table under **At-risk dependencies**.
   - Expected: 4 rows, in this order: SLIPPAY-1 (Critical), SLIPPAY-3 (High), then SLIPMOB-1 and SLIPMOB-2 (both Watch, shown with an amber or yellow label).
   - Every row's "Blocker" column says SLIPPLAT-1, except SLIPMOB-1, whose blocker is SLIPPAY-1 and whose date says "(via SLIPPLAT-1)".
3. Click the **Team view** tab.
   - Expected: Platform → Payments and Platform → Mobile both appear.

**Paste back:** `2: ok`, or `2: step <number> showed <what you saw>`

---

## 3. Issue panel

1. Open https://one-atlas-lbpl.atlassian.net/browse/SLIPPAY-1
2. Find the **Dependency risk** panel. If it is not visible, look for a Slipstream icon or a **Dependency risk** button near the top of the issue (sometimes under the **•••** menu or an **Apps** button), and click it. If Jira offers **Show for all work items** (or similar), click it, so the panel stays visible on every issue.
   - Expected: "**Blocked by (1)**" with SLIPPLAT-1 and a red **🔴 Critical** label, and "**Blocking other teams (1)**" with SLIPMOB-1 and an amber **🟡 Watch** label.
   - Expected: a line "Teams affected: Mobile", and a yellow box titled "🟡 Watch items".
   - Expected: under SLIPPLAT-1, a line that starts "Who to talk to (Platform team)" and names the assignee.
3. Scroll down the issue to its comments.
   - Expected: one comment from Slipstream that starts "Slipstream: a blocker of this issue slipped", with 🔴 Critical, the new date of SLIPPLAT-1 and its old date in brackets ("was ...").
   - Expected: the line "Owner of the blocker: ..." ends with "(Platform team)".
4. Open https://one-atlas-lbpl.atlassian.net/browse/SLIPMOB-2
   - Expected: the panel shows SLIPPLAT-1 under "Blocked by" with **🟡 Watch**. There is **no** Slipstream comment on this issue (Watch items do not get comments).

**Paste back:** `3: ok`, or `3: step <number> showed <what you saw>`

---

## 4. Rovo agent (only if your site has Rovo)

1. Click **Rovo** or **Chat** in the top bar. In the agent list, search for **Slipstream**.
   - If there is no Rovo or Chat button at all, skip this check and paste back `4: no Rovo`.
2. Choose the Slipstream agent and click the suggestion "What is at risk across teams right now?" (or type it).
   - Expected: an answer that lists SLIPPAY-1 as Critical, SLIPPAY-3 as High, and the two SLIPMOB issues as Watch.
3. Ask: `What will a slip in SLIPPLAT-1 hit?`
   - Expected: it lists SLIPPAY-1, SLIPPAY-3 and SLIPMOB-2 at level 1, and SLIPMOB-1 at level 2, with the teams Payments and Mobile.

**Paste back:** `4: ok`, `4: no Rovo`, or `4: step <number> said <the answer, roughly>`

---

## 5. Finish the demo walkthrough

1. Open the settings page → **Demo** tab. Click **Simulate slip (to S4)**.
   - Expected: a message saying 4 alert comments were posted.
2. Open https://one-atlas-lbpl.atlassian.net/browse/SLIPMOB-2
   - Expected: the panel now shows **🟠 High**, and there is now one Slipstream comment.
3. Back on the **Demo** tab, click **Rewind**.
   - Expected: "SLIPPLAT-1 is back in sprint 1." The dashboard numbers go back to 0 for Critical, High and Watch (reload the dashboard page to see it).

**Paste back:** `5: ok`, or `5: step <number> showed <what you saw>`

---

## 6. Connection check as you

This tells me whether Slipstream can read Jira with your own permissions and use Teamwork Graph team data. It turns those features on.

1. Open the settings page. Click the **Integrations** tab.
2. Click **Check connection**. If Jira asks you to allow access, click **Allow**, then click **Check connection** again.
3. A message appears under the button.

4. Only if the message says **Connected**: open https://one-atlas-lbpl.atlassian.net/browse/SLIPPAY-1 and reload it.
   - Expected: under SLIPPLAT-1, the "Who to talk to" line now says "from Teamwork Graph" and may list more people. If your site has no Atlassian teams set up, it stays as before.

**Paste back:** `6: <the exact message under the button>`, and if you did step 4: `who to talk to line: <the text of that line>`

---

## 7. A link you make yourself is noticed

1. Open https://one-atlas-lbpl.atlassian.net/browse/SLIPMOB-3
2. Find **Link work item** (or **Link issue**, or the chain-link icon) near the top. Choose **is blocked by**, type `SLIPPAY-3`, select it, and click **Link**. Note the time.
3. Wait one minute, then open the dashboard (reload it if it is already open).
   - Expected: a new row with SLIPPAY-3 as the blocker and SLIPMOB-3 as the blocked issue, marked **🟠 High**.
4. Go back to SLIPMOB-3 and reload it.
   - Expected: a new Slipstream comment on SLIPMOB-3 about SLIPPAY-3.
5. Remove the link again: hover over the SLIPPAY-3 link on SLIPMOB-3, click the **×** or **Remove**, and confirm. Wait one minute and reload the dashboard.
   - Expected: the SLIPPAY-3 → SLIPMOB-3 row is gone.

**Paste back:** `7: ok, linked at <time and time zone>`, or `7: step <number> showed <what you saw>`

---

## 8. Outside AI tools can use Slipstream (optional, needs an organization admin)

This lets an AI tool outside Atlassian (for example Claude or another MCP client) ask Slipstream the same questions as the Rovo agent.

1. Open https://admin.atlassian.com and choose your organization.
2. Go to **Apps** → **Sites** → **one-atlas-lbpl** → **Connected apps**.
3. Click **Slipstream (development)** to open its details. Find the section about tools or MCP, and turn on the three tools: **Get dependency risk**, **List at-risk dependencies**, **Get impact chain**. Save.
   - If you cannot find this section, stop and tell me what the app details page shows.

**Paste back:** `8: tools on`, or `8: could not find it, the page shows <headings you see>`

---

If something looks wrong, a short description is enough: what you clicked, what you expected, what you saw. You can always get the demo back to its starting point with **Demo → Rewind**. Or click **Reset demo**, confirm, wait for "not loaded", then click **Load demo data** and wait about two minutes for "ready".
