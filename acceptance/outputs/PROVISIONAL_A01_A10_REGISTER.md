> **Refresh head (2027-01-01, WP30-04): this provisional register
> is void.** The Codex documents whose absence (within the stated
> 2026-12-29 search scope) justified these placeholders have since
> landed in this directory — `CODEX_INDEPENDENT_REVIEW.md`,
> `CODEX_FINDINGS_REGISTER.md`, `CODEX_16_S1_RETEST_RESULTS.md`,
> `CODEX_RECOMMENDED_REMEDIATION_PLAN.md` — preserved verbatim at
> historical pin `69198be2`, integrated through #658/#666/#671 to
> baseline main `4649cbaa8a7dd53b98404a1261dfa7c584269e60`. The
> empty A01–A10 slots below must not be filled or cited; use the
> Codex originals for findings and
> [REMAINING_GAPS.md](REMAINING_GAPS.md) for current status. The
> placeholder table is preserved below as history only.

# Provisional A01–A10 register — placeholders pending Codex documents

Status: PROVISIONAL. The four expected Codex acceptance documents
(`CODEX_*.md`, incl. `CODEX_16_S1_RETEST_RESULTS.md`,
`CODEX_FINDINGS_REGISTER.md`, `CODEX_RECOMMENDED_REMEDIATION_PLAN.md`)
were searched for on 2026-12-29 across the repository tree on `main`
(69198be2), GitHub code search, PR artifacts reachable via read tools,
and the local workspace, and were **not found** (evidence in
AUDIT_FINDINGS_STATUS.md). The only `CODEX_*.md` present is the handoff
protocol `docs/audit/CODEX_INDEPENDENT_REVIEW_HANDOFF.md`.

Until the documents are supplied, slots A01–A10 below are empty
placeholders. **No finding IDs, severities, verdicts, or remediation
items have been invented to fill them.** The AUDIT-01 IDs already on
record (A01-C01-01 … A01-C10-12; 16 shipped-today S1s listed in
TRACEABILITY.md) remain the only authoritative identifiers.

| Slot | Codex document | Finding IDs | Verdict | Reconciled |
|---|---|---|---|---|
| A01 | — awaiting supply — | — | — | No |
| A02 | — awaiting supply — | — | — | No |
| A03 | — awaiting supply — | — | — | No |
| A04 | — awaiting supply — | — | — | No |
| A05 | — awaiting supply — | — | — | No |
| A06 | — awaiting supply — | — | — | No |
| A07 | — awaiting supply — | — | — | No |
| A08 | — awaiting supply — | — | — | No |
| A09 | — awaiting supply — | — | — | No |
| A10 | — awaiting supply — | — | — | No |

## Reconciliation procedure (when documents arrive)

1. Land the supplied files verbatim in `acceptance/outputs/` in their
   own PR; record source, date, and the main SHA they were written
   against.
2. Map each Codex finding ID to the AUDIT-01 ID it retests or
   supersedes; flag any Codex ID with no AUDIT-01 counterpart as new,
   do not renumber.
3. Update AUDIT_FINDINGS_STATUS.md, TRACEABILITY.md, and
   REMAINING_GAPS.md from the Codex verdicts; retire this provisional
   register in the same PR.
4. Any disagreement between Codex verdicts and Muse static reads is
   resolved by behavioural retest on a fresh verified copy, not by
   editing either register to match.
