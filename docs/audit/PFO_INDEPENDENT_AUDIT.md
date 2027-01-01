> **Refresh head (2027-01-01, WP30-04): dated evidence package,
> superseded as current status.** "Codex independent review is
> pending/unavailable" below described 2026-12-29; the Codex
> originals have since landed in `acceptance/outputs/` (historical
> pin `69198be2`, preserved verbatim), Sprint 2/3 integrated
> through #658/#666/#671, and baseline main is `4649cbaa8a7dd53b98404a1261dfa7c584269e60` (merge of PR #671). OD-05/OD-06
> were ruled A/A and applied (#660). Findings and counts below are
> preserved unchanged as the AUDIT-01 record; no verdict is altered
> or closed by this head, and the AUD-001…AUD-086 register remains
> unavailable within the searched scope in
> `acceptance/outputs/SPRINT3_ASSURANCE.md`. Current summary:
> `acceptance/outputs/REMAINING_GAPS.md`.

# PFO Independent Audit — Post-Sprint 1 Evidence Package

Date: 2026-12-29. Baseline verified live: main
`eea0de6e1006aa949eea790f43c56112f699787f`, zero open PRs. This package
prepares independent review; it is **not** independent acceptance of Muse's
own implementation. Codex independent review is pending/unavailable at
preparation time and must inspect exact SHA `eea0de6e` itself.

## Scope and evidence

- AUDIT-01 (pinned `e064b29d`, engineering `71b6e30b`): 143 findings,
  Critical 0, S1 16 standing shipped-today (22 package/activation), S2 72,
  S3 44, S4 1, deduped 134 tickets; verification 45/143, 0 refuted.
  Historical AUD-001…086 / 105 tests unavailable, never reconstructed.
- Sprint 1 takeover merged #635–#643, #645, replacement #647 (for #644,
  closed superseded, branch preserved), #646 operating model. Merge SHAs:
  #637 `8ec2f596`, #635 `3bda7e80`, #636 `f6d0c4c5`, #640 `0a2a99f8`,
  #643 `35a50bb4`, #638 `a2a12824`, #639 `cbcd4b0c`, #641 `3258ee9c`,
  #642 `a19c598e`, #645 `bf452151`, #647 `2f251392`, #646 `eea0de6e`.
  Each merged only with Build + Secret Scan success on exact head, pinned.
- Local IST targeted evidence during takeover: #635/636/640/643 91/91 +
  neighbours 141/141; #637/642 130+55; overlap resolution 77/77 + serve
  72/72; #645 automation 26/26 ×3, package 49/49, full lint pass. Full
  local suite on final main was not re-run; exact-head CI arbitrated.
  Prior full suite at #631: 356 files / 4,457 tests IST.
- Mission R Days 1–10 #621–#629 and Closure #630/#631 are integrated;
  workforce/context/paper verified complete in local scope (backup limits
  disclosed); committee/automation/research partially complete (API-only).

## What Sprint 1 changed (and did not)

Fixed/narrowed: FIFO lot conservation and tax-rule validation (#635),
XIRR endpoint isolation (#636), quant session-volume/terminal timing
disclosure (#637), valuation quality/historical classification (#638),
Windows dashboard root (#639), pending paper sells/settled exposure
(#640), SQLite workspace receipts (#641), corporate-action reconciliation
(#642), timestamp isolation (#643), explicit illiquidity in emergency
cover (#647), automation concurrency fencing/cancellation (#645, root
cause CI lint, +6 deterministic race tests).

Evidence debt: most Sprint 1 heads were CI-green against base
`499b65e4`, not the integrated tree; post-merge main CI and a full IST
suite on `eea0de6e` are not on record and remain required verification.
#644 itself never had CI; #647 equivalence is asserted via predicate +
tests, not diff-provable. `.ai` state docs were frozen at the
2026-12-28 pause (stale main/PR claims) — refreshed by this package.

Not cured: A01-C05-02 terminal-timing policy (disclosure only, owner
decision); #640 pending sells credit availableCash (flagged, policy
unchanged); #635 fractional-total-basis rounding; #643 large-replay
performance; #642 duplicate-dividend matching/statutory treatment.
Sprint 1 targeted a Tier A slice; it does not close AUDIT-01.

## Principal standing risks

1. Financial figures wrong/unavailable in ordinary patterns beyond the
   Sprint 1 slice (valuation, sector, reconciliation residuals).
2. Quant favourable bias: order-splitting caps, stale terminal valuation,
   point-in-time survivorship; restricted NSE data must not be used for
   simulation without permission/licence.
3. Five JSON side stores: no lock/CAS, silent cross-instance loss, absent
   from backups while docs claimed otherwise.
4. AI/workforce governance labels not binding (spend, approvals, evidence)
   — pre-activation blockers; gates hold as shipped, paid activation off.
5. Automation durable engine has no timer/UI; serialise before scheduling
   (#645 fencing helps; lifecycle/UI remain).
6. Committee/automation/research API-only; mobile nav deleted ≤680px;
   raw-JSON quant/paper creation.
7. ~90k lines dashboard/server outside type system; four persistence
   regimes; backtesting god package; CI serial/UTC/floating toolchain.
8. Parallel-agents workflow paused, canary diagnostics unverified; do not
   resume until verified. No bypassPermissions/broad permissions/secrets.

## Verified sound

Loopback/CSRF/CSP, parameterised SQL, escaped HTML, CSV formula
neutralisation; SQLite concurrency/migration/corruption/restore;
import idempotency; licensing fail-closed; FIFO core; indicator warm-up
and no-same-bar execution.

## Codex handoff (exact SHA)

Inspect main `eea0de6e1006aa949eea790f43c56112f699787f` independently:
merged diffs #635–#647, tests, behaviour. Prioritise residuals above and
AUDIT-01 Tier A. Do not duplicate implementation; coordinate file
ownership before remediation. Muse does not mark its work accepted.
