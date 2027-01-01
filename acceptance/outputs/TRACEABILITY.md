# Traceability — refresh head (2027-01-01, WP30-04)

Baseline main `4649cbaa8a7dd53b98404a1261dfa7c584269e60` (merge of PR #671) (zero open PRs at 2026-12-31 discovery, scoped
to that check). The Sprint 3 head and archived Sprint 2 table below
remain accurate for their dates; add #671 as the Sprint 3
integration merge (containing #667/#668 and the journey/paper
work) and #658/#666 as the earlier integration merges. #671's
4,590 tests are PR-body evidence (Windows and Linux CI), reported
not re-run in this refresh. OD-05/OD-06: ruled A/A, applied #660.
Sole current summary: [REMAINING_GAPS.md](REMAINING_GAPS.md).

---

# Sprint 3 assurance

WP30-06 delta retest vs main `4649cbaa` (2027-01-01):
[docs/audit/DELTA_RETEST_4649CBAA.md](../../docs/audit/DELTA_RETEST_4649CBAA.md)
— 16 S1s: 7 FIXED / 6 PARTIAL / 3 OWNER-GATED / 0 STANDING, with
targeted-suite evidence (251 tests, IST). Historical rows below are
unchanged; the delta document supersedes their state column only
where it cites evidence.

Use the [authoritative current register](REMAINING_GAPS.md). [Test and journey evidence](SPRINT3_ASSURANCE.md) records limits. #667 adds catalog-copy rehearsals. #668 adds split invariants and typed store verification. The review desk appends research revisions and validates automation drafts without activation.

## Archived through Sprint 2

Earlier statuses below describe their respective review dates. The current register supersedes all outstanding-action lists below.

# Sprint 2 traceability

| Work | PR | Evidence and limitations |
| --- | --- | --- |
| OD-05 and OD-06 | #660 | simulation, walk-forward, run-storage and paper-risk tests check timing, execution audit, legacy records and contingent sales. |
| Corporate actions | #661 | CorporateActionCollection and InvestmentLedgerSeries reject unsupported terms and preserve predecessor lot economics. |
| Recovery | #663 | Side-store restore verifies input bytes again and refuses rollback over a competing commit. Separate directories and SQLite copy validated. |
| Dependency advisories | #662 | ESLint and config-array minimatch 11.0.9 and 11.0.23 consolidated to 11.0.31. TypeScript ESLint typescript-estree semver 7.8.5 upgraded to 7.8.6. rimraf now resolves glob 15.0.20 and path-scurry 4.1.8 ([glob advisory](https://github.com/advisories/GHSA-w4g8-mp59-hhc3)). Frozen install and packed license pin checks retained. |
| Windows backup | #665 | All staged files must be empty and protected before writing. Tests inspect Windows permissions and inject ACL failure. Requires a trusted staging parent. |
| Strict JS | #664 | tsconfig.boundaries.json runs with pnpm typecheck. JS_BOUNDARIES.md lists untyped modules. |
| Review desk | Sprint 2 dashboard | e2e-product-journey.mjs exercises committee decisions, job pause, permission errors, watchlist, source assessment and reviewed paper request preparation. Existing portfolio and report navigation retained. |

Advisories tracked through [minimatch cache accounting](https://github.com/advisories/GHSA-3924-r96c-gp9w), [minimatch compilation](https://github.com/advisories/GHSA-p9q2-3w37-w9wr) and [semver parsing](https://github.com/advisories/GHSA-rfgr-cjwv-66j6). The inventory checks the exact tarballs for the patched tools. No audit severity threshold changed.

> Historical baseline. See [integrated audit register and handover](INTEGRATED_AUDIT.md) for later verification.

# Traceability — finding → Sprint 1 PR → main → evidence owed

Baseline: `main` `69198be24636315e3bd3a2e07ea219b3988f807d`
(verified live 2026-12-29, zero open PRs at check). Codex acceptance
documents absent (see AUDIT_FINDINGS_STATUS.md); rows below trace only
what repository/memory evidence supports. "Evidence owed" is the delta
retest or confirmation still required before any closure claim.

## Sprint 1 integration chain

All merged CI-green on exact heads, pinned, read back on main:
#637→8ec2f596, #635→3bda7e80, #636→f6d0c4c5, #640→0a2a99f8,
#643→35a50bb4, #638→a2a12824, #639→cbcd4b0c, #641→3258ee9c,
#642→a19c598e, #645→bf452151, #644 superseded by replacement
#647→2f251392 (branch preserved), #646→eea0de6e,
#648→00bbe4a5 (audit evidence package), #649→69198be2 (handoff,
OD-05/OD-06 cards, Tier A plan). Suite at Mission R closure:
356 files / 4,457 tests (IST); full-suite IST run on 69198be2 itself
is not on record — standing evidence debt.

## 16 shipped-today S1s

| Finding | Sprint 1 vehicle | State at 69198be2 | Evidence owed |
|---|---|---|---|
| A01-C01-01 | — (standing) | Standing confirmation owed | Confirm still standing; Tier A WP-01/WP-13 |
| A01-C01-02 | — (standing) | Standing confirmation owed | Confirm; WP-13/WP-22 |
| A01-C02-01 XIRR false no-root | #636 | Fix present (static read, slice A); not behaviourally retested | Delta retest: AUDIT-01 repro ≈ +90.90%, SIP+dividend fuzz 0 false no-root |
| A01-C03-01 Reconciliation oversell ignores CA/corrections | #642 | Fix present (static) | Delta retest: split/bonus/correction fixtures + oversell control |
| A01-C03-02 Reconciliation cash omits CA cash | #642 | Fix present (static); duplicate-dividend matching residual | Delta retest: dividend/rights cash exact, closed-position credits |
| A01-C04-01 Risk merge drops stale/estimated | #638 (+#647 liquidity) | Fix present (static); zero-value label edge unprobed | Delta retest: order-permutation staleShare invariant, ₹0 probe |
| A01-C04-03 Sector case-split evades concentration warning | — | Standing; slice B blocked before re-confirmation | Re-confirm repro on fresh copy, then canonicalise sector identity |
| A01-C05-01 Volume cap per-order (order-splitting) | #637 | Fix present (static); reported-cap-field/bar-key residuals unprobed | Delta retest: aggregate fill ≤ session cap |
| A01-C05-02 Terminal value mixes post-window fills | #637 disclosure only | OD-05 A accepted | simulation, run-storage and walk-forward cutoff tests |
| A01-C05-03 Strategy exposure | #657 via #658 | Aggregate reservations integrated | strategy-definition and paper-risk tests |
| A01-C05-04 | — (standing) | Standing confirmation owed | Confirm; WP-09/WP-10 (Tier B, OD-gated) |
| A01-C09-02 Automation has no timer | #645 scheduler (partial) | Serialisation/concurrency fixed in #645; timer/UI residual | Confirm tick caller state; cadence is owner decision |
| A01-C09-03 | — (standing) | Standing confirmation owed | Confirm; WP-15 |
| A01-C10-01 Mobile nav deleted ≤680px | — | Standing; slice B blocked before re-confirmation | Re-confirm at 320/375px, disclosure-nav fix |
| A01-C10-02 | — (standing) | Standing confirmation owed | Confirm; WP-25 |
| A01-C10-03 | — (standing) | Standing confirmation owed | Confirm; WP-25 |

Titles are given only where the evidence base names them; untitled rows
keep their AUDIT-01 IDs without invented descriptions. Full finding
text lives in the AUDIT-01 report (local, unpublished) and the on-main
handoff protocol `docs/audit/CODEX_INDEPENDENT_REVIEW_HANDOFF.md`.

## Residuals carried from Sprint 1 integration

Fractional-share basis (#635), replay performance unbenchmarked
(#643), duplicate-dividend matching (#642), other Windows diffs
(#639), exactly-once semantics (#641), cross-process/no-timer UI
(#645), side-store backup exclusion, AI governance labels vs binding
guards, API-only surfaces (committee/automation/research), mobile nav.
Each maps to REMAINING_GAPS.md; none is closed by this docs slice.

OD-06 A accepted for A01-C05-12. See paper-risk.test.ts for settled cash, reservations, contingent proceeds and unpriced orders.
