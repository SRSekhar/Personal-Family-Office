# PFO OS — Product-Wide Assessment Update

Date: 2026-12-27 (refreshed; first written 2026-12-25 in queued
Wave I, filename retained). Supersedes the 2026-12-20 assessment
(`pfo-final-assessment-2026-12-20.md`, main `e8b03759`, suite
308 files / 3,533 tests), the 2026-12-25 version of this document
(queued Waves F–H only), the Wave M refresh of this document
(queued Waves F–L), the Wave N refresh of this document (queued
Waves F–M, Wave N placeholder), the Wave O refresh of this
document (queued Waves F–N, Wave O placeholder), and the
2026-12-20 execution dashboard / roadmap classifications where
this document differs.
This refresh itself is in-progress local work (Wave P slice, on
Wave O tip `b55a3658`): it is PARTIAL/BLOCKED like the rest of
the queue, never
COMPLETE, until merged on `main` with CI green on the
exact head.

This assessment distinguishes two states that must never be conflated:

1. **Merged on live `main`** — pushed, CI green on the exact head
   (including browser steps 24/25/28 and Secret Scan), merged pinned,
   markers read back on `main`.
2. **Locally verified, queued** — built and verified in a local
   worktree (full suite under IST, lint, HTTP journey) but **not
   pushed**: browser steps 24/25/28 are CI-only and have not run for
   this work. Queued work is classified PARTIAL/BLOCKED, never
   COMPLETE, however green the local suite is.

## Evidence standard

- **COMPLETE** — merged on `main`, CI green on the exact head
  including browser journey step 28, workflow usable end to end,
  persistence/backup-restore and tests verified where applicable.
- **PARTIAL** — merged and usable with named gaps, **or** built and
  locally verified but not yet merged.
- **BLOCKED** — cannot proceed without an external permission,
  credential, licence, or access change outside the codebase.
- **DEFERRED** — awaiting an owner decision; behaviour meanwhile is
  fail-closed (refuse/disclose, never silently invent a value).

A merged PR alone is not evidence: the empty merge of PR #570
(2026-12-20) established that the feature itself must be read back on
`main` after every merge.

## Mission R refresh (2026-12-27)

This refresh supersedes the queue state described below. Waves
F–P have since merged in order (Wave N PR #617, Wave O PR #618,
Wave P PR #619); live `main` is `590d6505`, verified against the
remote before this refresh was written. The "locally verified,
queued" classification of Waves F–P and the GitHub-write 403
blocker in the verdict below are therefore historical, retained
for the record; those waves are integrated, and their rows below
should be read as the local-verification evidence that preceded
integration, not as current status.

Mission R (quant platform) Day 1–2 is delivered in the change
carrying this refresh: quant architecture/contracts/workforce/
event-backlog/ownership document
(`docs/architecture/MISSION-R-QUANT-PLATFORM.md`), a pure
indicators library with pinned conventions and hand-example tests
(`packages/backtesting/src/indicators.ts`), and an append-only
strategy registry with digest/version uniqueness, supersedes
chains, draft/active/retired lifecycle and validated persistence
(`packages/backtesting/src/strategy-registry.ts`). That slice is
PARTIAL until the change is merged CI-green on its exact head and
read back on `main`; it is then COMPLETE for the Day 1–2 slice
only. The whole product remains PARTIAL at the unchanged
owner/external gates (market-data licence, broker access, paid AI
activation, tax confirmation), all fail-closed.

## Mission R Days 1-9 refresh (2026-12-28, Day 10 docs slice)

This section supersedes the 2026-12-27 Mission R refresh above and
the queue/gate state below where they differ. In particular the
GitHub App write 403 recorded below is resolved: Mission R PRs
#621-#628 merged, so the Waves F-O push queue and
gate 9 are historical. Live `main` at Day 8 merge is `6b57c6ce`;
Day 9 (PR #628, head `5911c3fc`) merged CI-green, main `3173c442`
(run `52227873215`) and is PARTIAL until CI is green on the exact
head, it is merged pinned, and its markers are read back on `main`.
This Day 10 docs slice is itself local and PARTIAL until merged
the same way. No suite total is stated for Mission R as a whole:
none is recorded in the day reports, and none is invented here.

| Day | Slice | PR | Evidence | Class |
| --- | --- | --- | --- | --- |
| 1-2 | Quant architecture/contracts, indicator library (pinned conventions, warm-up nulls, absent volume fail-closed), append-only strategy registry | #621 | 7-file manifest; new tests 26/26, backtesting package 767 tests, lint/tsc clean (IST); files read back in Day 9 tree | COMPLETE (slice) |
| 3 | Strategy laboratory: indicator conditions, equity curve/drawdown/cost drag, run metrics, run storage, strategy-run manifest, run comparison | #622 | 13-file manifest; all files read back in Day 9 tree; head/main not recorded in report files, not stated here | COMPLETE (slice, read-back) |
| 4 | Paper pre-trade risk limits, pause/kill controls, breach alerts, duplicate-order protection (`paper-risk.ts`) | #623 | 6-file manifest; `paper-risk.test.ts` 19/19, affected suites 141/141, backtesting package 50 files / 821 tests, eslint/tsc clean (IST); files read back | COMPLETE (slice); residuals below |
| 5 | AI financial context/evidence layer, deterministic anomaly detection + AI report validation | #624 | Merged, head `1f17abb4`, 5 files = manifest, Build + Secret Scan success on exact head, main `ea74caea`; 12 + 35 test cases by grep count | COMPLETE (slice) |
| 6 | AI workforce registry, tasks, permissions, append-only audit | #625 | Merged, head `ea9ea897`, 3 files = manifest, Build + Secret Scan success on exact head, main `e469da5f`; 24 test cases by grep count; main read-back exports `financial-context.js`, `anomaly-report.js`, `workforce.js` | COMPLETE (slice) |
| 7 | Investment research + advanced planning: peer comparison, portfolio-risk dashboard wiring, family-wealth/risk-summary analytics | #626 | 17-file manifest + 1-file fix, merged #626; watchlist/overlap/FIRE-withdrawal files verified present on live main via get_file_contents 2026-12-28 (absent only from the stale local Day 9 snapshot) | COMPLETE (slice) |
| 8 | Automation package: event registry, workflow execution, scheduled-job contracts, alert rules, hash-chained audit history; local records only, no external sends | #627 | Merged, head `a62d7910`, 18 files, CI Build + Secret Scan success, main `6b57c6ce`; only Dependabot #620 open at that point | COMPLETE (slice) |
| 9 | Premium UX: home hierarchy/wealth trajectory/allocation donut (recorded data only, 61 destinations preserved), quant strategy overview/equity curve/risk dashboard from stored runs, AI + workforce command centres (paid gated off, agents disabled disclosed) | #628 | Merged, head `5911c3fc` (320px panel-tag wrap fix atop `db5c25ab`), 15 files = manifest; Build + Secret Scan + Package success on exact head, Publish skipped, merge pinned, main `3173c442` read back; slice tests IST: A 102/102 relevant, B 9/9 new + 84 batch, C 12/12 new, 92/92 adjacent, eslint clean | COMPLETE (slice) |
| 10 | Integration/hardening/release (this docs slice is one part) | - | Local only in this change; no push in this slice | PARTIAL |

Day 7 watchlist, portfolio-overlap and FIRE withdrawal files were
verified present on live main on 2026-12-28. The whole product remains PARTIAL
only at the owner/external gates, all fail-closed; Mission R moved
none of them. Full classification:
`docs/product/MISSION-R-RELEASE-READINESS-2026-12-28.md`.

## Verdict

PFO OS on live `main` (`65b92970`) is a complete local household
financial platform for core workflows and PARTIAL as a whole product
only where owner/external gates remain. Ten further waves
(F, G, H, I, J, K, L, M, N, O) are complete as engineering work
and verified locally at their exact tips (queue tip: Wave O
`b55a3658`, 328 files / 4,093 tests IST), but they are **not
integrated**. Wave P is in progress locally on the Wave O tip;
it has no recorded tip, diff, or suite count yet and is not part
of the queue below. Since Wave E merged on 2026-12-24, GitHub App writes return 403
"Resource not accessible by integration" even with owner approval
cards approved, including the single owner-chosen write probe on
2026-12-25, after which the remote was verified unchanged. Reads
work; the remote is unchanged (main `65b92970`, zero open PRs, no
partial push). The maintainer-side fix is Contents + Pull requests
write for the GitHub App on this repository; the owner is not to
be asked to grant broader permissions. No queued wave is COMPLETE,
and no area classification below is upgraded on queued work.

## Merged on main: Waves A–E and rulings 1A–6A

| Increment     | PR   | Main after merge | Suite (IST)             | CI evidence                                                                                          |
| ------------- | ---- | ---------------- | ----------------------- | ---------------------------------------------------------------------------------------------------- |
| Wave A        | #596 | `cf67579c`       | 310 files / 3,682 tests | Green incl. step 28 + Secret Scan + Package; markers read back                                       |
| Rulings 1A–6A | #597 | `fea6d023`       | 312 / 3,724             | Green incl. step 28 + Secret Scan + Package; markers incl. Ollama proxy read back                    |
| Wave B        | #598 | `c5f93357`       | 314 / 3,782             | Green incl. step 28 + Secret Scan; markers read back                                                 |
| Wave C        | #599 | `e1440c6e`       | —                       | Final head `314559c3` green incl. step 28 + Secret Scan; merged pinned, read back                    |
| Wave D        | #600 | `7647ff80`       | —                       | Head `b6a57844` green steps 24–28 + Secret Scan + Package; markers read back                         |
| Wave E        | #601 | `65b92970`       | 318 / 3,862             | Final head `3e620b6e` green steps 24/25/28 + Secret Scan + Package; markers read back; zero open PRs |

Content merged in this sequence includes: operational Market
Intelligence Lab (paid activation gated), figure drilldowns, monthly
report, FIRE scenario comparison, QA P0 fixes (PR #596); rulings
1A–6A — terminal-valuation labelling with disclosed cash component,
out-of-sample embargo, bonus-lot acquisition-date inheritance
(labelled accounting assumption), shared snapshots with targeted
invalidation, single-payload architecture with 80% capacity warning
and 100k-transaction benchmark (85.9% of cap), loopback-only Ollama
proxy (#597); acknowledged reconciliation, eligibility over-grant
fixes, restore atomicity (#598); overflow/step-25 fixes (#599);
smoke-harness hardening with permanent watchdog, Lab consent as a
first-class fail-closed record (private Telegram refused even with
consent, quarantine never deletes), drilldown fixes (#600);
family-setup demo leak closed, workspace choice persists
(private, loopback-only), explicit valuation basis, CSV row errors,
Lab workspace-data guard, virtual totals reconciled, paise-exact
reports (#601).

Known intermittents on merged main, root cause uncaptured and not
declared resolved: Wave C's intermittent smoke and Wave E's step 24
restore-click timeout (passed on same-head close/reopen). The smoke
watchdog is retained permanently; assertions were not weakened to
obtain green.

## Locally verified, queued: Waves F–O (PARTIAL / BLOCKED)

All ten waves sit in one stack on main `65b92970` content
(local base `9dbc97d1`), each on the previous wave's exact tip.
Combined diff base→O tip: 149 files, +13,114/−1,399. Each wave
was verified at its exact tip with the full suite under
`TZ=Asia/Calcutta`; browser steps 24/25/28 are CI-only and
**unrun** for every queued wave. Local Node is v24; CI uses
Node 22 (engines `>=22.16.0 <23`). Verification basis differs by
wave and is not overstated: F, G, H and L were verified with a
fresh `pnpm install --frozen-lockfile`, build, `eslint .` clean
and HTTP journey PASS; I, J and K used borrowed
`node_modules`/`dist` symlinks from the preceding tree (removed
before commit), with changed-file eslint clean. Wave L1 then
re-verified the K tip `bb87db0a` from a fresh install — build
clean, CI-scope `eslint .` 0 errors, suite 326 / 4,021 IST
matching the recorded K counts, HTTP journey PASS — retiring
the Wave J caveat that 100 `eslint .` errors in
LedgerSpreadsheetImport files might be real (they were a
borrowed-modules artifact). That fresh-install evidence covers
the K tip; it does not retroactively make I or J fresh-install
verified, and none of it substitutes for CI on the exact head.
Wave M's recorded verification is its full suite at its exact
tip (326 files / 4,051 tests IST); no fresh-install claim is
made for it here. Wave N likewise used borrowed `node_modules`
(no fresh install; pnpm unavailable locally), with changed-file
eslint clean and HTTP journey PASS at its exact tip (327 files /
4,072 tests IST); one ECONNRESET failure on the first full run
(security-hardening over-cap restore, under parallel load) passed
isolated and on full rerun and is recorded as an intermittent,
not hidden. Wave O likewise used borrowed `node_modules` (no
fresh install; pnpm unavailable locally), with changed-file
eslint clean and HTTP journey PASS at its exact tip (328 files /
4,093 tests IST); its first full run failed on a
borrowed-modules artifact (missing per-package `node_modules`
links, `@e965/xlsx` unresolved — the same known environmental
cause as M/N) and passed in full after linking, symlinks removed
before commit. That caveat was retired for M, N and O by Wave P1: isolated fresh install at O tip `b55a3658` (frozen lockfile, build, `eslint .` clean, suite 328/4,093 IST, HTTP journey PASS; warm pnpm store, Node v24 vs CI 22, browser steps CI-only).

| Wave | Tip        | Base                                   | Diff vs base          | Suite (IST) | Class                                             |
| ---- | ---------- | -------------------------------------- | --------------------- | ----------- | ------------------------------------------------- |
| F    | `494aa85f` | `9dbc97d1` (= main `65b92970` content) | 27 files, +1,980/−418 | 318 / 3,878 | PARTIAL — BLOCKED on GitHub write access          |
| G    | `13a47099` | F `494aa85f`                           | 32 files, +2,265/−133 | 319 / 3,915 | PARTIAL — BLOCKED on GitHub write access          |
| H    | `ea473004` | G `13a47099`                           | 33 files, +1,102/−154 | 320 / 3,934 | PARTIAL — BLOCKED on GitHub write access          |
| I    | `03f22080` | H `ea473004`                           | 5 files, +556/−16     | 321 / 3,943 | PARTIAL — BLOCKED on GitHub write access          |
| J    | `bff46f0f` | I `03f22080`                           | 33 files, +2,184/−209 | 324 / 3,995 | PARTIAL — BLOCKED on GitHub write access          |
| K    | `bb87db0a` | J `bff46f0f`                           | 27 files, +2,059/−448 | 326 / 4,021 | PARTIAL — BLOCKED on GitHub write access          |
| L    | `976cf526` | K `bb87db0a`                           | 21 files, +794/−152   | 326 / 4,039 | PARTIAL — BLOCKED on GitHub write access          |
| M    | `13bca7c6` | L `976cf526`                           | 13 files, +662/−125   | 326 / 4,051 | PARTIAL — BLOCKED on GitHub write access          |
| N    | `33d9acd9` | M `13bca7c6`                           | 46 files, +1,202/−184 | 327 / 4,072 | PARTIAL — BLOCKED on GitHub write access          |
| O    | `b55a3658` | N `33d9acd9`                           | 15 files, +819/−69    | 328 / 4,093 | PARTIAL — BLOCKED on GitHub write access          |
| P    | —          | O `b55a3658`                           | —                     | —           | PARTIAL — in progress, local only; not yet queued |

- **Wave F** — Lab consent bypasses closed (Telegram `chatType`
  schema on consent and documents: private/missing/unknown refused
  at capture and ingest, mismatch refused, legacy untyped
  quarantined; appends judged at append time and claimed time, so
  backdating past revocation/expiry and future-dating are refused;
  `publishedAt` required, never defaulted to ingest time,
  published-after-ingested refused); import provenance
  (session-bound correction editor, restart load-original-file with
  name-mismatch refusal, duplicates always preview-and-confirm,
  within-file hard duplicates keep-one, consistent row numbering);
  report tie-out (CSV negatives numeric and unquoted, key figures
  in own rows/columns, identity columns, HTML and CSV components
  tie to headlines including manual/estimated and fees/taxes,
  owner-decision read failure disclosed as unavailable, never a
  false "none"; CSV is an intentionally breaking 17-column format
  with no in-repo parser). Caveats: dashboard chat type is
  owner-declared, not externally verified; checksum/keep-one apply
  to new previews, and re-upload against a pre-change session fails
  closed.
- **Wave G** — onboarding checklist driven by real state plus import
  chooser (19 routes, including the new `statement-xlsx` route);
  Lab ticker relevance and quarantine resolution UX; XLSX statement
  import reachable end to end (first sheet, header in row 1, Excel
  date cells as `yyyy-mm-dd`, malformed or >10 MiB files refused
  with nothing imported, preview/approve-only commit).
- **Wave H** — backup/restore drill UX (restore preview provenance
  and current-to-backup divergence, stale/future/empty warnings,
  previously invisible audit/backup success messages fixed, honest
  health states, dated export filename, restore arming with 15s
  auto-disarm); auth completeness (`GET /api/v1/monitoring` and
  `GET /api/v1/integrations/status` brought behind the operator
  gate, session rotation on re-login, session store capped at 32,
  operator token must have ≥8 distinct characters); performance at
  100k scale (statement reconcile ~9.9s → ~320ms, statement
  evidence ~29s estimated → ~1.26s, cash trace ~2.5s → ~50–90ms,
  drawdown completeness ~8.7s → ~4.3s; benchmark payload unchanged
  at 28,829,087 bytes, 85.9% of cap). Residuals recorded at the
  H tip — restore preview still on `window.confirm`, no
  in-dashboard last-drill record, health/readiness ungated
  probes, per-distinct-date FIFO replay O(dates × ledger) —
  were each addressed by later queued waves J, K and L below;
  they remain true of live `main` until those waves merge.
- **Wave I** — this assessment's first version (two-state
  standard, merged A–E/rulings table, queued F/G/H table, A–V
  classification with separate queued-delta column, push queue,
  fail-closed owner gates); cash-workspace DOM render cap
  (pure fail-closed render window, six lists capped, every cap
  discloses its omitted count, omitted checkpoint differences
  counted so discrepancies cannot hide, computation always
  covers all records — display-only).
- **Wave J** — uncapped-list audit: shared render-window
  generalizes the I2 cap (fail-closed, omitted-count disclosure,
  actionable-first priority) across cashflow, ledger import
  (unrendered rows never approved), statement reconciliation
  (discrepancies first), pending review, correction proposals,
  findings log, tax lots (5 tables) and investment workspace,
  computation/exports always full; searchable cash correction
  picker beyond the newest 500 (multi-token/type/date-range
  search over all correctable movements, render cap 500 with
  exact disclosure, fail-closed exact selection, submit
  re-resolves the ID fresh); in-page restore preview dialog
  replacing `window.confirm` for restore (exact preview lines
  as inert text, two-step 15s arming, cancel/Escape/backdrop/
  unopenable = false, Cancel focused first) plus a persisted
  last-restore-drill record (strict schema, no filename or
  financial data, recorded only after the restore lands,
  recording failure never fails a landed restore; absent =
  unproven, corrupt/future = unknown, never fabricated).
- **Wave K** — riskiest five native confirms (SQLite save-over,
  records-CSV replacement preview, record deletion, saved-goal
  deletion, historical-snapshot removal) converted to a generic
  in-page confirm dialog (inert text, Cancel first, Escape/
  backdrop/unopenable/concurrent = false, two-step 15s arming,
  exact messages preserved, post-confirm re-validation closes
  the async gap; restore dialog becomes a wrapper, API/labels
  preserved); unauthenticated health/readiness minimized to
  exactly `{status:'ok'}` / `{ready:boolean}` via allowlist
  projections, detail only on the gated monitoring endpoint;
  single-pass incremental FIFO replay for snapshot series
  (provably-identical incremental path, exact per-date fallback
  otherwise; 50k transactions × 249 dates 59.3s → 0.55–2.2s,
  paise-identical).
- **Wave L** — fresh-install verification of the K tip (see
  verification basis above; no commit needed); remaining 18
  native confirms converted, leaving zero `window.confirm`
  sites in the dashboard (cash-flow replacement previews,
  file-picker pre-confirms as armed second clicks, policy
  saves, deletes, duplicate-save, budget copy, performance CSV
  replace, import-history clear, family discard-reload —
  previously fail-open, now fail-closed; shared `confirmInPage`,
  exact messages as inert text, Cancel first, two-step 15s
  arming, post-confirm re-validation, 320px wrap; caveat:
  file-picker transient activation after an in-page confirm is
  standard Chrome behaviour, definitive check is a manual
  click-through / CI journey); per-render re-validation
  memoization keyed by exact constituent identity for
  deep-frozen inputs only (a hit can never be stale; mutable
  inputs bypass, failures never cached; repeat validation at
  100k synthetic 280–300ms → ~0.03ms, residual: one fresh
  subset validation per render).

- **Wave M** — independent audit of the Wave L confirm
  conversion closing async-gap fail-open paths (external dialog
  close settles false instead of hanging every later
  confirmation, stale close events ignored, focus/element and
  throwing-selector failures settle false, title reset between
  requests; restore preview cannot stack over a pending
  destructive confirmation; cash-flow delete, budget delete/
  copy, duplicate-save and import-history clear baseline stored
  state and refuse if it changed while confirming; family
  discard-reload excluded during an in-flight save, edits during
  a save stay dirty; allocation/concentration policy saves
  re-check the workspace gate and re-validate against the
  current ledger after confirming); cash-flow subset validation
  by provenance instead of re-validation (validated entries
  frozen and identity-recorded, filter/sort results frozen as
  proven subsets, cloned/modified/never-validated entries still
  take full fail-closed validation; synthetic 100k filter+sort
  305→93 ms/rep, summarize 419→89 ms); this assessment refreshed
  for queued Waves F–L. Residuals recorded at the M tip —
  whole-collection saves still clobber a divergence that
  predates the confirmation; append-import next is built from
  in-memory entries — were addressed by queued Wave N below;
  they remain true of live `main` until those waves merge.
- **Wave N** — whole-collection cross-tab divergence guard:
  per-owner `createCollectionGuard` baselines the exact raw
  stored string at load/render/fresh-read and after own writes;
  a whole-collection write on mismatch refuses fail-closed
  ("changed in another tab… nothing was saved"), storage
  untouched, one workspace re-reading cannot mask another's
  stale copy, fresh-read owners incorporate predating divergence
  but refuse divergence after the read (confirm/fetch gap),
  multi-key writes assert all baselines before any write,
  investment CSV preview-baseline/commit-assert, restore preview
  baselines refuse on change while confirming; Lab CAS and
  server-token paths unchanged/stronger. Correction-proposal CSV
  gains destination/provenance/basis columns (appended, original
  positions unchanged, formula-safe, absent = empty, never
  invented). Asset-class rows carry unapplied-corporate-action /
  dividend-double-count flags with warning lines; drawdown
  acquisition fails closed (incomplete, action named) on any
  analysed position with an unapplied action. This assessment
  refreshed for queued Waves F–M. Residuals recorded at the N
  tip: record-level stale-form overwrites beyond
  whole-collection scope — addressed by queued Wave O below;
  server-hydrate mirror overwrite by design (token-governed).
  They remain true of live `main` until those waves merge.
- **Wave O** — audit-and-close of Wave N, no new surface.
  Independent audit of the N1 divergence guard closing
  missed-path clobbers and false refusals: restore rollback is
  divergence-aware (keys the restore never wrote keep the other
  tab's value with the baseline left stale so the next save
  still refuses; keys written then overwritten elsewhere are
  reported failed, never overwritten; own writes roll back as
  before); restore-preview records read no longer syncs the
  guard baseline, so cancelling a preview cannot mask predating
  divergence; import-history clear syncs its baseline to the
  confirmed log instead of silently false-refusing on an entry
  recorded since render (divergence during confirmation still
  refuses); sync-run rollback of a first-ever history restores
  absence instead of serializing `null` and throwing. Record-
  level stale-form overwrite guard closing the N residual: an
  edit form baselines the exact record at open (canonical JSON,
  key-order insensitive) and refuses fail-closed at save/delete
  if the stored record changed, vanished or cannot be verified,
  storage untouched, unrelated-record changes do not block,
  new-record forms never refuse — wired across record/saved-goal
  edit/delete, historical-snapshot capture/removal, cash-flow
  transaction and budget edits, obligations edits/deletes,
  illiquid-asset and subcollection replace/removal, ledger
  import template supersede, pending-review decisions (now from
  the fresh item) and planning linked-allocation removal.
  Accepted residuals, documented in code: append-only and
  immutable-version forms never overwrite the record they were
  populated from; intentional upserts whose form is not
  populated from the replaced record. This assessment refreshed
  for queued Waves F–N.
- **Wave P** — in progress locally on the Wave O tip
  `b55a3658`. No tip, file count, diff, or suite count is
  recorded yet, so none is stated here; this row is a
  placeholder only, to be replaced with the exact Wave P row at
  the next refresh. Wave P is not queued for pushing and is
  not COMPLETE.

None of F–O may be reported as integrated, and no area below
is upgraded to COMPLETE on the strength of queued work. Queued
work stays PARTIAL/BLOCKED however green its local suite is.

## Programme classification A–V

"On main" is the classification of live `main` `65b92970`.
"Queued delta" is what Waves F–O would change once merged green;
until then it does not change the classification.

| ID  | Area                             | On main                           | Evidence / gap                                                                                                                                                                                                                                                                 | Queued delta (F–O)                                                                                                                                                                                                                                                                          |
| --- | -------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A   | Core platform / database         | COMPLETE                          | Schema v16, integrity pins, corruption fail-closed, 32 MiB payload cap with 80% warning, 100k benchmark 85.9% of cap                                                                                                                                                           | H3 quadratic-path fixes at 100k; I2/J1 render caps; L3 re-validation memoization; M2 cash-flow subset validation by provenance; N1 whole-collection cross-tab divergence guard; O1 divergence-aware restore rollback / non-syncing preview read, O2 record-level stale-form guard (PARTIAL until merged)                                                                                                                                       |
| B   | Accounts / ledger                | COMPLETE                          | Canonical ledger, provenance, correction folding, no double-count, fractional ownership                                                                                                                                                                                        | F import provenance hardening; J2 correction-picker search beyond newest 500                                                                                                                                                                                                                |
| C   | Investment management            | COMPLETE                          | Classification master consumed in risk/intelligence (#588)                                                                                                                                                                                                                     | G statement-XLSX import route; J1 investment-workspace render cap                                                                                                                                                                                                                           |
| D   | Performance / XIRR               | COMPLETE                          | Consolidated performance, dividends counted once, multi-root XIRR refusal, flow-adjusted drawdown/volatility, terminal-valuation labelling (1A)                                                                                                                                | H3 drawdown completeness performance; K3 single-pass FIFO replay (59.3s → 0.55–2.2s at 50k × 249 dates)                                                                                                                                                                                     |
| E   | Tax lots / capital gains         | PARTIAL                           | FIFO lots, configurable versioned rules labelled unconfirmed; tax-rule confirmation deferred (ruling 4C), fail-closed                                                                                                                                                          | J1 tax-lot render caps (display-only)                                                                                                                                                                                                                                                       |
| F   | Corporate actions                | PARTIAL                           | Split/dividend/bonus (zero-cost, labelled) and rights (evidence-required) applied; merger/spin-off/delisting economics unapplied, never invented                                                                                                                               | N3 unapplied-CA / dividend-double-count warning flags on asset-class rows; drawdown fails closed on unapplied actions                                                                                                                                                                                                                                                                                           |
| G   | FIRE / planning                  | COMPLETE                          | Simulator/solver/Monte Carlo, liabilities deducted, prefills removed (7A), scenario comparison                                                                                                                                                                                 | Policy flag: runs older than 45 days counting as stale is unruled (see gates)                                                                                                                                                                                                               |
| H   | Family wealth / liabilities      | COMPLETE                          | Ownership basis points, loans, insurance/estate/obligations registers and editors                                                                                                                                                                                              | G onboarding checklist from real state                                                                                                                                                                                                                                                      |
| I   | Goals / budget / cash flow       | COMPLETE                          | Double-count guard, editors                                                                                                                                                                                                                                                    | I2 cash-workspace cap; J1 cashflow cap; K1/L2 in-page confirms (saved-goal deletion, budget copy, cash-flow deletes/replacement previews); M1 storage baselines on cash-flow/budget/duplicate-save confirms, family discard-reload save exclusion                                           |
| J   | Property / illiquid              | COMPLETE                          | Registry, family-share equity, create/edit form                                                                                                                                                                                                                                | —                                                                                                                                                                                                                                                                                           |
| K   | Risk / concentration             | COMPLETE                          | HHI/liquidity, sector/cap via classification master                                                                                                                                                                                                                            | —                                                                                                                                                                                                                                                                                           |
| L   | AI research                      | PARTIAL                           | Gemini/Muse/Claude exist and are switchable, Muse selected; explanation persistence; deterministic calculations separated from AI commentary; no AI transaction execution                                                                                                      | — (paid activation gated, see gates)                                                                                                                                                                                                                                                        |
| M   | Market Intelligence Lab          | PARTIAL                           | Operational package + dashboard/persistence, permitted consent-compliant sources only, consent lifecycle with quarantine-never-delete (#600); live connectors gated                                                                                                            | F consent-bypass closures; G ticker relevance + quarantine resolution                                                                                                                                                                                                                       |
| N   | Backtesting / virtual portfolios | PARTIAL                           | Engine, immutable run catalog, dataset-eligibility fail-closed, out-of-sample embargo (2A); restricted datasets refused for runs                                                                                                                                               | E virtual totals reconciled (merged); H restore-arming UX                                                                                                                                                                                                                                   |
| O   | Reporting                        | COMPLETE                          | Monthly HTML/CSV, validators recompute identities, paise-exact (#601)                                                                                                                                                                                                          | F CSV/HTML tie-out (17-column breaking CSV); N3 correction-proposal CSV destination/provenance/basis columns                                                                                                                                                                                                                                                 |
| P   | Import / reconciliation          | COMPLETE (core) / PARTIAL (edges) | Import sessions, reconciliation loop, per-case discrepancy choice (1C), acknowledged reconciliation; price/cost-basis discrepancy correction remains flag-for-review                                                                                                           | F session-bound provenance, keep-one duplicates; G XLSX statement import end to end; J1 import/reconciliation/pending-review caps (unrendered rows never approved, discrepancies first)                                                                                                     |
| Q   | Backup / restore / DR            | COMPLETE                          | Atomic restore, preserve-merge, local scheduled non-destructive verification, encrypted export; creation/rotation manual                                                                                                                                                       | H1 restore-drill UX, provenance/divergence preview, visible audit feedback; J3 in-page restore dialog + persisted last-drill record; M1 restore preview cannot stack over a pending destructive confirmation; N1 restore preview baselines refuse on change while confirming; O1 divergence-aware rollback, preview read cannot mask divergence                                                                                |
| R   | Security / auth                  | PARTIAL                           | Opt-in operator auth + loopback-only (6A), audit fixes; workflow-file hardening is owner/maintainer-side                                                                                                                                                                       | H2 monitoring/integrations behind operator gate, session rotation, bounded session store, token-diversity rule; K1/L2 all native confirms in-page and fail-closed (zero `window.confirm` sites); K2 minimal health/readiness; M1 confirm-conversion audit closing async-gap fail-open paths; N1 per-owner whole-collection divergence guard, stale-baseline writes refuse fail-closed; O1 audit fixes (rollback/preview/clear/sync-run), O2 record-level stale-form overwrites refuse fail-closed |
| S   | Market data                      | BLOCKED / DEFERRED                | NSE Terms of Use (updated 29/10/2025) prohibit systematic collection, redistribution, and simulation use without prior written permission; bhavcopy provider integrated but not polled or wired to any automatic workflow, datasets recorded `restricted` and refused for runs | Policy flag: simulation-only licence resolving `permission_required` is unruled                                                                                                                                                                                                             |
| T   | Read-only broker                 | BLOCKED / DEFERRED                | Kite fixture-only, never called; no credentials, no live trading, no money movement                                                                                                                                                                                            | —                                                                                                                                                                                                                                                                                           |
| U   | Production deployment            | PARTIAL                           | Loopback local deployment, release preflight/manifest; parallel-agents workflow deferred (probe log unread); GitHub App write access currently BLOCKED (403)                                                                                                                   | F–O push queue itself                                                                                                                                                                                                                                                                       |
| V   | Monitoring / reliability         | COMPLETE                          | Health metrics, structured-log redaction, backup-verification surfacing, rollback drill; smoke watchdog retained permanently                                                                                                                                                   | H1 honest health states; H2 gate coverage; K2 health exactly `{status:'ok'}`, readiness exactly `{ready:boolean}`, detail gated                                                                                                                                                             |

## Owner / external gates (all fail-closed)

Nothing below is silently assumed, invented, or activated. Each item
needs the named owner decision or external authorization; independent
work continues meanwhile.

1. **AI paid activation (Gemini / Muse / Claude).** All three
   providers exist and are switchable; Muse is selected. Paid
   activation for any provider requires an API key plus pricing,
   data-handling, and spending-limit approval. The owner's Muse
   subscription tokens are not Meta Model API credits and cannot
   power the in-app provider; no API key exists yet. Credentials are
   environment-only.
2. **Tax-rule confirmation (ruling 4C, deferred).** Tax rules stay
   configurable, versioned, and labelled unconfirmed; bonus-lot
   acquisition-date inheritance (3A) is a labelled accounting
   assumption pending this confirmation.
3. **Market-data licence.** No dataset is used for display, analysis,
   or backtesting beyond its documented eligibility
   (`licensed_for_display`, `licensed_for_analysis`,
   `licensed_for_backtesting`, `permission_required`, `restricted`,
   `unknown`); display permission does not imply simulation
   eligibility. NSE-sourced data requires prior written permission
   or a licensed vendor.
4. **Broker access.** Deferred: no credentials, no read-only API
   connection, no live orders or money movement under any
   circumstance without explicit authorization.
5. **Merger / spin-off / delisting economics.** Unapplied and
   explicitly disclosed; economic values and cost-basis allocations
   are never invented. Trade price/cost-basis discrepancy correction
   likewise remains flag-for-review per case (1C).
6. **Parallel-agents workflow.** Deferred. Worker runs #157–#167 all
   failed in preflight (gateway probe cancelled; 0 of 167 ever
   succeeded). The decisive next step is the owner reading the
   probe-step log for run #167 (id `48677156835`) in the GitHub UI;
   rotating the OAuth token would not address it.
7. **Workflow files.** Hardening that requires editing GitHub
   workflow files is owner/maintainer-side (App scope); prepared
   material is held outside the repository.
8. **Unruled policy flags** (recommendations delivered 2026-12-24,
   no ruling yet; current behaviour is the fail-closed default):
   FIRE runs older than 45 days counting as stale; a simulation-only
   licence resolving to `permission_required`; official-filing/RSS
   ingestion requiring a recorded consent record; legacy stored
   executive summaries failing recompute rather than rendering.
9. **GitHub App write access.** BLOCKED since after Wave E merged
   (2026-12-24): writes return 403 "Resource not accessible by
   integration" despite approved approval cards; reads work; the
   single owner-chosen write probe on 2026-12-25 returned 403
   again and stopped, remote verified unchanged (main `65b92970`,
   zero open PRs, no partial push). Maintainer fix: Contents +
   Pull requests write for the App on this repository. This gate
   blocks only integration of queued work, not local engineering;
   do not burn owner presence on repeated write attempts — one
   probe when the owner confirms presence, verify the remote
   unchanged, then local work.

## Push queue when write access returns

Strictly in order, one single PR per wave, owner present for approval
cards, one card at a time:

1. **Wave F** — tip `494aa85f`, 27 files, manifest
   `wavef-pushfiles-nul`. Branch from main `65b92970`, push manifest
   files (from the clean Wave F tree `~/workspace/pfo-wavef-clean`,
   not a dirty integration tree), read back, single PR, verify diff/markers, CI green
   including steps 24/25/28 + Secret Scan on the exact head, merge
   pinned, read markers back on `main`, confirm zero open PRs.
2. **Wave G** — tip `13a47099`, 32 files, manifest
   `waveg-pushfiles-nul`, same procedure onto the post-F main.
3. **Wave H** — tip `ea473004`, 33 files, manifest
   `waveh-pushfiles-nul`, same procedure onto the post-G main.
4. **Wave I** — tip `03f22080`, 5 files, manifest
   `wavei-pushfiles-nul`, same procedure onto the post-H main;
   push from commit `03f22080` itself, not its dirty reused
   worktree.
5. **Wave J** — tip `bff46f0f`, 33 files, manifest
   `wavej-pushfiles-nul`, same procedure onto the post-I main.
6. **Wave K** — tip `bb87db0a`, 27 files, manifest
   `wavek-pushfiles-nul`, same procedure onto the post-J main.
7. **Wave L** — tip `976cf526`, 21 files, manifest
   `wavel-pushfiles-nul`, same procedure onto the post-K main.
8. **Wave M** — tip `13bca7c6`, 13 files, manifest
   `wavem-pushfiles-nul`, same procedure onto the post-L main.
9. **Wave N** — tip `33d9acd9`, 46 files, manifest
   `waven-pushfiles-nul`, same procedure onto the post-M main.
10. **Wave O** — tip `b55a3658`, 15 files, manifest
    `waveo-pushfiles-nul`, same procedure onto the post-N main.

Wave P joins this queue only once it has a recorded tip and
manifest; until then it is in-progress local work, not a push
step.

Each push is a 3-way merge onto current `main`, explicitly verifying
that prior-wave markers survive (the Wave C/E near-misses showed a
whole-file push from a stale stack can silently revert the previous
wave). Overlap trap: the ten manifests total 252 entries over
only 149 unique files, 63 touched by more than one wave
(`apps/dashboard/app.js` in eight waves,
`apps/dashboard/index.html` in six; recomputed 2026-12-27 by
counting the NUL-separated entries in the
`wave{f,g,h,i,j,k,l,m,n,o}-pushfiles-nul` manifests, a method
that reproduces the previously recorded F–N counts of 237
entries / 147 unique / 56 multi-wave, F–M counts of 191 / 117 /
49 and F–L counts of 178 / 117 / 43), so each PR must
push file contents from that wave's exact tip, never whole files from a later wave's tree, or later
waves land silently inside the earlier PR. A wave's areas are
reclassified only after its merge is read back on `main` with CI
green on the exact head; until then F–O remain PARTIAL/BLOCKED as
classified above, never COMPLETE.
