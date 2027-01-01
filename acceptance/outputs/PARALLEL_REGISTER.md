# Parallel register — refresh head (2027-01-01, WP30-04)

**Read this head first; the 2026-12-29 register below is dated
history.** Baseline main `4649cbaa8a7dd53b98404a1261dfa7c584269e60` (merge of PR #671); zero open PRs at programme
discovery (2026-12-31), scoped to that check — the baseline and
slice states below (main `69198be2`, clone-flag blocks, Codex
strategy-exposure ownership) are superseded: Sprint 2/3 integration
landed through #658/#666/#671, the Codex originals are in this
directory preserved verbatim, and OD-05/OD-06 were ruled A/A and
applied (#660).

Standing ownership now: one owner per shared-file hotspot per work
package, coordinated before editing and re-checked on reassignment.
Hotspots: `apps/dashboard/app.js`, `apps/dashboard/index.html`,
`apps/dashboard/styles.css`,
`scripts/dashboard/e2e-product-journey.mjs`,
`scripts/dashboard/serve.mjs`, workspace storage/snapshot modules,
each `packages/*/src` public surface, and the status registers
(`.ai/PROJECT_STATE.md`, `.ai/HANDOFF.md`, `.ai/CURRENT_SPRINT.md`,
`.ai/BACKLOG.md`, `acceptance/outputs/REMAINING_GAPS.md`).
Programme rule: implementation and PR opening proceed without
waiting for the owner; PR completion/merging waits for the owner.
Clone safeguards below remain in force for flagged copies.

---

# Parallel register — ownership, slices, clone safeguards

Date: 2026-12-29 (Asia/Calcutta). Baseline `main`
`69198be24636315e3bd3a2e07ea219b3988f807d`, zero open PRs at check.

## Ownership boundaries (standing)

- Muse: primary development/delivery for authorized remediation
  slices; focused PRs, CI green on exact head, **no merge without
  review**.
- Codex: independent review/remediation owner; currently working the
  strategy-exposure issue (A01-C05-03) and regression root-cause
  investigation. **Muse must not modify Codex strategy-exposure or
  regression-investigation files.** This slice touched none.
- ChatGPT: technical lead / final acceptance.
- Owner (Sekhar): OD-05/OD-06 rulings, paid/broker/market-data/tax
  gates, acceptance-document supply.

## Slice register

| Slice | Scope | State |
|---|---|---|
| sprint1-remed-a | Delta-retest prep C02-01, C03-01/02, C04-01, C05-01/02 | Static verdicts only; execution blocked by clone flag; retest plan ready for fresh copy |
| sprint1-remed-b | C04-03 sector, C10-01 mobile nav, C09-02 timer | Blocked before re-confirmation (clone flag); fix directions recorded |
| sprint1-remed-c | Report on file locally | Not processed by this slice |
| remediation-slice2 / pfo-remed-slice3 | Parallel remediation trees exist locally | Other-owned; not read, edited, or processed by this slice |
| This slice (slice 1 docs/registers) | `acceptance/outputs/` registers + provisional register + clone safeguards | Docs-only PR, no source changes, no merge |

No two slices may modify the same files; shared hotspots
(`scripts/dashboard/serve.mjs`, `packages/backtesting/src/simulation.ts`,
`InvestmentLedgerAnalysis.ts`, `apps/dashboard/app.js`) require a
single named owner per change.

## Clone safeguards

Owner ruling 2026-12-29: controlled processing of **fresh verified
copies** is authorized; **flagged clones stay untouched**.

Inventory performed read-only (plain file/metadata viewing only; no
git, build, test, install, or edit inside any flagged tree; only
sample metadata was inspected):

| Tree | HEAD ref (`.git/HEAD`) | Remote | Non-sample hooks | Secret-named files (depth ≤2) | Disposition |
|---|---|---|---|---|---|
| `~/workspace/sprint1-remed-a/repo` | `refs/heads/main` (cloned at 69198be2 per its manifest) | `https://github.com/SRSekhar/Personal-Family-Office.git` | none | none found | FLAGGED — untouched |
| `~/workspace/sprint1-remed-b/repo` | `refs/heads/muse/sprint1-reliability-hardening` (from 499b65e4-era clone, not updated to 69198be2) | same | none | none found | FLAGGED — untouched |
| `~/workspace/PFO-Muse-Sprint1` | `refs/heads/muse/sprint1-reliability-hardening` (499b65e4) | same | none | none found | FLAGGED — untouched |

Safeguard rules going forward:

1. Never run, build, test, install, import, edit, or run git/package
   commands inside a flagged tree. Plain-text reading only, and only
   where needed for inventory.
2. New work uses a fresh copy cloned from a live-verified `main` SHA
   (record SHA, remote, branch before processing), in its own
   directory, never overwriting an existing tree.
3. Verify provenance before processing: remote URL is the canonical
   repo, HEAD matches the verified SHA, no non-sample hooks, no
   secret-named files; synthetic data only, IST timezone for tests.
4. This docs slice needed no clone: files were authored in a clean
   staging directory and pushed via the GitHub connector to a new
   branch from `main`; branch head and CI are reported in the PR.
5. Flagged trees are preserved (not deleted) until the owner directs
   disposal; uncertain ownership = protected.
