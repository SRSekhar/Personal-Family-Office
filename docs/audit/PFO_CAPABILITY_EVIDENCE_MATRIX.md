> **Refresh head (2027-01-01, WP30-04): dated snapshot, superseded
> as current status.** The matrix below is the 2026-12-29 evidence
> snapshot at baseline `eea0de6e`. Baseline main is now `4649cbaa8a7dd53b98404a1261dfa7c584269e60` (merge of PR #671)
> (Sprint 2/3 integrated through #658/#666/#671; zero open PRs at
> 2026-12-31 discovery, scoped to that check), OD-05/OD-06 were
> ruled A/A and applied (#660), and the Codex originals are in
> `acceptance/outputs/`. Capability statuses below were **not**
> re-verified in this docs-only refresh and must not be cited as
> current; the sole current summary is
> `acceptance/outputs/REMAINING_GAPS.md`.

# PFO Capability Evidence Matrix — 2026-12-29

Baseline main `eea0de6e`, zero open PRs. Statuses evidence-based;
screen/class/test existence alone is not completion.

| Capability | Status | Evidence / limitation |
|---|---|---|
| Wealth / consolidated net worth | Fully functional | Family registry, overview; correctness caveats inherited from analytics |
| FIRE planning | Fully functional (planning scope) | Simulation labelled, no assumed return; withdrawal/inflation Day 7 |
| Investment ledger / FIFO | Partially | Core strong; #635 lots/tax validation; fractional-basis residual |
| Mutual funds / equity | Partially | Ledger/imports; live market/broker owner-blocked, Kite fixture-only |
| Property & liabilities | Partially | Records/loans; valuation provenance limits |
| Portfolio analytics | Partially | #638 valuation quality, #647 illiquidity; sector/attribution gaps |
| Goals | Partially | Tracking/progress; funding waterfall not delivered |
| Financial intelligence | Partially | Context/evidence/anomaly wired (#630/#631); provenance labels not binding |
| AI providers | Owner-blocked | Gemini/Muse/Claude switchable, Muse selected, paid activation off; Ollama local gated |
| AI workforce | Partially | Persistent runtime + command centre live; governance/approvals not binding, backup limits |
| Multi-agent committee | Partially | API-only, dissent preserved, no dashboard UI |
| Automation | Partially | Durable jobs, #645 scheduler/fencing/cancellation; no UI, side-store backup/single-writer gaps |
| Quant / backtesting | Partially | Indicators/registry/reproducible runs; favourable-bias findings, licensed data owner-blocked |
| Paper trading | Partially (full in paper scope) | Risk/kill/persistence; #640 cash-credit residual, backup gap |
| Research / Lab | Partially | Thesis/watchlist/provenance API; ingestion consent owner-blocked |
| Reporting | Partially | Monthly/CSV/HTML tie-out; drilldown gaps remain |
| Backup / recovery | Partially | Workspace SQLite strong; side stores excluded |
| Imports / reconciliation | Partially | CSV/XLSX, idempotency; #642 CA reconciliation, duplicate-dividend residual |
| Security / permissions | Partially | Loopback/operator gate strong; no multi-user/RBAC, remote not implemented |
| Tax | Owner-blocked | Rules deferred fail-closed; no invented statutory policy |
| Live trading / broker | Owner-blocked | Prohibited without separate authorization; no credentials |

AUDIT-01 matrix: 49 rows = 17 VERIFIED / 26 PARTIAL / 4 OWNER-GATED /
2 NOT DELIVERED at `71b6e30b`; Sprint 1 narrows specific Tier A defects
without re-rating whole capabilities. Independent Codex review pending.
