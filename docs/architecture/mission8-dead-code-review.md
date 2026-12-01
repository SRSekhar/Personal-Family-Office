# Mission 8 — Dead-code review (report only, 2026-12-01)

> Branch `m8/docs-debt` off integration head `dae66576` (PR #506). Method:
> repo-wide import grep (excluding `node_modules`), package.json
> dependency grep, and `index.html` script-tag checks. Nothing in this
> document was deleted — deletions, if any, happen only after PR #506
> merges, in a separate change. Verdicts: **live** (imported/loaded),
> **real but unreferenced** (real code, no importer), **stub**
> (`export {}` only), **test-only** (only a test imports it).

## Verdicts

### 1. `packages/backtesting/src/dataset-eligibility.ts` — LIVE, do not remove

The recon candidate is not dead. It is imported by production code:

- `packages/backtesting/src/validation.ts:20` —
  `assertEligibleForRun, DATASET_PERMITTED_USES`
- `packages/backtesting/src/run-readiness-quality-gate.ts:16` —
  `isEligibleForRun, resolveDatasetEligibility`
- `packages/backtesting/src/index.ts:2` — re-exported from `@pfo/backtesting`

The "thin adapter" framing is backwards: this module holds the resolution
and enforcement surface the run path actually calls. The canonical
eligibility resolver lives in `@pfo/market-data` and is the authority for
dataset eligibility; this module is the backtesting-side enforcement layer
on top of it. Any consolidation would be a refactor of the run-validation
call sites, not a deletion. **Keep.**

### 2. Manifest / validation logic across `storage.ts` / `serve.mjs` / `verify-backups.mjs` — OVERLAP, distinct roles, not dead code

Three implementations of manifest/digest handling exist, with different
strictness and different jobs:

- `packages/backtesting/src/storage.ts` — strict per-entry parsers
  (`parseBackupFindingsLogEntry`, `parseBackupAccountConnectionsEntry`,
  `parseBackupAccountSyncHistoryEntry`,
  `parseBackupImportOutcomeReportsEntry`), `DIGEST_PATTERN`,
  `assertBackupManifestLimits`. Authoritative for restore: digest-verified,
  staged publish, rollback on failure.
- `scripts/dashboard/serve.mjs` (`listManagedBackups`, ~line 215–219) — a
  loose inline shape check (format, formatVersion range, `createdAt`
  string, `datasetVersions`/`artifacts` arrays) for **listing restore
  candidates only**. No digest verification at list time; the restore path
  re-validates strictly through the store, so a tampered bundle can be
  listed but never restored. This is the listing path Mission 6 fixed to
  accept formatVersion 1–3 (now 1–4).
- `scripts/ops/verify-backups.mjs` — independent offline verification
  (`checkDigestEntry`, `verifyDigestFile`, `verifyManagedBackup`,
  `drillManagedBackup`, `verifySqliteBackup`, `drillSqliteBackup`).
  Duplicates digest checking by design: it is an operator tool that must
  work without the server or the store.

**Keep all three.** A shared manifest parser that `serve.mjs` listing
could reuse is a possible refactor, but it would change listing behaviour
for partially-valid bundles (listed today, restore refused) — a
coordinator decision, not a cleanup.

### 3. `apps/dashboard/mission6-views.js` — LIVE, no duplication found

- Loaded by `apps/dashboard/index.html:39`; exports
  `initializeMission6Views()`; sole renderer of the net-worth,
  family-wealth, import-management, research, reports and settings views.
- `apps/dashboard/mission6-view-data.js` is imported by it and by its own
  test (`apps/dashboard/tests/mission6-views.test.js`).
- No newer view duplicates those sections: no `family-wealth-view` /
  `reports-view` / `net-worth-view` ids exist outside `mission6-views.js`
  and `index.html`. Newer views (asset-class views, portfolio snapshot,
  account connections, ledger workspaces) render different sections.
  **Keep.**

### 4. `@pfo/prompts` — REAL CODE, unreferenced outside its own tests

`packages/prompts/src/registry.ts` is 262 lines of real code (versioned
prompt registry: template id/version, `{{variable}}` rendering with
missing-variable refusal, SHA-256 content checksums, built-in research
templates with evidence-only guardrails) with its own tests. But no
`package.json` depends on `@pfo/prompts` and no code imports it — only the
`tsconfig.base.json` path mappings reference the name. It is the reserved
home for versioned prompts once `@pfo/ai` or `@pfo/research` wires a real
provider (AD-M7-3). **Keep;** deleting it would destroy the reviewed
prompt-registry design for no benefit.

### 5. `@pfo/charts`, `@pfo/shared` — STUBS, zero importers

Both are `export {}` only (10-line `index.ts`), with no tests and no
importers anywhere (only `tsconfig.base.json` path mappings). Reserved
placeholders per AD-M7-3. Removal is mechanically safe — delete the
package directory, the workspace entry and the path mappings — but it is a
workspace-shape change, so do it in a dedicated cleanup PR after #506
merges, not in the release PR. **Keep for now; removal is safe later.**

### 6. `@pfo/research` — REAL CODE, test-only usage

Real engine (`contracts`, `engine`, `metrics`, `peers`, `prompt`,
`provenance`, `report`, `thesis`, `repository`, `validation`) with its own
tests. Its sole importer is the product acceptance suite,
`tests/product-acceptance/workflows-a-i.test.mjs:64`
(`FileResearchRunRepository`, `runInvestmentResearch`). No production
importer exists, and `@pfo/ai` does not import it. It is exercised by
acceptance workflow F, so it is not dead — it is the research engine
behind the acceptance test, awaiting a production caller. **Keep;**
wiring it into a production caller is a product decision, not a cleanup.

## Summary table

| Candidate | Verdict | Action |
|---|---|---|
| `backtesting/src/dataset-eligibility.ts` | Live (run validation + gate + index re-export) | Keep |
| manifest/validation overlap (`storage.ts` / `serve.mjs` / `verify-backups.mjs`) | Overlap, distinct roles (strict restore / loose listing / offline verify) | Keep; shared-parser refactor is a coordinator decision |
| `apps/dashboard/mission6-views.js` (+ `mission6-view-data.js`) | Live (index.html, sole renderer of 6 views) | Keep |
| `@pfo/prompts` | Real code, no external importer | Keep (reserved for provider wiring) |
| `@pfo/charts`, `@pfo/shared` | `export {}` stubs, zero importers | Keep for now; safe to remove in a later cleanup PR |
| `@pfo/research` | Real code, acceptance-suite-only usage | Keep (workflow F engine; production wiring is a product decision) |

**Nothing is proven dead.** The only safe removals are the two stub
packages, and those wait for a post-merge cleanup PR.
