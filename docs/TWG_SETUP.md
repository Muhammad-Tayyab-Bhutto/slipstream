# Teamwork Graph setup

Slipstream works without Teamwork Graph. When Teamwork Graph is connected, teams and "who to talk to" members come from Atlassian's own team data, instead of the Jira Team field or the team names you typed in Settings.

## What Slipstream uses

Only **curated queries**. These need no registration and no persisted queries:

| Query                           | Used for                                                                                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `echo`                          | Proves the API is reachable (connection check).                                                                                 |
| `atlassianUserInTeams(userId)`  | Finds which teams an assignee belongs to (up to 25). When the issue also has a Jira Team field, the matching team is preferred. |
| `atlassianTeamMembers(teamAri)` | Lists that team's members (up to 10 are kept) for "who to talk to". If this call fails, the team is still used.                 |

Scopes: `read:graph:user:atlassian` and `read:graph:team:atlassian`. Both are requested at install.

## Turning it on

1. Make sure your organisation has teams set up in Atlassian (the **Teams** app). A site without teams returns empty results.
2. Open Jira → gear icon → **Apps** → **Slipstream settings** → **Integrations**.
3. Click **Check connection**. If Jira asks you to allow access, click **Allow**, then check again.
4. The result is shown under the button and remembered for 30 days:

   | Result                          | Meaning                                                                          |
   | ------------------------------- | -------------------------------------------------------------------------------- |
   | **Connected**                   | Teams now come from Teamwork Graph. The panel shows "Team data: Teamwork Graph". |
   | Teamwork Graph returned nothing | The scopes are not granted, or there is no team data. The Jira fallback is used. |
   | Needs a signed-in user to check | The check ran without your user context. Reload the page and try again.          |
   | The last check failed           | A temporary error. Try again.                                                    |

## Who to talk to

For each blocker, Slipstream names the blocking team and the people to ask about the date:

|                          | Issue panel and Rovo                                      | Alert comment                                                                                |
| ------------------------ | --------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Teamwork Graph connected | The assignee, then up to 5 other team members, by name    | Mentions the assignee and up to 3 other members (the person being alerted is never repeated) |
| Jira fallback            | The assignee, or, if nobody is assigned, the project lead | The same                                                                                     |

Comments are posted in the background, where Teamwork Graph cannot be called. They therefore use the members cached the last time someone opened a panel, the dashboard or a Rovo answer for that assignee (kept 24 h). With no cache, the Jira fallback is used.

## How it behaves

- Teamwork Graph can be called only as a signed-in user (a Forge rule). It is used in the issue panel, the dashboard, the settings check and the Rovo actions.
- Results are cached for 24 hours. Background work (Jira events, the daily recompute) uses that cache. When nothing is cached, it uses the Jira fallback.
- Fallback order: Teamwork Graph → Jira **Team** field → the project's team name in Settings → the project itself (each project counts as its own team).
- If a Teamwork Graph call fails, Slipstream falls back for that request and keeps working. The UI always shows which team source was used.
