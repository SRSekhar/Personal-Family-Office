# Mission 10 Workstream I — Data Quality & Historical Integrity Audit

Base: main `8d5d1079` (verified live 2026-12-19). Synthetic fixtures only.

## Coverage map (existing, verified by inspection)

| Mandate item | Where it is covered | Status |
|---|---|---|
| Deterministic fixture validation | Package test suites (calculators/analytics/models/reports); acceptance fixtures (CA ₹900/₹325, family ₹85,000) | Covered; repeatability now pinned cross-cutting in `tests/product-acceptance/m10-integrity.test.mjs` |
| Provenance / audit | Transaction provenance stamped at commit boundaries (Mission 9 seq 6/7); audit JSONL identifier-only; correction history preserved | Covered |
| Snapshot reproducibility | PortfolioSnapshot / drawdown snapshot tests; as-of CA reproducibility tests (seq 4) | Covered |
| Backup/restore all collections | `scripts/dashboard/backup-restore-acceptance.test.mjs` round-trip deep equality; export self-validation; unknown-key refusal; disclosed exclusions | Covered; collection-count tripwires now pinned in m10-integrity |
| FIRE tripwire 37 | `fire-planner-browser-smoke.mjs` exact-count assertion (33 required + sessions + runs + dashboardImportHistory + consolidatedFamilyWealthRecords, always carried since Mission 10 F persistence wiring) | Pinned; must move with any always-carried collection |
| License pins 7 | `scripts/security/Inspect-PackedLicenseArtifacts.mjs` fail-closed pins | Pinned; stale "nine pinned" report text fixed in this increment |
| Migration rollback | Pre-migration v4 backup artifact; transactional migrations; restore safety backup + atomic transaction (seq 8); `workspace-database.test.mjs` | Covered for workspace DB; see gaps |
| Duplicate import / repeated calculation | Import sessions already-committed idempotence; reconciliation content-addressed runs; correction apply refusal on repeat | Covered; XIRR/validation repeatability pinned here |
| Corporate-action double-count | Dividend double-count warning guard (exact paise, −7d/+45d); unapplied-action partition, no silent omission | Covered (warning only, owner resolution pending) |
| Family ownership no-inflation | Linked holdings counted once (15 never 115); member sums = consolidated ₹85,000 fixture; exclusions disclosed | Covered |

## Gaps / honest limitations

1. **No generic migration-rollback drill for future schema versions.** Rollback
   evidence exists per-migration (pre-migration artifact, atomic restore,
   verified online backup before restore), but there is no automated
   "migrate up then restore down" drill for a hypothetical v17. Any Mission 10
   workstream adding a persisted collection must: add it as optional v16 (or
   bump schema with migration), extend backup validation, update the FIRE
   tripwire if always-carried, and add a round-trip test — the m10-integrity
   pins will fail until the counts are consciously updated.
2. **Historical outcome-report bodies** are persisted but not
   endpoint-addressable by session (Mission 9 limitation, unchanged).
3. **Dividend double-count resolution** is warning-only; per-occurrence
   resolution is an owner decision (decision sheet).
4. **Browser-journey evidence** cannot be produced in the agent sandbox
   (network namespace); CI step 28 remains the arbiter.
5. **Tax-rule correctness** (workstream B) cannot be integrity-verified here:
   rules must stay configurable/versioned; no hardcoded jurisdictional claims
   were audited in this increment.

## Rules for Mission 10 workstreams adding persisted state

- Optional-v16-collection pattern preferred; strict per-record validation;
  older backups byte-stable; restore/PUT preserve-merge.
- Update: backup validator known-keys, workspace payload assembly, FIRE
  tripwire (if always-carried), m10-integrity counts, docs.
- Deterministic fixtures with hand-computed expectations; integer paise;
  fail closed on missing/ambiguous data; never invent financial facts.
