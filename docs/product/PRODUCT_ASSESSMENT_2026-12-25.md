# PFO OS — Product-Wide Assessment Update

Date: 2026-12-25. Supersedes the 2026-12-20 assessment
(`pfo-final-assessment-2026-12-20.md`, main `e8b03759`, suite
308 files / 3,533 tests) and the 2026-12-20 execution dashboard /
roadmap classifications where this document differs.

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

## Verdict

PFO OS on live `main` (`65b92970`) is a complete local household
financial platform for core workflows and PARTIAL as a whole product
only where owner/external gates remain. Three further waves (F, G, H)
are complete as engineering work and verified locally, but they are
**not integrated**: since Wave E merged on 2026-12-24, GitHub App
writes return 403 "Resource not accessible by integration" even with
owner approval cards approved. Reads work; the remote is unchanged
(main `65b92970`, zero open PRs, no partial push). The maintainer-side
fix is Contents + Pull requests write for the GitHub App on this
repository; the owner is not to be asked to grant broader permissions.

## Merged on main: Waves A–E and rulings 1A–6A

| Increment | PR | Main after merge | Suite (IST) | CI evidence |
|---|---|---|---|---|
| Wave A | #596 | `cf67579c` | 310 files / 3,682 tests | Green incl. step 28 + Secret Scan + Package; markers read back |
| Rulings 1A–6A | #597 | `fea6d023` | 312 / 3,724 | Green incl. step 28 + Secret Scan + Package; markers incl. Ollama proxy read back |
| Wave B | #598 | `c5f93357` | 314 / 3,782 | Green incl. step 28 + Secret Scan; markers read back |
| Wave C | #599 | `e1440c6e` | — | Final head `314559c3` green incl. step 28 + Secret Scan; merged pinned, read back |
| Wave D | #600 | `7647ff80` | — | Head `b6a57844` green steps 24–28 + Secret Scan + Package; markers read back |
| Wave E | #601 | `65b92970` | 318 / 3,862 | Final head `3e620b6e` green steps 24/25/28 + Secret Scan + Package; markers read back; zero open PRs |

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

## Locally verified, queued: Waves F, G, H (PARTIAL / BLOCKED)

All three waves sit in one stack on main `65b92970` content
(local base `9dbc97d1`). Each was verified at its exact tip:
fresh `pnpm install --frozen-lockfile`, build, `eslint .` clean,
full suite under `TZ=Asia/Calcutta`, HTTP journey PASS. Browser
steps 24/25/28 are CI-only and **unrun** for all three. Local Node
is v24; CI uses Node 22 (engines `>=22.16.0 <23`).

| Wave | Tip | Base | Diff | Suite (IST) | Class |
|---|---|---|---|---|---|
| F | `494aa85f` | `9dbc97d1` (= main `65b92970` content) | 27 files, +1,980/−418 | 318 / 3,878 | PARTIAL — BLOCKED on GitHub write access |
| G | `13a47099` | F `494aa85f` | 32 files, +2,265/−133 | 319 / 3,915 | PARTIAL — BLOCKED on GitHub write access |
| H | `ea473004` | G `13a47099` | 33 files, +1,102/−154 | 320 / 3,934 | PARTIAL — BLOCKED on GitHub write access |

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
  at 28,829,087 bytes, 85.9% of cap). Residuals: restore preview
  still uses `window.confirm`; no in-dashboard last-drill record;
  health/readiness remain ungated probes by pinned design;
  per-distinct-date FIFO replay remains O(dates × ledger).

None of F, G, or H may be reported as integrated, and no area below
is upgraded to COMPLETE on the strength of queued work.

## Programme classification A–V

"On main" is the classification of live `main` `65b92970`.
"Queued delta" is what Waves F–H would change once merged green;
until then it does not change the classification.

| ID | Area | On main | Evidence / gap | Queued delta (F/G/H) |
|---|---|---|---|---|
| A | Core platform / database | COMPLETE | Schema v16, integrity pins, corruption fail-closed, 32 MiB payload cap with 80% warning, 100k benchmark 85.9% of cap | H3 quadratic-path fixes at 100k (PARTIAL until merged) |
| B | Accounts / ledger | COMPLETE | Canonical ledger, provenance, correction folding, no double-count, fractional ownership | F import provenance hardening |
| C | Investment management | COMPLETE | Classification master consumed in risk/intelligence (#588) | G statement-XLSX import route |
| D | Performance / XIRR | COMPLETE | Consolidated performance, dividends counted once, multi-root XIRR refusal, flow-adjusted drawdown/volatility, terminal-valuation labelling (1A) | H3 drawdown completeness performance |
| E | Tax lots / capital gains | PARTIAL | FIFO lots, configurable versioned rules labelled unconfirmed; tax-rule confirmation deferred (ruling 4C), fail-closed | — |
| F | Corporate actions | PARTIAL | Split/dividend/bonus (zero-cost, labelled) and rights (evidence-required) applied; merger/spin-off/delisting economics unapplied, never invented | — |
| G | FIRE / planning | COMPLETE | Simulator/solver/Monte Carlo, liabilities deducted, prefills removed (7A), scenario comparison | Policy flag: runs older than 45 days counting as stale is unruled (see gates) |
| H | Family wealth / liabilities | COMPLETE | Ownership basis points, loans, insurance/estate/obligations registers and editors | G onboarding checklist from real state |
| I | Goals / budget / cash flow | COMPLETE | Double-count guard, editors | — |
| J | Property / illiquid | COMPLETE | Registry, family-share equity, create/edit form | — |
| K | Risk / concentration | COMPLETE | HHI/liquidity, sector/cap via classification master | — |
| L | AI research | PARTIAL | Gemini/Muse/Claude exist and are switchable, Muse selected; explanation persistence; deterministic calculations separated from AI commentary; no AI transaction execution | — (paid activation gated, see gates) |
| M | Market Intelligence Lab | PARTIAL | Operational package + dashboard/persistence, permitted consent-compliant sources only, consent lifecycle with quarantine-never-delete (#600); live connectors gated | F consent-bypass closures; G ticker relevance + quarantine resolution |
| N | Backtesting / virtual portfolios | PARTIAL | Engine, immutable run catalog, dataset-eligibility fail-closed, out-of-sample embargo (2A); restricted datasets refused for runs | E virtual totals reconciled (merged); H restore-arming UX |
| O | Reporting | COMPLETE | Monthly HTML/CSV, validators recompute identities, paise-exact (#601) | F CSV/HTML tie-out (17-column breaking CSV) |
| P | Import / reconciliation | COMPLETE (core) / PARTIAL (edges) | Import sessions, reconciliation loop, per-case discrepancy choice (1C), acknowledged reconciliation; price/cost-basis discrepancy correction remains flag-for-review | F session-bound provenance, keep-one duplicates; G XLSX statement import end to end |
| Q | Backup / restore / DR | COMPLETE | Atomic restore, preserve-merge, local scheduled non-destructive verification, encrypted export; creation/rotation manual | H1 restore-drill UX, provenance/divergence preview, visible audit feedback |
| R | Security / auth | PARTIAL | Opt-in operator auth + loopback-only (6A), audit fixes; workflow-file hardening is owner/maintainer-side | H2 monitoring/integrations behind operator gate, session rotation, bounded session store, token-diversity rule |
| S | Market data | BLOCKED / DEFERRED | NSE Terms of Use (updated 29/10/2025) prohibit systematic collection, redistribution, and simulation use without prior written permission; bhavcopy provider integrated but not polled or wired to any automatic workflow, datasets recorded `restricted` and refused for runs | Policy flag: simulation-only licence resolving `permission_required` is unruled |
| T | Read-only broker | BLOCKED / DEFERRED | Kite fixture-only, never called; no credentials, no live trading, no money movement | — |
| U | Production deployment | PARTIAL | Loopback local deployment, release preflight/manifest; parallel-agents workflow deferred (probe log unread); GitHub App write access currently BLOCKED (403) | F/G/H push queue itself |
| V | Monitoring / reliability | COMPLETE | Health metrics, structured-log redaction, backup-verification surfacing, rollback drill; smoke watchdog retained permanently | H1 honest health states; H2 gate coverage |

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
   integration" despite approved approval cards; reads work; a
   retry confirmed the block persists. Maintainer fix: Contents +
   Pull requests write for the App on this repository. This gate
   blocks only integration of queued work, not local engineering.

## Push queue when write access returns

Strictly in order, one single PR per wave, owner present for approval
cards, one card at a time:

1. **Wave F** — tip `494aa85f`, 27 files, manifest
   `wavef-pushfiles-nul`. Branch from main `65b92970`, push manifest
   files, read back, single PR, verify diff/markers, CI green
   including steps 24/25/28 + Secret Scan on the exact head, merge
   pinned, read markers back on `main`, confirm zero open PRs.
2. **Wave G** — tip `13a47099`, 32 files, manifest
   `waveg-pushfiles-nul`, same procedure onto the post-F main.
3. **Wave H** — tip `ea473004`, 33 files, manifest
   `waveh-pushfiles-nul`, same procedure onto the post-G main.

Each push is a 3-way merge onto current `main`, explicitly verifying
that prior-wave markers survive (the Wave C/E near-misses showed a
whole-file push from a stale stack can silently revert the previous
wave). A wave's areas are reclassified only after its merge is read
back on `main` with CI green on the exact head; until then F, G, and
H remain PARTIAL/BLOCKED as classified above.
