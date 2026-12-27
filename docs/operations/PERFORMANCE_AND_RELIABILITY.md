# Performance, scalability and reliability

Measured 2026-12-20 on the development sandbox (shared CPU, other
agents running — treat single samples as indicative and compare
medians of repeated runs on target hardware). Synthetic data only;
no household data was used or logged.

## How to measure

```bash
pnpm build && node scripts/dashboard/prepare-calculators.mjs
node scripts/ops/benchmark-scale.mjs --transactions 100000 --json
node scripts/ops/benchmark-workspace.mjs --records 10000 --transactions 100000 --json
```

`benchmark-scale` verifies counts and headline figures after every
step (validation, CSV export/parse, FIFO analysis, save/read,
integrity, online backup, restore drill) and fails instead of
reporting a fast wrong answer. Both drills run in isolated temp
directories and never touch the live database.

## Baseline at 100,000 transactions (10,000 records, 27.5 MiB payload)

Before this work (main `e03e26ba`):

| Operation | Before | After |
| --- | ---: | ---: |
| FIFO analysis, 50k buys + 50k sells | ~76,000 ms | ~1,000 ms |
| Workspace validation (inside every save/read) | ~5,300 ms | ~620 ms |
| Investment CSV parse (21 MiB) | ~5,700 ms | ~1,380 ms |
| Investment CSV export | ~3,400 ms | ~1,600 ms |
| Save workspace | ~7,800 ms | ~2,550 ms |
| Read workspace | ~7,900 ms | ~1,720 ms |
| Online backup | ~15,500 ms | ~2,920 ms |
| Restore drill | ~8,700 ms | ~1,390 ms |
| Integrity check | ~89 ms | ~77 ms |

The payload cap (owner ruling 8A) is 32 MiB; the 100k-transaction
synthetic workspace leaves ~4.5 MiB headroom. The benchmark prints
headroom on every run — that figure is the early-warning signal for
the next cap review, not a reason to raise the cap silently.

Ruling 5A (2026-12-21): single-payload retained; dashboard and
monitoring warn at 80% of cap (critical at 95%). Re-benchmark that
day (sandbox shared CPU): payload 28,829,087 B = 85.9% of cap,
validate 1715 ms, save 2135 ms, read 962 ms, online backup
3926 ms, restore 1413 ms. See
docs/architecture/ADR-0006-single-payload-capacity.md; normalization
is the documented future scaling option.

## What was slow, and the fixes

1. **Quadratic FIFO lot consumption** (ledger and tax-lot engines).
   Every sale/transfer rescanned all previously consumed lots and
   re-reduced the open quantity over every lot: O(lots²). Both
   engines now keep a per-position lot cursor (lots before it can
   never regain quantity) and a maintained open quantity, so
   consumption is linear in lots touched. Tax-lot transfers
   tombstone the source entry instead of `splice`/`indexOf`.
   Semantics are preserved: cost-basis summation order is
   unchanged, tolerance handling is unchanged, and scale
   regression tests assert exact realised gains at 20–30k lots.
2. **Canonical timestamp validation.** The
   `Date.parse` + `new Date` + `toISOString` round-trip ran 2–3
   times per transaction and was ~36% of validation CPU.
   `apps/dashboard/canonical-timestamp.js` validates the common
   24-character canonical shape arithmetically (including
   leap-year month lengths) and falls back to the original
   round-trip for any other shape, so no verdict changes. An
   equivalence sweep against the reference implementation is in
   `apps/dashboard/tests/canonical-timestamp.test.js`.
3. **CSV parsing** concatenated fields character by character.
   `parseRows` now copies whole substrings between structural
   characters; the state machine and error messages are unchanged.
   Export builds lines directly instead of nested per-cell arrays.

## Wave H3 audit (2026-12-25, synthetic, shared sandbox CPU)

Hot paths beyond the scale benchmark were profiled with diverse
synthetic data (many accounts/instruments, statement rows,
checkpoints, drawdown observations). FIFO/tax analysis, payload
parse/serialize, import duplicate detection and the render caps
were already linear. The quadratic / repeated-full-payload paths
found and fixed, with before → after on the same fixtures:

| Operation | Before | After |
| --- | ---: | ---: |
| Statement reconcile, 1,000 rows × 100k ledger | ~9,900 ms | ~320 ms |
| Statement evidence, 24 statements × 100 rows × 100k ledger | ~29,000 ms (est.) | ~1,260 ms |
| Cash trace, 100k entries × 600 checkpoints | ~2,500 ms | ~50–90 ms |
| Drawdown completeness, 12 observations × 100k ledger | ~8,700 ms | ~4,300 ms |

1. **Statement candidate scan** re-filtered the whole ledger twice
   per statement row: O(rows × ledger). Candidates are now indexed
   once by external reference and by instrument/type/date (ledger
   order preserved, so claim/ambiguity behaviour is unchanged), and
   a batch of statements validates the ledger, builds the
   correction-netted view and builds the index once. The remaining
   evidence-batch cost is mostly the unmatched-ledger listing each
   report carries.
2. **Cash-trace checkpoints** re-filtered and re-summed every entry
   per statement. Checkpoints now advance one pointer over the
   date-sorted entries and read the running integer-paise balance.
   Cash-collection validation's opening-baseline check likewise
   groups earliest linked dates instead of rescanning the ledger
   per cash account.
3. **Drawdown series** re-validated snapshots + ledger + cash for
   every observation (and again for external flows). A completeness
   validator now validates each collection once for the series;
   per-observation FIFO requirements still run per observation,
   which is the remaining ~0.36 s per observation at 100k and is
   inherent to the bitemporal replay. The cash roll-forward inside
   requirements groups by cash account instead of rescanning.
4. **Consolidated-performance snapshot dates** replay the full
   ledger per distinct date; duplicate dates now share one replay.

Scale regression tests assert exact counts/balances at 100k (with
generous timeouts a quadratic regression cannot meet) and
operation-count guards assert single validation across batches.

## Budgets (guardrails, not SLAs)

At 100k transactions on comparable hardware, investigate if a
median-of-3 run exceeds roughly: validation 2 s, CSV parse/export
4 s each, FIFO analysis 4 s, save/read 6 s each, online backup
8 s. The scale regression tests use a generous 15 s bound so
loaded CI does not flake while a quadratic regression (which is
10–50× slower) still fails.

## Monitoring and health

- `GET /api/v1/health` — liveness only, body exactly
  `{ "status": "ok" }`. Aggregate request metrics (counts by status
  class, duration mean/max and histogram) and process uptime are
  operator detail on gated `GET /api/v1/monitoring` (Wave K2):
  aggregate only, no paths, request ids or household data retained,
  safe to paste into a bug report. Metrics are per-process and
  reset on restart.
- `GET /api/v1/ready` — readiness verdict only, body exactly
  `{ "ready": true | false }`; internally per-component (database
  integrity, runtime modules, backtesting store), 503 while any
  component is unusable, detail on gated monitoring. Both probes
  are loopback-only and ungated by the operator token by design,
  and reveal nothing beyond the verdict itself.
- Structured logs are one JSON object per line
  (`scripts/dashboard/server-log.mjs`). Request logs carry only
  method, path, status, duration and correlation id. As a second
  line of defence, field values are redacted before writing: keys
  that look like credentials, tokens, account identifiers or
  personal identifiers become `[redacted]`, long strings are
  truncated, and cyclic/deep structures are bounded instead of
  throwing inside a request handler. Callers must still never pass
  household data to the logger.

## Not measured here

Browser render time cannot be profiled in the agent sandbox
(Chrome runs in a separate network namespace; CI step 28 is the
arbiter). The data-preparation paths that feed rendering —
validation, FIFO/tax analysis, CSV import — are the ones measured
above. Re-run the benchmark on the owner's machine before drawing
conclusions about absolute numbers there.
