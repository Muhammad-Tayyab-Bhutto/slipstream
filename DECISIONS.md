# Decisions

One line each: decision, reason, how to undo. Newest last.

1. New edges found by a plain refresh or the daily recompute are a baseline and never alert; only a slip, a worsening, or a just-created link alerts. Reason: enabling a watched project on a site with existing risky links must not flood it with comments. Undo: treat `kind: 'new'` as alertable in `src/alerts/policy.ts`.
2. Alert comments are grouped per dependent: one comment lists every edge that is due for that issue, plus the "Also changed" carry-over. Reason: avoids several comments in one minute and keeps the cooldown meaningful. Undo: post per edge in `drainOutbox`.
3. The outbox is the `alert` entity with outcome `queued` (new attributes added to the entity; they can only be added). Rows are written before the edges so a crash can only repeat work, never lose an alert. Undo: n/a (schema is additive).
4. Outbox retries use the queue (delay up to 900 s per hop) with backoff 30 s, 2 min, 10 min, 30 min, 2 h, then the row is `failed`. Reason: bounded retries, no polling job. Undo: change `BACKOFF_SECONDS` in `src/storage/alerts.ts`.
5. Posting is at least once: a crash between posting and recording `sent` can duplicate one comment. Reason: Jira offers no idempotency key for comments. Undo: add a hidden marker and check existing comments before posting.
6. Blocker "owner" in a comment is its assignee, else "unassigned" (no project-lead lookup yet). Reason: one fewer API call and scope. Undo: add `GET /project/{key}` lead lookup in `drainOutbox`.
7. The dependent's mention is its assignee, else its reporter, else none. Reason: matches the spec (R4.3).
8. The daily recompute pushes batches of 10 issues to the queue instead of analysing inline. Reason: stays inside the 120 s consumer limit and checkpoints naturally. Undo: raise `RECOMPUTE_BATCH`.
