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
- **Durable automation** (`durable-automation.ts`, closure slice B) —
  persistent job definitions/run history in a checksum-sealed store,
  scheduler tick with missed-run recovery (run-once collapse or
  skip), durable retry/backoff, pause/resume/cancel, dead-letter with
  requeue, crash recovery of orphaned running runs, append-only
  audit, and built-in freshness / failed-import / snapshot /
  risk-monitor / report / backup-verification /
  reconciliation-exceptions evaluators over caller-supplied
  observations (missing evidence alerts, never passes). External
  notification intents require an active consent record and an
  injected delivery adapter; otherwise alerts stay local records.
  `createAutomationRouteHandler` is the server-route-ready adapter
  (`/api/v1/automation/...`) for the dashboard server to mount.
- **In-process timer** (`in-process-timer.ts`, WP30-17 ruling B) —
  while the host process runs, an allowlist-scoped scheduler tick
  every exactly 3,600s (cadence is ruled, not configurable; first
  tick at start + 1h, no start-up burst). Only the five safe local
  templates may auto-run: `data-freshness-check`,
  `snapshot-capture-prompt` (prompt record only — no snapshot is
  captured), `backup-verification` (non-destructive; never deletes
  or rotates), `reconciliation-report`, and `renewal-lookahead`
  (owner-entered `lookaheadWindowDays`; local report only). Jobs of
  any other kind, jobs carrying external-notification consent, and
  jobs missing a required owner-entered input are refused at
  definition (`defineAllowlistedTimerJob`) and again at every tick
  (legacy jobs are listed in `status().refusedJobs` with reasons,
  never auto-run). Manual tick/run-now are unchanged. Pause/resume
  are owner controls persisted in the durable store (`timerPause`,
  audited `timer.paused`/`timer.resumed`) so a pause survives
  restart and side-store backup/restore of
  `durable-automation.json`; `start()` under a restored pause
  schedules nothing until explicit `resume()`, and `stop()` (host
  shutdown) never clears a persisted pause. Legacy stores without
  `timerPause` load unpaused (preserve-if-absent); a malformed
  pause record is corruption and is refused, never silently
  unpaused. Jobs due while the timer was off/paused are reported
  once per job in `status().missedReports`, then each job's own
  misfire policy applies — no catch-up burst. Overlap is guarded
  in the timer and by the scheduler's dispatch conflict (17-0
  serialisation); one server process per automation store —
  cross-process tick safety is not claimed.

    **Classification: PARTIAL — package implemented+tested, timer
    unwired.** The shipped server still ticks only via explicit
    `POST /api/v1/automation/tick` and its startup banner ("no
    timer") stays truthful until the wiring slice lands. First
    tick at start + 1h (no start-up burst) and snapshot
    prompt-only are the §9.5 **recommended, not yet owner-decided**
    defaults, implemented fail-closed; the wiring slice must record
    the owner's §9.5 decision before/at wiring and must not enable
    automatic snapshot capture without explicit confirmation.

    Opt-in host wiring (WP30-17-B, the last `serve.mjs` slice,
    after the goals route merges; not wired in this package prep
    slice): construct `createAutomationTimer({ automation })` over
    the server's existing durable automation instance, `start()`
    after listen (respecting a restored pause), `stop()` on
    graceful shutdown without breaking the second-signal contract
    (the interval handle is also `unref`ed), update the startup
    banner to state the 1h cadence + allowlist + one-server
    assumption, and surface `status()` (last/next tick, missed,
    refused, dead-letter via the existing route) in the review
    desk with pause/resume and manual tick retained through the
    same guard. The renewal-lookahead observation provider must
    derive events read-only from the obligations calendar and the
    local (IST) calendar date; until it exists the builtin handler
    reports honest `evidence-missing`, never a fabricated pass.
