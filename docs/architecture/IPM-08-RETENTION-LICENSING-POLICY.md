# Proposal — Historical backtesting dataset retention & licensing policy

- **Status:** Proposed — **NOT approved**. This document is a proposal for the
  owner to decide on. Nothing in it authorizes deletion, expiry, pruning or
  any automated retention behaviour.
- **Date:** 2026-11-29
- **Workstream:** G (Workstream G, parallel workstreams on PR #458)
- **Branch / PR:** `feature/ipm-08-backtesting-contracts`, PR #458
  (open, ready for review, do NOT merge). Base head `ac5f4cf5`.
- **Related:** `docs/architecture/IPM-08-HISTORICAL-DATASET-STORAGE.md`,
  `docs/architecture/ADR-IPM-08-BACKTESTING-ARCHITECTURE.md`,
  `docs/architecture/IPM-08-RESTORE-ACTIVATION-DESIGN.md` (companion design),
  `packages/backtesting/src/storage.ts`, `packages/backtesting/src/contracts.ts`,
  `packages/backtesting/src/dataset-workspace.ts`, `scripts/dashboard/serve.mjs`.
- **Scope:** historical backtesting datasets only — the dedicated SQLite catalog,
  immutable source CSV artifacts, normalized observations, managed backup
  bundles and restore generations. The household financial workspace, its
  SQLite snapshot, JSON backups and cash/ledger records are **out of scope**;
  their retention is governed separately and must never be conflated with
  this policy.

## 1. Current state (verified, 2026-11-29)

These are facts about the code at `ac5f4cf5`, not proposals:

1. **No retention or expiry policy exists.** No retention period is defined
   for any backtesting artifact, and no approved deletion behaviour exists.
2. **No automatic deletion exists.** There is no delete, prune, expire, purge
   or retention method on `BacktestDatasetStore` or `BacktestDatasetWorkspace`.
   This is now pinned by a test — see §9.
3. **Storage is append-only by design.** SQLite triggers reject `UPDATE` and
   `DELETE` on `dataset_artifacts`, `dataset_versions` and `dataset_bars`
   (`trg_dataset_*_no_update` / `trg_dataset_*_no_delete` in `storage.ts`).
   The triggers reject the operation even if a caller bypasses the TypeScript
   API. Removing or weakening them is a separate, explicitly approved decision.
4. **Orphans and staging files are reported, never deleted.**
   `checkIntegrity()` reports `orphanArtifacts` and `stagingFiles` and its
   doc comment states "Never deletes anything". A crash after artifact
   publication but before catalog commit may leave an unreferenced object;
   reconciliation reports it as an orphan (storage ADR §2.3).
5. **Backups and restores never overwrite.** `createBackup()` refuses an
   existing destination; `restoreBackup()` refuses existing catalog/artifact
   destinations. Managed backups under `backtesting-backups/` are never
   rotated or deleted by the dashboard (`serve.mjs` lists only complete,
   verified bundles; incomplete/malformed manifests are not offered).
6. **Licensing is recorded as evidence, not proof.** Every dataset carries
   `BacktestDatasetSource` (`contracts.ts`): `kind`, `name`, `url?`,
   `licenseName`, `licenseStatus` (`reviewed` | `unreviewed` | `restricted`),
   `termsUrl?`, `attributionText`, `retrievedAt`, `contentDigest`,
   `licenseReviewedAt?`, `pointInTimeStatus`. The storage ADR (§4) states
   license text, attribution and retention permissions are *evidence, not
   proof that redistribution is allowed*, and data whose license prohibits
   the intended local storage/use must not be imported or retained.
7. **First-release scope is narrow.** NSE daily OHLCV only, user-supplied /
   offline CSV only. No provider has been selected, no provider terms have
   been reviewed, and no real market data has been imported. Any retention
   rule that presupposes a particular vendor's terms would be fabricated.
8. **Resource ceilings exist and fail closed** (`BACKTEST_STORAGE_LIMITS`):
   64 MiB per source CSV, 1,000,000 observations per dataset, 16 MiB backup
   manifest, 512 MiB backup catalog, 100,000 artifacts/versions per backup,
   2 GiB aggregate backup artifacts. Oversized inputs are rejected, never
   truncated. These ceilings bound a single import/backup; they are not a
   retention policy and do not bound total storage over time.
9. **Storage is local-only and unencrypted.** Catalog/artifacts default
   outside the repository (OS-resolved paths, `0600` catalog permissions on
   non-Windows). Device protection remains the owner's responsibility.

**Consequence:** until the owner approves a policy, the effective retention
rule is *retain everything, delete nothing, automatically or otherwise*.
That is the safe default and this proposal does not change it.

## 2. Principles

1. **Reproducibility before economy.** A backtest result is only
   reproducible while its source artifact, catalog version and normalized
   rows exist. Deleting source evidence destroys the audit trail for every
   run that used it. Storage is cheap; irreproducible research is not.
2. **License governs retention.** A license may *require* retention (e.g.
   keep attribution/provenance for as long as derived results are kept) or
   *require* deletion (e.g. on expiry, on termination, or for time-limited
   evaluation data). Where the license is unknown, retention is indefinite
   and deletion is forbidden — see §4.
3. **Never automatic.** No timer, count, disk-pressure trigger, startup
   sweep or background job may delete, expire or overwrite backtesting data.
   Any future deletion is a deliberate, per-item, owner-confirmed manual
   act (§7). "Automatic" includes "automatic after N days" and "automatic
   when disk is full".
4. **Fail closed on doubt.** Unknown license, ambiguous provenance, a
   dataset referenced by a retained run, a missing backup, or an open store
   all block deletion. The burden is on the deleter to prove deletion is
   safe and permitted, not on the data to prove it should stay.
5. **Deletion is irreversible and therefore recorded.** There is no
   un-delete for a content-addressed artifact once its bytes are gone
   (the digest can prove what was lost, not recover it). Every approved
   deletion must leave an auditable record (§8).
6. **One policy per artifact class.** Source bytes, catalog rows, backups
   and restore candidates have different identities, different license
   exposure and different failure modes; they do not share one expiry date.
7. **No silent coupling to the household workspace.** Backtesting retention
   never deletes, expires or modifies household ledger, cash, valuation or
   snapshot data, and household retention never deletes backtesting data.

## 3. Artifact inventory

| # | Artifact | Identity | Where it lives | What references it |
|---|---|---|---|---|
| A1 | Original source CSV bytes | SHA-256 of exact bytes; `sha256/<xx>/<yy>/<digest>.csv` | Immutable artifact directory, outside repo | `dataset_artifacts.raw_digest`, dataset versions, backup manifests |
| A2 | Dataset version + normalized OHLCV rows | `(dataset_id, version)`; normalized SHA-256 | Dedicated catalog SQLite (`dataset_versions`, `dataset_bars`) | Backtest runs (by dataset id/version), backup manifests |
| A3 | Catalog file itself | `catalog.sqlite` + WAL/SHM/journal; `catalogSha256` in backup manifests | OS-resolved catalog path | Every dataset version; the active store |
| A4 | Managed backup bundle | `backup-<epoch-ms>-<uuid>`; `manifest.json` (`PFO-BACKTEST-BACKUP`, v1) | `backtesting-backups/` (or `PFO_BACKTEST_BACKUP_DIRECTORY`) | Restore candidates; disaster recovery |
| A5 | Restore generation (candidate) | UUID generation id; `backtesting-catalog-restores/<uuid>/`, `backtesting-artifact-restores/<uuid>/` | Beside active storage, outside repo | The future active store, if activated (see companion design) |
| A6 | Orphan artifact | SHA-256 with no catalog row | Artifact directory | Nothing (by definition); reported by `checkIntegrity()` |
| A7 | Staging file | Random UUID `*.part` | `artifactDirectory/.staging/` | The import/backup/restore in flight |
| A8 | Run results / provenance records | (Not yet persisted — run-result persistence is open work) | — | Would reference A1/A2 by id, version and digest |

Notes:

- A1 is deduplicated by digest: identical bytes share one file, but each
  import keeps its own catalog provenance row. Deleting "a dataset" must
  never delete a shared A1 file while another version still references it;
  reference counting is required before any A1 deletion is even considered.
- A2 rows are immutable by trigger. "Retiring" a version (making it
  ineligible for new runs while keeping its evidence) is a different
  operation from deleting it, and is the preferred alternative to deletion
  in almost every case — see §5.4. Retirement itself is not implemented
  and needs its own design; it must not be improvised as a delete.
- A5 generations are *candidates*, not active data. Their retention is
  governed by the activation design (§6 of the companion document), not by
  backup rotation.

## 4. Licensing

### 4.1 What is recorded today

Import requires explicit source metadata: source kind/name, license name,
`licenseStatus`, attribution, retrieval time and content digest. A dataset
with `licenseStatus: 'unreviewed'` or `'restricted'`, or with insufficient
point-in-time evidence, may be imported for inspection but remains
ineligible for a validated run (package README). That gate is about *use*;
this policy adds the *retention* side of the same evidence.

### 4.2 License categories (proposed)

| Category | Meaning | Retention consequence |
|---|---|---|
| `reviewed-permissive` | Owner reviewed the terms; local storage, retention and backtesting use are permitted with attribution retained | Retain per §5; attribution must survive as long as the data does |
| `reviewed-restricted` | Owner reviewed the terms; use is permitted only within stated limits (e.g. no redistribution, single-device, time-limited) | Retain only within the stated limits; the limit (expiry, scope) must be recorded at import and surfaced before any use |
| `reviewed-prohibited` | Terms prohibit the intended local storage/use | **Do not import. If already imported, do not use; flag for owner-confirmed manual removal under §7** — this is the only case where deletion is the compliant outcome, and it still requires the manual process |
| `unreviewed` | No license review recorded | **Indefinite retention, no deletion, no validated use.** The data is evidence of what was received; deleting it would destroy the record that it was received unreviewed |
| `unknown / missing` | License fields absent or not credible | Treat as `unreviewed` |

No category may be inferred from a source name, a URL domain, or the fact
that a file was freely downloadable. "Publicly accessible" is not a license.
If the terms cannot be produced, the category is `unreviewed`.

### 4.3 Rules

1. **License evidence travels with the data.** A backup bundle must contain
   the catalog rows carrying `licenseName`, `licenseStatus`,
   `licenseReviewedAt` and `attributionText` (it already does, via the
   catalog snapshot). A backup that strips license metadata is not a valid
   backup for retention purposes.
2. **Attribution is retained with the artifact.** Deleting attribution
   while keeping data, or keeping derived results while deleting the
   attribution they depend on, is not permitted.
3. **Redistribution is never implied.** Nothing in this policy authorizes
   sharing, publishing or sending source artifacts or normalized rows to
   anyone, including in a backup sent off-device. An off-device copy is a
   redistribution question for the license, not a retention convenience.
4. **License change does not rewrite history.** If terms change, the change
   is recorded as a new review (`licenseReviewedAt`) against the affected
   versions; it does not retroactively re-license already-imported bytes
   and does not silently authorize deletion or continued use.
5. **Expiry is a license event, not a timer.** A time-limited license
   creates a *review date*, not an automatic deletion. On the review date
   the owner re-reviews the terms; deletion, if required, follows §7.
6. **No provider terms are claimed here.** No NSE, exchange, vendor or
   data-provider license has been reviewed in this workstream. Any future
   provider adapter must record its actual terms before its data is
   retained under this policy; until then its data is `unreviewed`.

## 5. Retention periods (proposed)

All periods below are **proposals for owner approval**. The recommended
default where a period is given as "indefinite" is deliberate: for a
single-user, local-first research store with no measured growth problem,
indefinite retention is the correct starting point. Time/count limits are
offered as options the owner may choose instead — they are not
recommendations unless marked as such.

### 5.1 Proposed table

| Artifact | Proposed retention | Rationale | Deletion ever allowed? |
|---|---|---|---|
| A1 source CSV artifacts | **Indefinite** — no expiry | Source of truth; reproducibility; license evidence | Only via §7 manual process, and only when no dataset version references the digest |
| A2 dataset versions + normalized rows | **Indefinite** — no expiry | Append-only audit trail; runs cite id/version/digest | Only via §7, and only together with (or after) its A1 artifact's eligibility is established |
| A3 catalog file | **Indefinite** — the catalog is never "expired" | It is the index of everything else; expiring it orphans A1 | Only via §7 as a whole-store retirement (see §5.5), never piecemeal |
| A4 managed backup bundles | **Keep-all (recommended).** Option B: keep latest 5 verified bundles + any bundle referenced by a retained run. Option C: 12-month minimum for superseded bundles, never the latest verified bundle | Backups are the only recovery path; rotation saves little (bundles deduplicate nothing today, but each is bounded: ≤2 GiB artifacts, ≤512 MiB catalog) and risks deleting the only known-good copy | Only via §7 manual process; never automatic rotation; never delete the latest verified bundle or the only bundle covering a retained dataset version |
| A5 restore generations (candidates) | **Until the activation decision, then per the companion restore-activation design (§8).** A superseded (never-activated) candidate: retain ≥30 days after the decision, then eligible for §7 review. An activated generation becomes the active store and inherits A3 retention | Candidates are cheap to keep and expensive to re-create (full re-verification); premature removal destroys the rollback path | Only via §7, and never while it is the rollback target for the active generation |
| A6 orphan artifacts | **Indefinite until owner review.** Report on every integrity check; review at least quarterly | An orphan may be a crashed import whose catalog commit is recoverable, or evidence of a failed import; deleting it destroys the diagnosis | Only via §7 after confirming it is unreferenced *and* no in-flight import could claim it (see §5.3) |
| A7 staging files | **Ephemeral by design, but only when ownership/age can be established safely** (existing storage-ADR rule). Staging from a completed/failed operation may be removed once the operation is known finished; staging from a live process must never be touched | Staging is not retained data; it is working state | Removal is cleanup of working state, not retention deletion — but it must still be logged, and must never remove a file a live import/restore/backup is writing |
| A8 run results (future) | **Indefinite once persistence exists**, tied to the dataset versions they cite | A result without its inputs is unverifiable | Only via §7, and only if the cited dataset versions are also being retired under the same decision |

### 5.2 What "indefinite" means

"Indefinite" means *no expiry date is set and no process will expire it*.
It does not mean "forever, regardless of circumstances": the owner may
always retire data deliberately under §7. It does mean the system must not
invent an expiry, and a future proposal to introduce one must come back
for approval with measured growth data (§6).

### 5.3 Orphans and staging — the only near-term cleanup candidates

- Orphans are listed by `checkIntegrity()` with digests. The owner review
  asks, per orphan: (a) is it referenced by any catalog row (re-check, do
  not trust a stale report)? (b) is any import/backup/restore in flight
  that could still commit a reference to it? (c) does its license permit
  deletion, or require retention? Only "unreferenced + no in-flight
  operation + license permits" makes it *eligible* for §7 — eligibility
  is not an instruction to delete.
- Staging files older than the longest plausible operation and belonging
  to no live process may be removed by the host operator with a log entry.
  "Longest plausible" must be measured, not guessed; until it is measured,
  the conservative rule is to leave staging files and report them.

### 5.4 Retirement as the preferred alternative to deletion

For most real needs — "this dataset is superseded / low quality / no
longer trusted / its license is now restricted" — the right action is
*retirement*, not deletion: mark the version ineligible for new runs while
keeping its bytes, rows and provenance for audit and reproducibility of
past runs. Retirement:

- preserves reproducibility of runs that already used the version;
- is reversible by a new owner decision (deletion is not);
- satisfies "stop using it" without destroying evidence.

Retirement is **not implemented**. It needs its own design (a status field
or retirement record, run-eligibility enforcement, and dashboard surfacing)
and must not be improvised by deleting rows or by editing the catalog by
hand. Until retirement exists, the correct action for a suspect dataset is
to stop using it and record the decision — not to delete it.

### 5.5 Whole-store retirement

Retiring the entire backtesting store (e.g. the owner stops using
backtesting) is a whole-store decision: retain a final verified backup
bundle (A4) under the backup retention above, record the retirement, and
only then consider manual removal of the live catalog/artifacts under §7.
Whole-store retirement never happens as a side effect of uninstalling,
upgrading, or a failed operation.

## 6. Storage growth

### 6.1 Growth model

Total live storage is bounded per import/backup but unbounded over time:

```
live bytes ≈ catalog bytes + Σ distinct source artifacts (≤64 MiB each)
backup bytes ≈ Σ bundles (catalog snapshot ≤512 MiB + artifacts ≤2 GiB each)
```

Growth drivers: number of instruments, coverage years, dataset versions
(corrections create new versions; old versions are kept), and number of
backup bundles. There is no deduplication across backup bundles today —
each bundle copies every referenced artifact — so backup count is the
dominant growth driver, not dataset count.

### 6.2 Monitoring (proposed, not yet implemented)

Until monitoring exists, growth is assessed manually. The proposed
minimum, to be implemented as a read-only report (no deletion), is:

- `listDatasets()` counts + `checkIntegrity()` counts
  (`referencedArtifacts`, `verifiedArtifacts`, `orphanArtifacts`) — already
  available, no new code needed to read them.
- Per-bundle: `datasetVersions`, `artifacts`, `artifactBytes`,
  `catalogSha256` from the backup manifest — already available.
- A periodic (e.g. quarterly) owner review of: total catalog bytes,
  total artifact bytes, bundle count and bytes, largest artifacts, orphan
  count. The review is a *report*; it triggers a decision, never a deletion.

### 6.3 Thresholds that trigger review, not deletion

| Signal | Proposed review threshold | Action on crossing |
|---|---|---|
| Total artifact bytes | 10 GiB | Owner review: growth drivers, backup count, whether Option B/C in §5.1 should be adopted |
| Backup bundle count | 20 bundles | Owner review: are bundles still needed, is a final-bundle consolidation wanted |
| Single backup bundle | At/near the 2 GiB artifact ceiling | Fail-closed rejection already applies; review import sizes |
| Disk free space | Host-defined (e.g. <10% free) | Owner action: add storage or retire data under §7. The system must fail closed (reject new imports) rather than delete old data to make room |
| Orphan count | Any orphan older than 90 days | §5.3 review |

Thresholds are proposals (decision D5). No threshold may be wired to a
deletion. A disk-full condition must never be resolved by deleting the
oldest backup or dataset — that destroys the recovery path precisely when
it is most needed.

## 7. Manual deletion process (the only deletion process)

This section defines the process that *would* apply if the owner approves
deletion in principle (§5) and then approves a specific deletion. It does
not authorize any deletion by itself.

### 7.1 Preconditions — all must hold

1. The owner has approved this policy (or the relevant part of it) and
   the specific deletion in writing (recorded decision, §8).
2. The item is *eligible* under §5 (unreferenced shared artifacts are
   never deleted while referenced; the latest verified backup is never
   deleted; the active store/catalog is never deleted while active).
3. Its license permits deletion (or requires it — §4.2
   `reviewed-prohibited`), and attribution obligations for retained
   derived results have been checked.
4. No backtest run, report or retained result depends on it — or the
   dependent results are being retired in the same recorded decision.
5. A verified backup containing the item exists and has itself been
   verified (manifest + catalog + artifact digests), unless the item is an
   orphan/staging file with no catalog reference.
6. The store is closed / no import, backup, restore or activation is in
   flight; no dashboard process holds the catalog open for writing.
7. The exact item is identified by digest/id/version — never by pattern,
   glob, "oldest N", or date alone.

### 7.2 Procedure

1. **Identify.** Record dataset id/version and/or artifact digest(s),
   byte length, license category, and the reason for deletion.
2. **Verify.** Run `checkIntegrity()` and confirm the report is clean
   except for the item itself; re-verify the item is unreferenced (for A1)
   immediately before deletion.
3. **Back up.** Create and verify a backup bundle containing the item
   (unless §7.1(5) already holds for an orphan). Record the backup id.
4. **Confirm.** Owner confirms the exact identified item(s) — a second,
   explicit confirmation naming the digest(s)/id(s). A generic "clean up
   old data" confirmation is not sufficient.
5. **Delete.** Remove only the identified item(s), by hand or by a
   single-purpose command the owner runs deliberately. No bulk, scheduled
   or pattern-based deletion.
6. **Verify after.** Run `checkIntegrity()` again; confirm the item is
   gone, nothing else changed (referenced/verified counts reconcile), and
   the store still opens and loads its remaining datasets.
7. **Record.** Append a deletion record (§8). The record is kept even
   though the data is gone — it is the audit trail.

### 7.3 Forbidden

- Deleting by age, count, size, disk pressure, or "oldest first".
- Deleting the only copy of anything (live store with no verified backup).
- Deleting while the store is open, an operation is in flight, or an
  activation is pending.
- Deleting a shared A1 artifact while any version references it.
- Deleting license/attribution records while keeping the data or its
  derived results.
- Editing the catalog by hand (SQL `DELETE`, file removal) to simulate a
  deletion API — the triggers exist precisely to block this, and bypassing
  them destroys the append-only guarantee.
- Any script, cron job, startup hook or dashboard button that deletes
  without per-item owner confirmation.

## 8. Auditability

### 8.1 What exists today

- Per-version provenance in the catalog: instrument/exchange/interval,
  source name/license/attribution, `retrievedAt`, `licenseReviewedAt`,
  raw + normalized digests, byte length, `importedAt`, coverage and
  point-in-time status.
- Backup manifests: dataset versions, artifact digests/byte lengths,
  catalog SHA-256, creation time, format version.
- Integrity reports: referenced/verified/missing/corrupt counts,
  orphan and staging listings.
- Append-only triggers: the catalog itself is evidence that rows were
  never updated or deleted through the database.

### 8.2 Gaps this proposal does not close by itself

- There is **no deletion ledger**, because there is no deletion. If §7 is
  ever exercised, the ledger must exist first. Proposed record (to be
  created as a plain, append-only, owner-held file — format to be agreed
  at implementation time, not invented here):
  `deletedAt`, owner identifier, item identity (dataset id/version and/or
  digest), byte length, license category at deletion, reason, backup id
  holding a pre-deletion copy, pre- and post-deletion integrity summaries,
  and the recorded approval reference.
- There is no retention-policy version record. Once approved, the policy
  itself should be versioned (this document's status/date) and the
  approved version recorded in `.ai/` state, so a later change is a new
  decision, not a silent edit.
- There is no automated retention reporting (§6.2). Until it exists, the
  quarterly owner review is manual.

### 8.3 What "auditable" requires of any future implementation

- Every retention-relevant action (import, backup, restore, activation,
  retirement, deletion) leaves a record naming *what, when, by whom (owner
  confirmation reference), and under which policy version*.
- Records are append-only and human-readable; they are never stored only
  inside the artifact being deleted.
- `checkIntegrity()` remains the ground truth for "what exists now"; a
  deletion that the integrity report cannot reconcile is a failure, not a
  success.

## 9. No-automatic-deletion guarantee (code)

Workstream G adds a regression test that pins the current guarantee:

- `packages/backtesting/tests/no-automatic-deletion.test.ts`:
  - asserts neither `BacktestDatasetStore` nor `BacktestDatasetWorkspace`
    (instance or static surface) exposes any method matching
    delete/prune/expire/purge/destroy/remove-dataset/retire-dataset;
  - pins the complete prototype surface of both classes, so a future
    deletion method cannot be added without changing the test;
  - behaviourally proves `checkIntegrity()` reports an orphan artifact
    without deleting it (file still exists afterwards; referenced dataset
    still loads).
- The test deliberately does **not** assert that the source tree contains
  no `unlink`/`rm`: those calls exist for staging-file cleanup and restore
  rollback (removing a *staging* path that was never published, or rolling
  back a failed restore's unpublished staging directory). The inventory
  below distinguishes published-data deletion (forbidden, absent) from
  staging/rollback cleanup (present, narrow, non-destructive to published
  data). Any future reviewer should re-check this inventory rather than
  grepping for `unlink`.

**Destructive-operation inventory at `ac5f4cf5` (+ this workstream's
pure-validation helper, which performs no I/O):**

| Operation in `storage.ts` | Target | Destructive to published data? |
|---|---|---|
| `unlink(stagingPath)` after hard-link publication | Staging copy of an already-published artifact | No — the published artifact remains |
| `unlink(stagedCatalogPath)` / `rm(stagedArtifactDirectory)` in `restoreBackup` catch path | Staging files of a *failed* restore | No — the restore never published them; the active store is untouched |
| `rm(paths.artifactDirectory)` in `restoreBackup` catch path, only if `artifactsPublished && !catalogPublished` | The just-published artifact tree of a *failed* restore whose catalog was never published | No — it removes an unpublished generation, never the previously active store |
| SQLite `DELETE` triggers | `dataset_artifacts` / `dataset_versions` / `dataset_bars` | Blocked by design (triggers raise ABORT) |
| `generation-manifest.ts` (new) | None — pure validation, no I/O | No |

## 10. Legal / operational constraints

- **Not legal advice.** This is an operational proposal by an engineering
  workstream, not a legal determination. License interpretation, data
  protection, tax-record retention and any jurisdiction-specific obligation
  (the owner is India-based; market data is NSE) require owner/legal
  review. Do not treat the categories in §4 as legal conclusions.
- **Public repository.** No real market-data files, credentials, household
  data or license keys may be committed. Retention policy does not change
  that; a retained artifact lives outside the repository by design.
- **Local-only, unencrypted.** Catalogs, artifacts and backups are not
  encrypted by PFO OS. Retention therefore also means *custody*: whoever
  holds the device holds the data for the retention period. Off-device
  copies (including backups) need the owner's explicit handling decision.
- **No redistribution.** Retention is not a right to share. See §4.3(3).
- **Household data is separate.** Nothing here governs household workspace
  retention; do not apply backtesting retention periods to household
  records or vice versa.
- **Single-user assumption.** The process in §7 assumes one owner
  confirming their own data. Multi-user, shared-device or delegated
  deletion needs a separate authorization design.
- **Regulatory records.** If any backtesting record is ever needed as
  evidence for a tax, audit or dispute purpose, its retention is governed
  by that purpose, not by this policy; flag it and keep it.

## 11. Open decisions — owner approval needed

| # | Decision | Options | Recommendation | Blocks |
|---|---|---|---|---|
| D1 | Approve this policy in principle (retain-everything default; no automatic deletion ever) | Approve / amend / reject | **Approve** — it only codifies the current safe behaviour | Any deletion, any retention automation |
| D2 | Backup retention: keep-all vs count/time limits (§5.1, A4) | A keep-all (recommended) / B latest 5 verified + run-referenced / C 12-month minimum, never latest | **A** until measured growth (§6) justifies revisiting | Backup rotation of any kind |
| D3 | Review thresholds (§6.3) and review cadence | Quarterly manual review (recommended) / other cadence / none | **Quarterly**, thresholds as proposed | Retention reporting implementation |
| D4 | License categories (§4.2) and the `reviewed-prohibited` handling | As proposed / amend | **As proposed**; legal review of category wording | Provider onboarding |
| D5 | Orphan/staging review process (§5.3) | Quarterly owner review (recommended) / on-demand only | **Quarterly**, eligibility test as proposed | Any orphan/staging cleanup |
| D6 | Deletion ledger format & location (§8.2) | Agree at implementation time; no deletion before it exists | **No deletion before the ledger exists** | Any §7 deletion |
| D7 | Retirement (non-deleting) as the preferred alternative (§5.4) | Design retirement separately (recommended) / defer indefinitely | **Design separately**; do not improvise | Retirement implementation |
| D8 | Whole-store retirement (§5.5) | As proposed | **As proposed** | Whole-store removal |

**What owner approval is needed before any implementation:** D1 at minimum.
D2–D8 may be decided together with D1 or deferred, but no deletion code,
no retention timer, no backup rotation and no retirement implementation may
start until D1 is approved and the specific decision it depends on is
recorded. Implementation of any approved part is a separate, reviewed
change; this proposal is documents-first by design.

## 12. Non-goals

- No executable deletion, pruning, expiry or rotation logic is introduced
  by this proposal or by Workstream G. The only code added is the
  no-automatic-deletion test (§9) and the pure generation-manifest
  validator for the companion restore design.
- No license terms for any specific provider, exchange or vendor are
  asserted or approved.
- No retention periods for household workspace data.
- No encryption, cloud backup, sync, or off-device retention design.
- No change to the append-only triggers, resource ceilings, or the
  backup/restore verification contracts.
