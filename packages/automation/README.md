# @pfo/automation

Local, deterministic automation for PFO OS (Mission R Day 8).

- **Event registry** (`event-registry.ts`) — event types are registered
  with declared payload keys before emission; unknown events, undeclared
  keys and secret-looking keys are refused.
- **Workflow execution** (`workflow.ts`) — ordered steps with bounded
  retry/backoff, injectable clock/sleep, fail-closed handler checks,
  skipped steps after failure, and a local failure-alert record.
- **Scheduled-job contracts** (`scheduled-jobs.ts`) — interval (anchored)
  and daily-at (explicit fixed UTC offset) schedules; pure next-run and
  due/misfire computation. Firing remains the host scheduler's job.
- **Alert rules** (`alert-rules.ts`) — allocation drift, stale data,
  failed import and backup-verification rules evaluated purely from
  observations; missing/future-dated evidence alerts instead of passing.
- **Audit history** (`audit-history.ts`) — append-only SHA-256
  hash-chained log; tampered or reordered histories are refused.

## Boundaries

- **No external sends.** Alerts are local records (`channel:
'local-record'`); any other channel is refused until an
  owner-approved delivery integration exists.
- No invented thresholds, timezones or schedules: every budget, band,
  anchor and UTC offset comes from the caller's definition.
- Deterministic: evaluation depends only on explicit inputs and an
  explicit `asOf`/clock.
