# Manual checks (need you in a browser)

Do these when convenient. Paste back exactly what is asked. I keep working meanwhile, and I switch features on after you confirm.

## 1. asUser works from the spike page (blocks: Teamwork Graph, user-context features)

1. Open https://one-atlas-lbpl.atlassian.net/jira/apps/71a9e2f8-ba82-4617-b060-d89f13a17156/78669a9d-1c7e-4803-8fdf-bbdb7d54c96c
2. If a banner or dialog asks for permission ("Allow access" / "Grant"), click it.
3. Key `PLAT-33510`, value `2026-12-22`, press **Set due date (as me)**.
4. Paste back: the exact text shown under the buttons.
5. Then press **Teamwork Graph probe** and paste back that text too.

## 2. A user-made link fires the trigger (blocks: nothing, confirms link events and ignoreSelf for users)

1. Open MOBL-61, click **Link work item**, choose **is blocked by**, pick `PLAT-33510`, save.
2. Paste back: `done at HH:MM` (UTC or local, say which).
