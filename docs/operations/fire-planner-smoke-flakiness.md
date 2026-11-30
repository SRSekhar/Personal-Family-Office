# FIRE-planner browser smoke flakiness — findings (cycle 3, 2026-11-30)

Status: **No genuine defect reproduced; no test weakened.** One test-strength
fix applied (see below). The exact CI failure cause is unobservable from
this environment.

## The incident

- CI run **46355421535** (run #2193), head `9f36a710` (merge of PR #469),
  created 2026-11-30T04:46:59Z, conclusion `failure`.
- Step-level evidence from the public GitHub Actions API (jobs endpoint):
  steps 1–23 all `success` — including Lint, Typecheck, Build packages,
  Run tests, the storage benchmark, and Chromium install — step 24
  **"Verify FIRE planner in a real browser"** `failure`; steps 25–26
  (statement-reconciliation and backtesting-backup smoke tests) `skipped`.
  The failure is therefore isolated to the FIRE smoke step, not to the
  build, tests, or lint.
- The identical tree passed CI #2192 on the PR head `6aabe834` six minutes
  earlier (`git diff 6aabe834 9f36a710` empty, per the cycle-2 handoff; the
  merged diff touches no dashboard or browser code). Main CI has been green
  since (#2203 on `d6727d5f`, #2205 on `0849b442`).
- The exact browser error is **unobservable here**: CI job logs return 403
  through the public API, and no workflow re-run tool is exposed to this
  environment. Earlier intermittent CI failures (runs 46350047831, 46346863862) follow the same pattern.

## What was checked in the smoke script

`scripts/dashboard/fire-planner-browser-smoke.mjs` (3,778 lines) is a
single sequential monolith covering the whole dashboard — import/restore,
FIRE planner, Goal Tracker, budgets, persistence/retry, allocation and
concentration policies — in one page and one browser context, with no
per-section retry. Any single transient failure fails the whole CI step.

Load-sensitive points inventoried:

- **Six `networkidle` navigations** (`page.goto(..., { waitUntil:
'networkidle' })`), each with Playwright's default 30 s timeout.
  `networkidle` requires 500 ms with zero network connections; on a loaded
  `ubuntu-latest` runner (this step runs after the full test suite and a
  Chromium install in the same job) a slow load can exceed it.
- **Dozens of `waitForFunction` / `waitForEvent` calls** with the default
  30 s timeout, plus these explicit tight timeouts:
    - 5 s toast wait after a restore failure (line 2235);
    - 10 s waits (lines 3264, 3679, 3731);
    - 20 s wait for the "paused after retries" status (line 3715).
- **Retry-limit path (line 3715) checked, not the culprit on paper:**
  `DATABASE_AUTO_SAVE_RETRY_DELAYS_MS = [1000, 2000, 4000]` in
  `apps/dashboard/app.js` — 7 s of backoff plus four local PUT round-trips
  against a 20 s budget, roughly 3x headroom. Under extreme runner load it
  could still be tight, but nothing in the code makes it the likely cause.
- **Stale-comparison-download race checked, not a failure race:**
  invalidation is synchronous on the `input` event
  (`apps/dashboard/app.js:2864` clears `lastComparisonReportScenarios`
  immediately), and Playwright `fill()` dispatches `input` before
  returning, so the click at line 558 cannot race ahead of invalidation.
  `downloadFireReport` returns early with a toast when the scenario list
  is empty (`app.js:305`), so no download can legitimately occur after
  invalidation.

## Fix applied this cycle (strengthening, not weakening)

The negative assertion at line 556 waited only **1 second** for a stray
download after clicking the invalidated comparison-report button:

```js
const staleComparisonDownload = page.waitForEvent('download', { timeout: 1000 });
```

On a loaded runner a genuinely erroneous download could fire after that
1 s window and be missed — a false pass, not a false failure. The window
is now **5 seconds** with an explanatory comment. The assertion itself is
unchanged (it still requires that no download occurs); it only observes
longer, so it can only catch more real bugs, never fewer. This does not
explain the CI #2193 failure (a false-pass race cannot cause a failure)
and is not claimed to fix it.

## What was NOT changed, and why

- No timeout was loosened and no assertion was weakened: without the CI
  logs there is no evidence pointing at a specific wait, and loosening
  timeouts blindly would mask a real regression.
- The script was not split and no CI retry was added: both are reasonable
  mitigations, but they change CI behaviour and belong to the coordinator /
  owner, not to a workstream acting on an unreproduced flake.
- The smoke test could not be run locally: no Playwright/Chromium is
  available in this sandbox (same limitation as earlier cycles; CI covers
  it).

## Recommendation (retry / monitoring)

1. **On recurrence, re-run the failed CI job once** (GitHub UI "Re-run
   failed jobs", or `gh run rerun <run-id> --failed`). A single pass on
   re-run confirms infrastructure flake; a second failure on the same step
   should be treated as a real defect and investigated with the CI logs,
   which are readable from the GitHub UI even though the public API
   returns 403 here.
2. **Monitor:** if the FIRE smoke step fails again on a different tree,
   treat it as systemic, not one-off. The next step then is to split the
   3,778-line monolith by area (FIRE / persistence / policies) so one
   transient failure does not fail unrelated coverage, or to add a
   step-level retry of the smoke command in `ci.yml` — retrying the
   command, never the assertions.
3. **Do not** weaken assertions, raise timeouts globally, or delete
   coverage in response to a single unreproduced failure.
