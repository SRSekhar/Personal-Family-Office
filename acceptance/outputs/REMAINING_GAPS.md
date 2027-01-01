# Current acceptance register — refresh head (2027-01-01, WP30-04)

This remains the sole current status summary. Baseline updated from
`62128be4` (#666) to main `4649cbaa8a7dd53b98404a1261dfa7c584269e60` (merge of PR #671): Sprint 3 (#667 catalog-copy
rehearsals, #668 split invariants/typed store verification, and the
journey/paper work) integrated through #671 after the table below
was written. Zero open PRs at programme discovery (2026-12-31),
scoped to that check; this docs-only refresh did not re-verify live
PR state. #671's 4,590 tests are PR-body evidence (Windows and
Linux CI), **reported, not re-run** in this refresh; the physical
two-device drill was not performed, so the Recovery row's
"Automated only" status stands. OD-05 A / OD-06 A stand as ruled
and applied (#660). At this baseline the mobile-navigation
disclosure (≤680px, via #653/#658) still has no behavioural
browser-journey test at 320/375px; WP30-03 prepares that coverage
separately — it is not part of this baseline and the Dashboard row
is not upgraded here. No row status below is changed by this head;
rows are re-verified only by their own evidence.

---

# Current acceptance register

This is the sole current status summary. [Historical snapshots](GAPS_THROUGH_SPRINT2.md) preserve all previous entries. Baseline 62128be47c0613ca1a94c28ccb461e3f75032670. A pass here is limited to the stated behavior with synthetic inputs.

| Area | Status | Evidence and outstanding action |
| --- | --- | --- |
| OD-05 A and OD-06 A | Accepted | #660, decision cards, simulation and paper-risk tests. Freeze headline metrics at the final decision and retain late fills for audit. Open buys reserve settled cash, pending sells grant no credit. |
| Strategy | Tested | #658, strategy-definition-sizing.test.ts exercises projected holdings, pending orders and capacity. No claim of global allocation across unrelated broker accounts. |
| Sector concentration | Tested for case and spacing | FamilyWealthAnalysis.test.ts and investment-allocation.test.js cover shared identities and target options. Zero-value stale labels need separate verification. |
| Duplicate dividends | Tested for warnings | InvestmentLedgerAnalysis.test.ts checks deterministic one-to-one pairing and competing candidates. Warnings do not delete either entry. |
| Corporate actions | Partial | [Matrix](../../docs/audit/CORPORATE_ACTION_BOUNDARY.md). Owner terms needed for successor lots, settlement, tax or fraction policies. |
| Recovery | Automated only | #663, #665, #667 and [drill](../../docs/operations/SECOND_DEVICE_RECOVERY.md). Five JSON envelopes, workspace, four separate catalog copies. Interrupted rename rollback respects later changes. Crash recovery, retention and a physical two-device pass remain open. |
| Dashboard | Partial | [Journey evidence](SPRINT3_ASSURANCE.md). Local mobile navigation, research, committee, paper guide, job inspection and pause. Advanced authoring remains limited. |
| Engineering | Partial | [Strict inventory](JS_BOUNDARIES.md). See [diagnostics](SPRINT3_ASSURANCE.md) for timing risks. No timeout relief. |
| Dependencies | Snapshot only | #662 and CI 52901707668 found zero known vulnerabilities. Recheck on each release. |
| Historical audit | Blocked | Original AUD-001 through AUD-086 register unavailable. No assertion of independent closure of every AUDIT-01 item. |
| External operations | Owner and external gates | Retain manual control. No authorization for paid AI, live orders, provider feeds, scheduled jobs or engineering workers. Licensing, spend controls, exactly-once execution, workflow canary, replay benchmarking and operational recovery evidence remain outside this acceptance. |

See [Sprint 3 evidence](SPRINT3_ASSURANCE.md) and [integration history](INTEGRATED_AUDIT.md). No production certification.
