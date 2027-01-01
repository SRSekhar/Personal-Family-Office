> **Refresh head (2027-01-01, WP30-04): historical handoff,
> superseded as status.** The review this document prepared has
> since been delivered: the Codex originals are on main in
> `acceptance/outputs/` (historical pin `69198be2`, preserved
> verbatim), Sprint 2/3 integration landed through #658/#666/#671,
> and baseline main is `4649cbaa8a7dd53b98404a1261dfa7c584269e60` (merge of PR #671) (zero open PRs at 2026-12-31
> discovery, scoped to that check). "Development remains paused"
> and the exact-SHA pin below describe 2026-12-29 only; the
> 30-Day Transformation Programme launched 2026-12-31 governs now.
> Current summary: `acceptance/outputs/REMAINING_GAPS.md`. The
> protocol and 16-S1 checklist below are preserved as history.

# Slice A — Live-main refresh, audit-docs comparison, Codex exact-SHA handoff + 16-S1 delta retest protocol

Read-only slice. No repository changes, no approval cards. Prepared 2026-12-29
~05:25 UTC (10:55 IST) from live GitHub read tools against
`SRSekhar/Personal-Family-Office`, plus the local AUDIT-01 register at
`~/workspace/audit01/PFO-MASTER-AUDIT-REMEDIATION-ROADMAP.md`.
Development remains paused; this document authorizes nothing.

## 1. Live main vs the pinned baseline

| Item | Value (live, this slice) |
|---|---|
| Live `main` HEAD | `00bbe4a5311845970769b34a831833608108ef5b` — "Merge pull request #648 from SRSekhar/docs/post-sprint1-audit" (2026-12-29T05:17:16Z) |
| Pinned baseline | `eea0de6e1006aa949eea790f43c56112f699787f` — merge of #646, docs(ai) operating model (2026-12-29T04:27:06Z) |
| Relationship | `eea0de6e` is an ancestor of live main, exactly 2 commits behind |
| Delta | `3d2ebf5002c216735bde76e08c64a1eedc1bd116` "docs(audit): post-Sprint 1 evidence package and roadmap" + merge `00bbe4a5` (#648). Nothing else |
| Open PRs | **Zero** (`list_pull_requests state=open` returned `[]`) |
| #648 exact-head checks | Head `3d2ebf50`: "Build, typecheck, lint, and test" **success** (run 52454539549), "Scan current changes and Git history" **success** (run 52454539568) |
| #646 exact-head checks | Head `13d73222`: Build **success** (run 52437257462), Secret Scan **success** (run 52437257482) |

Caveats on the check evidence: `get_status` (combined commit status) reports
`pending` with `total_count: 0` for both PRs — that is the absence of legacy
commit statuses, not a failing check; the check-runs above are the operative
signal. Check runs attach to PR heads, not to the merge commits
`eea0de6e`/`00bbe4a5` themselves; post-merge main CI on either merge SHA is
**not on record** via these read tools (see §5).

Immediately below `eea0de6e` on main, for orientation: #647 `2f251392`
(illiquidity, resolved onto #638), #645 `bf452151` (automation fencing),
#642 `a19c598e` (reconciliation), #641 `3258ee9c` (SQLite receipts),
#639 `cbcd4b0c` (Windows roots), #638 `a2a12824` (valuation quality),
#643 `35a50bb4` (timestamp isolation), #640 `0a2a99f8` (pending sells),
#636 `f6d0c4c5` (XIRR), #635 `3bda7e80` (FIFO lots), #637 `8ec2f596`
(quant session volume). These match the merge SHAs quoted in the audit
package (§2) — spot-verified against live `list_commits`, no discrepancy.

**Conclusion:** live main has moved past the pinned baseline by one docs-only
PR. The code tree at `00bbe4a5` differs from `eea0de6e` only in the five
Markdown files in §2. Any statement "main is `eea0de6e`" in the audit package
was true at preparation and is now stale by exactly that delta.

## 2. Audit docs on main `00bbe4a5` — comparison

PR #648 changed 5 files, +233 / −0, all Markdown:

| File | Change | Blob SHA at `00bbe4a5` |
|---|---|---|
| `docs/audit/PFO_INDEPENDENT_AUDIT.md` | added, +86 | `dfa0d4403cd0edefcfec02bfa28f1e6a348233cd` |
| `docs/audit/PFO_MASTER_REMEDIATION_ROADMAP.md` | added, +72 | `b9ccef133722f4fcec45b0023887eb29665441ff` |
| `docs/audit/PFO_CAPABILITY_EVIDENCE_MATRIX.md` | added, +32 | `a7f2d8a38ca5b9c604384e78c2776038f8c658e2` |
| `.ai/HANDOFF.md` | modified, +21 (prepended post-Sprint-1 section) | — |
| `.ai/PROJECT_STATE.md` | modified, +22 (prepended post-Sprint-1 section) | — |

Comparison findings:

1. **Self-referential baseline.** All three audit docs and both `.ai`
   prepends pin `eea0de6e` as "baseline verified live / exact SHA for Codex
   review", yet they exist only from `00bbe4a5` onward. This is coherent
   (the package describes the code at `eea0de6e`; its own landing commit is
   docs-only) but must be stated explicitly in the handoff (§3), or a
   reviewer checking out `eea0de6e` will not find `docs/audit/` at all.
2. **Internal consistency.** The three docs agree with each other and with
   AUDIT-01 headline arithmetic: 143 findings, Critical 0, S1 16 standing
   shipped-today / 22 at package-activation, S2 72, S3 44, S4 1, 134 deduped
   tickets, verification 45/143 with 0 refuted; capability matrix 49 =
   17 VERIFIED / 26 PARTIAL / 4 OWNER-GATED / 2 NOT DELIVERED at `71b6e30b`,
   explicitly not re-rated after Sprint 1. Roadmap WP numbering and Tier A
   sequencing (WP-01, WP-02→03→04/05/06, WP-13→14→15, WP-16) match AUDIT-01
   Part V. Residuals R1/R2/R4/R5 and owner decisions OD-05/OD-06 are carried
   consistently across audit doc and roadmap.
3. **Honest evidence debt, already disclosed in-package.** Full local IST
   suite on final main not re-run; most Sprint 1 heads CI-green against base
   `499b65e4`, not the integrated tree; #644 never had CI and #647 equivalence
   is predicate+tests, not diff-provable; Codex review pending/unavailable at
   preparation; package is explicitly *not* self-acceptance. This slice
   confirms those disclosures are present and does not cure any of them.
4. **Compression risk.** The on-main roadmap is a 72-line condensation of a
   ~6,000-line AUDIT-01 register that remains local-only
   (`~/workspace/audit01/`, not published). Finding-level detail (the 16 S1
   IDs, repros, V1–V4 dispositions) is **not** in the repo. A Codex reviewer
   with only repo access cannot retest finding-by-finding from `docs/audit/`
   alone — §4 therefore enumerates the 16 IDs explicitly, and the handoff
   must either attach the AUDIT-01 register or accept summary-level review.
5. **No code, config, workflow, or test files** were touched by #648, so the
   delta cannot change behaviour; it also cannot serve as integrated-tree
   test evidence beyond its exact-head CI.

## 3. Formal Codex handoff (exact-SHA)

> **To:** Codex (independent reviewer) · **From:** Muse (primary developer,
> paused) via owner · **Date:** 2026-12-29
>
> **Review target (code):** `eea0de6e1006aa949eea790f43c56112f699787f`
> **Review target (docs):** `00bbe4a5311845970769b34a831833608108ef5b`
> (live main at handoff preparation; zero open PRs). The two differ only by
> PR #648's five Markdown files (+233/−0: `docs/audit/` ×3, `.ai/HANDOFF.md`,
> `.ai/PROJECT_STATE.md`). Verify that claim yourself with
> `git diff --stat eea0de6e..00bbe4a5` before relying on it; if main has
> moved again, re-pin and report the new delta rather than reviewing a
> moving target.
>
> **Scope.** Independently inspect merged Sprint 1 diffs #635–#643, #645,
> #647 (replacement for #644, closed superseded) and #646: diffs, tests,
> and behaviour on the integrated tree — not against base `499b65e4`, which
> is what most exact-head CI actually ran against. Prioritise (a) the 16
> standing S1 findings and their Sprint 1 delta (§4), (b) AUDIT-01 Tier A
> (WP-01, WP-02–06, WP-13–16), (c) disclosed residuals: A01-C05-02
> terminal-timing (OD-05), pending-sell cash credit (OD-06), fractional
> basis rounding, large-replay performance, duplicate-dividend matching.
>
> **Rules of engagement.** Read-only review first; do not duplicate Muse
> implementation; coordinate file ownership before any remediation.
> Hotspots, one editor at a time: `serve.mjs`,
> `InvestmentLedgerAnalysis.ts`, `simulation.ts`, `workforce-runtime.ts`,
> dashboard `app.js`/`index.html`. Muse does not mark its own work accepted;
> your findings go to the owner, who alone lifts the development pause.
>
> **Gates (unchanged, fail-closed).** No live trading (prohibited), no paid
> AI/market-data activation, no broker connection, no RSS/external ingestion
> without recorded consent, no transfers, no tax-rule invention, no use of
> restricted NSE data for simulation. Parallel-agents workflow stays paused
> (canary diagnostics unverified); no bypassPermissions, broad permissions,
> or secret changes.
>
> **Evidence you may rely on, and its limits.** Exact-head Build + Secret
> Scan success per merged PR (pinned); local IST targeted counts quoted in
> `docs/audit/PFO_INDEPENDENT_AUDIT.md`. **Not** on record: full IST suite on
> `eea0de6e`/`00bbe4a5`, post-merge main CI on the merge SHAs, #644 CI,
> historical AUD-001…086 register. Treat absence as absence, not as pass.
>
> **Deliverable.** Per-finding verdicts for §4 (fixed / narrowed / standing /
> refuted, with repro or test evidence on the exact SHA), any new findings
> with severity, and a remediation order recommendation. State the exact SHA
> you actually inspected in your report header.

## 4. Delta retest protocol — the 16 standing S1 (shipped-today)

### 4.0 Which 16, and why

AUDIT-01 filed 26 S1 (P1/High). Verification permanently downgraded 4
(A01-C04-02/04/05/06), and downgraded 6 for shipped wiring only
(A01-C09-01; A01-C08-01…05, which stand again at activation/package level,
giving 22). The 16 standing shipped-today are therefore:

C01-01, C01-02 · C02-01 · C03-01, C03-02 · C04-01, C04-03 ·
C05-01, C05-02, C05-03, C05-04 · C09-02, C09-03 · C10-01, C10-02, C10-03
(all prefixed `A01-`). Quoting "16 S1" without the activation qualifier, or
"26 S1" without the verification qualifier, misrepresents the register.

Sprint 1 plausibly touches only a subset. The protocol below separates
**delta retests** (Sprint 1 claims a fix/narrowing — retest must try to
break it) from **standing confirmations** (no Sprint 1 claim — confirm the
finding still reproduces on the exact SHA so the register stays honest).
A finding is "fixed" only if the original AUDIT-01 repro now fails *and* a
regression test pinning it exists on the integrated tree; "narrowed" if the
repro survives in reduced scope (state the surviving scope); otherwise
"standing". Verdicts require evidence on `eea0de6e`/`00bbe4a5`, run under
IST (`TZ=Asia/Calcutta`), not UTC.

### 4.1 Delta retests (Sprint 1 claim exists)

| ID | Finding | Sprint 1 claim | Retest |
|---|---|---|---|
| A01-C02-01 | XIRR root-isolation bounds exclude root; SIP+dividend streams falsely "no root" | #636 endpoint isolation | Replay AUDIT-01 SIP+dividend repro; multi-sign-change streams; short endpoint gaps; confirm root found and matches independent solver; check no-root still reported only when genuinely rootless |
| A01-C03-01 | Reconciliation oversell scan ignores corporate actions/corrections | #642 CA reconciliation | Oversell scan across split/bonus/merger fixtures; corrections replay; duplicate-dividend residual probed separately (known uncured) |
| A01-C03-02 | Reconciliation cash omits CA cash while holdings include it | #642 | Cash leg vs holdings leg tie-out on dividend/rights fixtures; statutory treatment must remain fail-closed, not invented |
| A01-C04-01 | Risk adapter keeps first position's valuation status; stale share can read 0% (order-dependent) | #638 valuation quality/historical classification | Permute account/position order; stale+fresh mixes; stale share invariant under permutation |
| A01-C05-01 | Volume-participation cap per-order, not per-session (order-splitting) | #637 session-volume sharing | Split one intent into many orders same session; aggregate participation ≤ cap; cross-session reset correct |
| A01-C05-02 | Terminal value mixes post-window fills with stale pre-fill closes; XIRR/CAGR inherit | #637 disclosure only — **distortion uncured, OD-05** | Confirm disclosure/labelling present and accurate; confirm distortion still measurable (expected standing/narrowed, not fixed); no silent policy choice |

Adjacent non-S1 delta checks worth bundling (activation-level S1 / downgraded):
A01-C09-01 concurrent tick/cancel resurrection vs #645 fencing (race tests
deterministic, cancellation preserved); A01-C04-02 illiquid-cash emergency
cover vs #647 (explicit illiquidity respected; note #647 equivalence to
#644 is asserted, not diff-provable — retest behaviour, not ancestry).

### 4.2 Standing confirmations (no Sprint 1 claim; expect standing)

| ID | Finding | Confirmation |
|---|---|---|
| A01-C01-01 | Main product surface (dashboard/server ~90k lines) outside type system | Structural; confirm no typing migration landed; rate by change-risk, not repro |
| A01-C01-02 | `scripts/dashboard` undeclared app importing `dist/` directly | Confirm import graph unchanged; build-order fragility still present |
| A01-C04-03 | Sector identity case/whitespace-sensitive; concentration split evades warnings | Case-variant sector fixtures (`Banking` vs `banking`); whitespace sub-claim was refuted in V2 — do not re-file it |
| A01-C05-03 | Strategy constraints checked per-intent vs settled state; aggregate breach (cf. #640 pending-sell residual, OD-06) | Multiple intents each within limit, aggregate over; pending sells funding buys with cash 0 |
| A01-C05-04 | PIT mode structurally excludes delisted/leaving instruments (survivorship) | Universe with delisting fixture; confirm exclusion + fail-closed mitigant behaviour; no restricted-data workaround |
| A01-C09-02 | No timer / no in-repo tick caller; durable automation never fires by itself | Confirm still API/explicit-tick only after #645; serialisation-before-timer order respected |
| A01-C09-03 | Parallel-agents workflow in-tree contradicts paused/Calculator-only state | Read workflow YAML as-is (do not modify); confirm paused state + canary unverified; GitHub-side disable state needs owner/UI check |
| A01-C10-01 | Mobile navigation removed ≤680px, not replaced | Viewport check at ≤680px; nav reachability |
| A01-C10-02 | Committee/automation/watchlist/research provenance API-only | Confirm no dashboard surface landed; API behaviour only |
| A01-C10-03 | Raw-JSON textareas primary UX for quant/paper/reconciliation | Confirm creation flows unchanged |

### 4.3 Protocol rules

1. Pin first: record `git rev-parse HEAD`, confirm it equals the handoff SHA
   (or report the new pin + delta). No verdicts against a moving main.
2. Original repro before new tests: a fix that passes its own new tests but
   not the AUDIT-01 repro is narrowed at best.
3. Integrated tree only: run targeted suites plus neighbours under IST;
   exact-head CI against `499b65e4` does not substitute. A full IST suite
   run on the pinned SHA, if performed, closes the disclosed evidence debt —
   record file/test counts exactly.
4. No remediation during retest; findings and verdicts only, ownership
   coordinated afterwards. Owner-gated items (OD-05/OD-06, tax, licensing)
   are reported as blocked-on-decision, never resolved by reviewer fiat.
5. Report per ID: verdict, repro/test evidence, surviving scope if narrowed,
   and whether severity stands shipped-today and/or at activation.

## 5. Unavailable / not verified in this slice (disclosed, not assumed)

- **Codex independent review itself** — pending/unavailable; nothing here is
  independent acceptance of Muse's implementation.
- **AUDIT-01 full register on GitHub** — only the 72-line roadmap summary is
  in-repo; finding-level repros live in local `~/workspace/audit01/` only.
  §4 IDs/titles are taken from that local register.
- **Historical AUD-001…086 register and its 105 tests** — unavailable, never
  reconstructed; no closure claim possible.
- **Full IST test suite on `eea0de6e` or `00bbe4a5`** — not on record; last
  full suite was 356 files / 4,457 tests at #631 (`71b6e30b`). This slice ran
  no tests (read-only, no checkout processing).
- **Post-merge main CI on merge SHAs** `eea0de6e`/`00bbe4a5` — read tools
  expose PR-head check runs (both success, §1), not merge-commit runs.
- **#644 CI** — never existed; #647 equivalence remains predicate+tests.
- **Parallel-agents canary diagnostics** (run 52107087063, denied_tools) —
  not readable via connector; GitHub UI / owner check required. Workflow
  must not resume on this slice's say-so.
- **GitHub-side settings** (branch protection, workflow disable state,
  App installation scope) — not verified here; only commits, PR list,
  PR files, and check runs were read.
- **Blob contents via `get_file_contents`** returned metadata/blob SHAs only;
  audit-doc text above was read from PR #648's diff patches, which for added
  files is the full content. `.ai` prepends likewise from patch.
- Local clone `~/workspace/PFO-Muse-Sprint1` (Phase 0, flagged content) was
  **not** touched or processed in this slice.

## 6. Bottom line

Live main `00bbe4a5`, zero open PRs, exactly one docs-only PR past the
`eea0de6e` code baseline. The audit package is internally consistent and
honest about its evidence debt, but finding-level detail is not in the repo,
so the formal handoff (§3) pins both SHAs and §4 supplies the 16-S1 retest
list explicitly. Next step is owner's: forward §3+§4 (with or without the
AUDIT-01 register attached) to Codex, and rule on OD-05/OD-06. Pause stands.
