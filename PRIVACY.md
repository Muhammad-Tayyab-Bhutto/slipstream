# Slipstream privacy policy

Last updated: 4 December 2026

Slipstream is an Atlassian Forge app for Jira Cloud, published by Muhammad Tayyab Bhutto, an independent developer. This page explains what data the app uses and stores.

## Where data lives

- Slipstream runs entirely on Atlassian's Forge platform ("Runs on Atlassian").
- It makes **no calls outside Atlassian**: no external servers, analytics or third-party services.
- Everything it stores is kept in **Forge storage**, inside Atlassian's infrastructure, scoped to the Jira site where it is installed.
- The developer has no access to your Jira data.

## What the app reads

To find cross-team dependency risk, Slipstream reads, with the permissions you approve at install:

- work items in the projects an admin chooses to watch;
- their links, sprints, fix versions, due dates and status;
- project details, such as the project lead.

When the Teamwork Graph integration is switched on, it also reads which teams a user belongs to.

## What the app stores

In Forge storage, Slipstream keeps:

- **dependency data:** issue keys, dates and risk levels for "blocks" links;
- **slip and alert history:** which dependency changed, when, and the alert sent;
- **Atlassian account IDs:**
  - in the alert history, to record whom an alert comment mentioned;
  - in a team cache that is kept for 24 hours, to name "who to talk to" on the blocking team;
- **settings** chosen by a Jira admin.

Slipstream does **not** store names, email addresses, work item summaries or comment text.

Slip and alert records are deleted automatically after **30 days**. Cached team data expires after **24 hours**.

The app's logs contain no names, emails, account IDs, summaries or comment text.

## What the app writes to Jira

Slipstream posts alert comments on blocked work items, mentioning the assignee and the blocker's owner. These comments are ordinary Jira content. They stay in Jira, under your site's own retention rules, until someone deletes them.

The optional demo creates three demo projects. "Reset demo" deletes them.

## AI features

The Slipstream Rovo agent and the MCP tools use Atlassian Rovo. Questions and answers are handled by Atlassian under Atlassian's own terms. Slipstream's actions are read-only and return the same data as the issue panel.

## Data deletion

When Slipstream is uninstalled, Atlassian deletes the app's Forge storage according to the Forge platform's data retention. Alert comments already posted in Jira are not removed automatically.

## Contact

Questions or requests: https://github.com/Muhammad-Tayyab-Bhutto/slipstream/issues
