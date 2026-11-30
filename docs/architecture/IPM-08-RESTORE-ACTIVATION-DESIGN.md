# Design — Crash-safe restore activation for historical backtesting datasets

- **Status:** Proposed design — **NOT approved, NOT implemented** (except the
  fail-safe validation helper in §12). Activation must not be built until
  this design is approved and the owner confirms the activation model.
- **Date:** 2026-11-29
- **Workstream:** G (Workstream G, parallel workstreams on PR #458)
- **Branch / PR:** `feature/ipm-08-backtesting-contracts`, PR #458
  (open, ready for review, do NOT merge). Base head `ac5f4cf5`.
- **Related:** `docs/architecture/IPM-08-HISTORICAL-DATASET-STORAGE.md`
  (§2.5 backup/restore), `docs/architecture/IPM-08-RETENTION-LICENSING-POLICY.md`
  (companion proposal — generation/backup retention),
  `packages/backtesting/src/storage.ts` (`BacktestDatasetStore.restoreBackup`),
  `packages/backtesting/src/dataset-workspace.ts`,
  `scripts/dashboard/serve.mjs` (managed backup/restore endpoints),
  `packages/backtesting/src/generation-manifest.ts` (validation helper, §12).
- **Scope:** how a verified restore *candidate* becomes the *active*
  backtesting store, safely, after a crash at any point. The household
  workspace database, its backup/restore, and any live-trading or broker
  behaviour are out of scope.

## 1. Current state (verified, 2026-11-29)

1. **Restore produces an isolated candidate and stops.**
   `BacktestDatasetStore.restoreBackup()` verifies the bundle (manifest,
   catalog SHA-256, SQLite integrity + foreign keys, manifest/catalog
   agreement, every artifact's digest/byte length, staged-catalog integrity,
   final integrity check) and publishes into *previously unused* paths. It
   never overwrites an existing catalog or artifact directory, and it never
   touches the active store.
2. **The dashboard restore path is candidate-only.** `serve.mjs`
   (`restoreBacktestBackup`) restores into
   `backtesting-catalog-restores/<generationId>/catalog.sqlite` and
   `backtesting-artifact-restores/<generationId>/`, where `generationId`
   is a fresh `randomUUID()` per restore. On success it returns the
   candidate paths plus exact PowerShell/Bash commands to restart the
   dashboard with `PFO_BACKTEST_CATALOG_PATH` /
   `PFO_BACKTEST_ARTIFACT_DIRECTORY` pointed at the candidate.
   Activation today is therefore *manual restart with new environment
   variables*, performed by the owner, with the old active store left
   intact on disk.
3. **No activation concept exists in code.** There is no "active
   generation" record, no pointer, no generation manifest, no activation
   API, no lock, and no startup recovery for a half-activated store. The
   word "generation" in the codebase today means only the UUID directory
   name chosen by `serve.mjs`.
4. **Restore itself is already crash-aware at its own boundaries.**
   Fault points `restore-artifacts-published` and
   `before-restore-catalog-publish` are exercised by tests: if the catalog
   is never published, the just-published artifact tree is removed in the
   catch path and the error propagates; staging files are always cleaned
   up. What is *not* covered is anything after the candidate exists: the
   candidate is inert until a human restarts the process, so a crash
   "during activation" cannot currently happen — there is no activation
   to crash during. This design exists to keep that property while
   removing the manual-restart step.
5. **The active store is whatever the process opened at startup.**
   `BacktestDatasetWorkspace.open()` resolves paths (defaults or the
   `PFO_BACKTEST_*` overrides) and opens that catalog. Two processes
   opening the same catalog, or a process opening a catalog while another
   writes it, is not coordinated today — the single-user loopback
   dashboard is assumed to be the only writer.

**Design goal:** make activation as safe as restore already is — the
active store must always be exactly one verified generation, a crash at
any step must leave a recoverable state, and the previous generation must
remain available for rollback until the owner says otherwise.

## 2. Goals and non-goals

### 2.1 Goals

- G1. Activation is an explicit, owner-confirmed, single act — never
  automatic on restore, on startup, on a timer, or on detecting a newer
  candidate.
- G2. At every instant, the active store is one complete, verified
  generation — never a mixture of two generations, never a partially
  published catalog, never a catalog whose artifacts belong to another
  generation.
- G3. A crash (process kill, power loss, exception) at any step of
  activation leaves a state from which startup can deterministically
  recover: either the old generation is still active, or the new one is
  fully active — never an in-between state presented as active.
- G4. Rollback is activation of the previous generation through the same
  verified path, not an "undo" that bypasses verification.
- G5. Concurrent activation is impossible: at most one activation runs,
  and a second attempt fails explicitly (409-style) rather than queuing
  silently behind the first.
- G6. Candidates, the active generation and superseded generations are
  always distinguishable by an operator inspecting the disk (manifest +
  pointer), without needing to remember what the dashboard last did.

### 2.2 Non-goals

- No automatic activation, no "activate latest on startup", no activation
  on restore success.
- No in-place mutation of the active catalog (no copying a restored
  catalog *over* the active one, no merging of generations).
- No multi-process / multi-host coordination, no distributed lock, no
  cloud sync. Single local device, single dashboard process.
- No change to backup creation, bundle format (`PFO-BACKTEST-BACKUP` v1),
  catalog schema (v1), or the restore verification steps themselves.
- No deletion of the superseded generation as part of activation (retention
  governs that separately — see the companion policy, §5.1 A5).
- No change to the household workspace activation/restore behaviour.

## 3. Concepts and vocabulary

| Term | Definition |
|---|---|
| **Generation** | One isolated, immutable pair: one catalog file + one artifact directory, produced by one restore (or, in future, by one import session opened at a fresh path). Identified by a UUID (§4). |
| **Candidate generation** | A generation that has passed full restore verification but has never been active. |
| **Active generation** | The generation the running process opened, named by the active pointer (§6). Exactly one at a time. |
| **Superseded generation** | A generation that was active and was replaced by a later activation. Retained for rollback until the retention policy allows its removal. |
| **Retired generation** | A superseded/candidate generation the owner has decided will never be activated again. Retained on disk until a §7 manual deletion (retention policy) removes it. Retirement ≠ deletion. |
| **Generation manifest** | A small JSON file inside/beside a generation describing it (format `PFO-BACKTEST-GENERATION`, v1 — §5). The manifest is the generation's identity card; it is written once, at restore time, and never modified afterwards except for its `status` transitions, which are themselves recorded as new manifest versions or a separate status record (decision D3). |
| **Active pointer** | The single small file whose contents name the active generation (§6). Switching the active store means atomically replacing this file — nothing else. |
| **Activation record** | An append-only record of one activation: candidate id, previous active id, owner-confirmation reference, timestamps, pre/post integrity summaries. Written *before* the pointer swap (as intent) and completed after it. |
| **Activation** | The owner-confirmed procedure in §7 that moves the pointer from the old active generation to a verified candidate. |

Status machine (the only allowed transitions):

```
candidate --(activation)--> active --(later activation)--> superseded --(owner decision)--> retired
candidate --(owner decision)--> retired        (never activated)
active    --(rollback = activation of the superseded generation)--> superseded (the other way round)
```

Forbidden transitions: `active → candidate`, `superseded → candidate`,
`retired → active` (a retired generation must be un-retired by an explicit
owner decision and re-verified before it can be a candidate again),
any transition that skips verification.

## 4. Generation identifiers

### 4.1 Format

- A generation id is a **UUID** (RFC 4122), generated with
  `crypto.randomUUID()` (v4) at restore time. The dashboard already does
  this for restore directory names (`serve.mjs`); this design formalises
  that UUID as *the* generation id rather than an incidental directory name.
- Ids are **never reused**, never derived from a timestamp, backup id or
  dataset id, and never equal to the active generation's id. Two restores
  of the same backup produce two generations with different ids.
- The id is validated by `isGenerationId()` / `parseGenerationManifest()`
  (strict UUID pattern, case-insensitive). Anything else is rejected.

### 4.2 Where the id lives

- Directory names: `backtesting-catalog-restores/<generationId>/` and
  `backtesting-artifact-restores/<generationId>/` (current layout, kept).
- The generation manifest (§5): `generationId` field, plus
  `parentGenerationId` (the generation active when this candidate was
  created, or `null` for the first generation) so the lineage is visible
  without external records.
- The active pointer (§6): the active generation's id.
- The activation record: both the new and the previous generation ids.
- Logs/UI: always show the full UUID (truncation hides collisions and
  makes operator mistakes likely); a short display form, if ever added,
  must be in addition to, never instead of, the full id.

### 4.3 Why a UUID and not a sequence number

Sequence numbers need a single writer and a durable counter — both are
new failure modes. A random UUID needs neither, survives crashes, and
makes "two generations with the same id" a non-event rather than a
corruption case. Ordering between generations is by `createdAt` and by
the `parentGenerationId` chain, not by the id itself.

## 5. Generation manifest

Each generation carries a manifest (new file, format
`PFO-BACKTEST-GENERATION`, version 1). The implemented validator
(`packages/backtesting/src/generation-manifest.ts`,
`parseGenerationManifest`) defines the exact accepted shape; the design
here is the rationale for each field.

| Field | Type | Purpose |
|---|---|---|
| `format` | `"PFO-BACKTEST-GENERATION"` | Format tag; anything else is rejected |
| `formatVersion` | `1` | Version gate; a future v2 needs its own validator |
| `generationId` | UUID | §4 |
| `createdAt` | ISO timestamp | When the generation was restored; ordering + audit |
| `sourceBackupId` | `backup-<epoch-ms>-<uuid>` | Which managed backup this came from; ties the generation to a verifiable bundle |
| `catalogSha256` | SHA-256 hex | Expected digest of the generation's catalog file; re-verified before activation and on startup |
| `catalogPath` | absolute path | Where the catalog lives |
| `artifactDirectory` | absolute path | Where the artifacts live |
| `datasetVersions` / `artifacts` / `artifactBytes` | non-negative integers | Expected contents; cross-checked against the backup manifest and the integrity report |
| `parentGenerationId` | UUID or `null` | Lineage / rollback target |
| `status` | `candidate` \| `active` \| `superseded` \| `retired` | §3 state machine |
| `integrity` | `{ ok, referencedArtifacts, verifiedArtifacts }` | Result of the last full integrity check; activation requires `ok: true` and `verified == referenced` |

Validation rules (implemented, fail-closed):

- Unknown fields are rejected, not ignored — a manifest with extra fields
  is untrusted, not "newer".
- Relative paths, malformed digests/ids/timestamps, negative or
  non-integer counts, `verifiedArtifacts > referencedArtifacts`, and
  `parentGenerationId == generationId` are all rejected.
- The manifest is **not** the integrity check itself: it *records* the
  last check. Activation re-verifies the catalog and artifacts live
  (§7) and refuses to proceed if live verification disagrees with the
  manifest.
- The manifest must be written (flushed to disk) *before* the generation
  is presented as a candidate, and its `catalogSha256` must match the
  catalog file as published. A candidate without a valid manifest is not
  a candidate — it is an incomplete restore and must not be offered for
  activation.

Open point (decision D3): whether `status` transitions rewrite the
manifest in place (with an fsync + atomic rename) or append a separate
status record. In-place rewrite risks a torn manifest on crash; a
separate append-only status log avoids rewriting identity data. The
recommendation is a separate status record, with the manifest itself
immutable after creation — but that is a decision for the implementation
review, and the validator already accepts all four statuses so either
choice parses.

## 6. Atomic switching — the active pointer

### 6.1 Recommended design (Option A — pointer file; recommended)

The active store is named by one small file, the **active pointer**,
kept beside the generation roots (exact path is decision D2; the natural
place is the parent of `backtesting-catalog-restores/` and
`backtesting-artifact-restores/`, i.e. the directory that already holds
the active catalog/artifact roots — never inside the repository, never
inside a generation directory, never inside the active catalog directory
itself).

Pointer contents (JSON, single object):

```json
{
  "format": "PFO-BACKTEST-ACTIVE-POINTER",
  "formatVersion": 1,
  "generationId": "<uuid>",
  "catalogPath": "<absolute path>",
  "artifactDirectory": "<absolute path>",
  "catalogSha256": "<sha-256 hex>",
  "activatedAt": "<ISO timestamp>",
  "activationId": "<uuid>"
}
```

Switching is a **rename**:

1. Write the new pointer to a temp file in the *same directory* as the
   pointer (same filesystem — a cross-filesystem rename is not atomic).
2. `fsync` the temp file.
3. Atomically `rename` the temp file over the pointer (POSIX rename is
   atomic: readers see the old pointer or the new pointer, never a
   mixture).
4. `fsync` the containing directory (so the rename itself survives a
   power loss).
5. Only then consider the switch durable.

Startup reads the pointer, then validates before opening:

1. Pointer parses, format/version match, all paths absolute and outside
   the repository, generation id is a UUID.
2. The named generation's manifest exists, parses, and its
   `generationId` / `catalogPath` / `artifactDirectory` /
   `catalogSha256` agree with the pointer.
3. The catalog file's live SHA-256 matches `catalogSha256`, and the
   generation passes a full integrity check (`checkIntegrity()` ok,
   every referenced artifact verified).
4. Only then open the store.

If any step fails, startup **fails closed**: the backtesting store does
not open, the dashboard reports backtesting unavailable with the specific
reason, and it does *not* silently fall back to another generation.
Silent fallback would hide the fact that the recorded active generation
is damaged, and could present stale data as current. (Whether a
*manual, owner-confirmed* fallback to the previous generation should be
offered as an explicit recovery action is decision D5 — it is a
rollback, §8, not a fallback.)

### 6.2 Alternatives considered

| Option | Assessment |
|---|---|
| **A. Pointer file + atomic rename (recommended)** | Single atomic step; crash leaves old or new pointer; portable (no symlinks); fsync discipline is well understood; startup validation is straightforward. |
| B. Symlink to the active generation directory | Atomic on POSIX, but symlink creation/replacement needs privileges on Windows, is fragile across the repo's Windows/macOS/Linux hosts, and a dangling symlink is a confusing failure mode. Rejected. |
| C. Environment variables at restart (current behaviour) | Works today and is crash-safe precisely because there is no switch to crash during — but it is manual, error-prone (a typo points at the wrong generation), and leaves no durable record of which generation is active. Kept as the *manual fallback* if the pointer is ever lost, not as the activation mechanism. |
| D. Copy the restored catalog over the active catalog in place | Rejected outright: not atomic, destroys the previous active generation, and a crash mid-copy leaves a corrupt active store with no rollback. Never do this. |
| E. A "current generation" row inside the active catalog | Circular: the catalog being switched is the record of the switch. A crash leaves the question "which catalog is current?" unanswerable from inside either catalog. Rejected. |

### 6.3 What the pointer is not

- The pointer does not contain data, credentials, or dataset contents —
  only identities and a digest.
- The pointer is not a backup: losing it does not lose data (every
  generation is self-describing via its manifest), but losing it does
  mean "no generation is known-active", which is a fail-closed startup
  state, not an invitation to guess.
- The pointer must have the same permission discipline as the catalog
  (`0600` on non-Windows, owner-only directory `0700`).

## 7. Activation sequence

Preconditions — all checked by the pure helper
`validateActivationPreconditions()` (§12) plus live verification; any
failure aborts before anything is written:

- P1. Candidate manifest parses (`parseGenerationManifest`).
- P2. Candidate `status` is `candidate` (never re-activate an
  active/superseded/retired generation).
- P3. Candidate integrity: `ok: true`, `verified == referenced`
  (live re-check, not just the manifest's recorded result).
- P4. Candidate catalog digest matches its manifest and its source
  backup manifest.
- P5. Active generation is known (pointer exists and validates) and is
  different from the candidate — there must be a rollback target.
- P6. Owner confirmation is recorded (an explicit confirmation naming
  the candidate generation id and the backup it came from — not a generic
  "restore" click).
- P7. The active store is closed: no process holds the catalog open for
  writing (the dashboard process performing activation closes its store
  first, or activation runs in a process that never opened it).
- P8. No other activation is in progress (single-writer lock held, §10).

Steps (in order; each step's crash behaviour is in §8):

1. **Acquire the activation lock** (§10). Fail explicitly if held.
2. **Re-verify the candidate live**: open the candidate read-only (or
   via a fresh `BacktestDatasetStore` on its paths), run
   `checkIntegrity()`, verify catalog digest and artifact digests.
   Any failure → abort, lock released, candidate stays `candidate`,
   active untouched.
3. **Write the activation record (intent)**: append a record naming the
   candidate, the current active generation, the owner-confirmation
   reference and the time. This record is what lets a later recovery
   distinguish "activation was intended but never completed" from "no
   activation was attempted".
4. **Close the active store** (if not already closed in P7) and confirm
   it is closed; flush/ checkpoint its WAL if applicable.
5. **Write the new pointer** to a temp file, fsync, atomic rename over
   the pointer, fsync the directory (§6.1). *This is the commit point.*
   Before it, the old generation is active; after it, the new one is.
6. **Reopen the new active store from the pointer** and run a full
   integrity check; confirm the generation id, dataset list and digests
   match the manifest. Any failure here is a post-commit failure — see
   §8, "crash after the pointer swap".
7. **Mark the old generation `superseded`** and the new one `active`
   (status-record mechanism per D3). This is bookkeeping, not the switch:
   if it fails or is interrupted, the pointer is still authoritative and
   recovery (§8) completes the bookkeeping.
8. **Release the lock** and report success with the new active
   generation id, the previous generation id (rollback target), and the
   activation record id.

The dashboard must present, before confirmation: candidate generation
id, source backup id, dataset versions/artifacts/bytes, integrity
summary, current active generation id, and the rollback consequence
("the current active generation will be superseded, not deleted").

## 8. Recovery after interruption

Crash table — the state on next startup, and what startup does.
"Pointer" means the durable pointer file after directory fsync.

| Crash point | Durable state | Recovery |
|---|---|---|
| During restore (before candidate exists) | No candidate, no pointer change | Existing restore rollback (storage.ts catch path); candidate never offered. Active untouched. |
| After candidate verified, before activation starts | Candidate on disk, pointer unchanged | Nothing to recover. Candidate is listed as a candidate; active untouched. |
| During steps 1–4 (lock, re-verify, intent record, close active) | Pointer unchanged; intent record may exist | Startup sees pointer → old generation active. The intent record is evidence of an *aborted* activation; it is left in the log, not resumed. Lock is stale → see §10 (owner intervention, never auto-break). |
| During step 5, before rename | Pointer unchanged (temp file may exist) | Old generation active. Temp pointer file is ignored (or removed by a startup sweep that only removes *temp pointer files*, never generations). |
| During step 5, rename done but directory not fsynced | Pointer is old or new, depending on what survived the power loss — **but the rename itself is atomic**, so the file is always whole | Startup reads whichever pointer survived and validates it fully (§6.1). If it is the new pointer, recovery continues as "crash after the pointer swap" below; if old, as "before rename". Either way the store opened is a complete verified generation. This is the key property of the design: there is no torn-pointer state. |
| After pointer swap, before/during step 6 (reopen + verify) | Pointer names the new generation | Startup reads the new pointer, validates and opens it. If validation fails, startup fails closed and reports the new generation as damaged — it does **not** silently revert the pointer. Reverting is a rollback (see Rollback below), an owner-confirmed act, because silently reverting would hide the damage and could loop. |
| After step 6, before/during step 7 (status bookkeeping) | Pointer names the new generation; status records may disagree with the pointer | Pointer wins. Startup opens the new generation and completes the bookkeeping (mark new `active`, old `superseded`) idempotently. Status records are derived/bookkeeping state, never authoritative over the pointer. |
| After step 7, before lock release | Pointer + statuses consistent; lock may be stale | Startup opens the new generation normally. Stale lock handled per §10. |

Principles behind the table:

- **One commit point, and it is atomic.** Everything before the rename
  is abortable with no effect; everything after it is recovery, not
  rollback-by-default.
- **The pointer is authoritative; status records are bookkeeping.** Any
  disagreement is resolved in favour of the pointer after full
  validation, and the disagreement itself is logged.
- **Validation on every startup, not just after activation.** A generation
  that was valid yesterday may be corrupt today (disk error, operator
  mistake). Startup validation (§6.1) is the last line of defence and
  must not be skipped for speed.
- **No auto-rollback.** If the new active generation fails validation,
  the system stops and tells the owner; it does not guess that the old
  generation is fine (it may share the same disk fault). Rollback is an
  explicit, owner-confirmed activation of the superseded generation (Rollback below).
- **Incomplete restores are never candidates.** A generation without a
  valid manifest, or whose live verification fails, is not listed as a
  candidate and cannot be activated — the same rule `serve.mjs` already
  applies to backup bundles (incomplete manifests are not offered).

### Rollback

Rollback = activation of the superseded generation, through the same
§7 sequence and preconditions, with the roles reversed. Requirements:

- The superseded generation must still exist on disk and pass live
  verification (retention policy §5.1 A5 guarantees a minimum retention
  window; activation must check, not assume).
- Rollback needs its own owner confirmation and its own activation
  record; it is not an "undo" button that bypasses confirmation.
- After rollback, the previously-active generation becomes superseded
  (it is not deleted, and could in principle be activated again — each
  activation is a fresh verified act).
- There is no limit on the number of rollbacks, but each one is recorded;
  repeated rollback is a signal to investigate, not a routine operation.

## 9. Concurrent access

- **Single-writer lock.** Activation takes an exclusive lock before any
  verification or writing. Recommended mechanism: an `activation.lock`
  file created with exclusive create (`O_EXCL`) in the pointer directory,
  containing the holder's process id, start time and activation id.
  The lock file is removed on completion (success or abort).
- **A second activation attempt fails explicitly** (the API returns a
  conflict, e.g. HTTP 409, naming the lock holder) — it does not queue,
  wait indefinitely, or proceed. Queuing would let an owner confirm an
  activation whose candidate is stale by the time it runs.
- **Stale locks are never broken automatically.** A lock left by a crashed
  process looks identical to a lock held by a live process that is slow.
  Breaking it automatically risks two activations running at once — the
  exact failure this section exists to prevent. A stale lock is cleared
  only by explicit owner action (delete the lock file after confirming no
  activation process is running), and the clearance is logged.
- **Dashboard/process model.** The dashboard is a single local process;
  activation is a local-only operation on the loopback server, subject to
  the same local-origin checks as the existing backtesting endpoints.
  There is no remote activation API, and activation must never be
  exposed beyond loopback without a separately reviewed security design.
- **Readers during activation.** The active store is closed during
  activation (P7); read operations (list/integrity) during the window
  must fail explicitly ("activation in progress") rather than read a
  half-switched store. Backtest runs must not start during activation,
  and a run in progress blocks activation (P7 covers this: the store
  cannot be closed while a run holds it).
- **Two dashboard processes.** Starting a second dashboard process
  against the same storage paths is already unsafe today (two SQLite
  writers). Activation does not fix that; the lock is for activations,
  not a general multi-process guard. That remains a host/startup concern.

## 10. Backup visibility

- **Managed backup list** (`GET /api/v1/backtesting/backups`): unchanged
  — only complete, verified bundles (`PFO-BACKTEST-BACKUP` v1, manifest
  parses, size limits respected) are listed. Incomplete/malformed bundles
  are not offered as restore candidates (current `serve.mjs` behaviour).
  This design adds no new backup visibility and changes no listing rule.
- **Generation list (proposed, not implemented):** a future read-only
  listing of generations, each with generation id, status, source backup
  id, `createdAt`, dataset versions/artifacts/bytes, integrity summary,
  and whether it is the active generation. A candidate must be visually
  distinct from the active generation — never presented as if it were
  already live. The list is read-only; it must not offer a one-click
  "activate" without the §7 confirmation flow.
- **Active generation visibility:** the dashboard should always show
  which generation is active (id, source backup, activated time) wherever
  it shows datasets — so an operator can tell at a glance whether they
  are looking at the generation they think they are.
- **Backup ↔ generation linkage:** every generation records its
  `sourceBackupId`; the backup list should be able to show which
  generations (if any) were restored from a given backup. A backup whose
  generations are all retired is still retained under the retention
  policy — generation retirement does not retire the backup.

## 11. Failure recovery (summary of failure modes)

| Failure | Detection | Response |
|---|---|---|
| Candidate fails live verification | Step 2 integrity/digest check | Abort; candidate stays `candidate`; active untouched; error names the failing check |
| Active store cannot be closed | P7 / step 4 | Abort; no pointer change; operator investigates the holder |
| Disk full during pointer write | Write/fsync error | Abort; temp pointer removed; old pointer intact; active untouched |
| Pointer corrupt / unreadable at startup | Startup validation (§6.1) | Fail closed: backtesting unavailable; manual recovery via an explicit, owner-confirmed pointer repair (re-creating the pointer from a generation manifest + verification) — never auto-guess |
| Generation manifest missing/invalid | Startup validation / activation step 2 | Generation is not a candidate and cannot be activated; active untouched |
| Catalog digest mismatch at startup | Startup validation | Fail closed; do not open; do not silently revert |
| Lock held / stale lock | Step 1 | Explicit conflict; stale lock cleared only by owner action (§9) |
| Crash at any step | §8 table | Deterministic startup recovery; pointer authoritative |
| Operator activates the wrong candidate | Pre-confirmation display (§7) + activation record | Rollback (§8) through the same verified path; the wrong generation is superseded, not deleted, so recovery is possible |

## 12. Implemented fail-safe pieces (this workstream)

Design only, except for the smallest fail-safe pieces that are clearly
safe without full design approval:

- **`packages/backtesting/src/generation-manifest.ts`** (new, pure,
  no I/O, no switching):
  - `parseGenerationManifest(value)` — strict validation of a
    `PFO-BACKTEST-GENERATION` v1 manifest (§5); rejects unknown fields,
    wrong format/version, malformed UUIDs/digests/paths/timestamps,
    negative counts, inconsistent integrity records, and a parent id
    equal to the generation id. Throws; never repairs or defaults.
  - `validateActivationPreconditions(input)` — checks every §7
    precondition (candidate status, integrity ok with all artifacts
    verified, known and different active generation, owner confirmation,
    active store closed, no concurrent activation) and fails closed,
    returning all failure reasons. It only answers "may this candidate
    be activated?"; it performs no activation.
  - `isGenerationId(value)` — UUID predicate.
  - Exported from `@pfo/backtesting` (`src/index.ts`).
- **`packages/backtesting/tests/generation-manifest.test.ts`** (new):
  valid-manifest acceptance, rejection of each malformed field class,
  the full fail-closed precondition matrix (each missing precondition
  fails with a named reason; multiple failures accumulate), and an
  assertion that the module exposes **no** activation/switching
  function (`activateGeneration`, `switchActiveStore`, `activate`,
  `switchStore` are all absent — the export list is pinned to the three
  validation functions).
- **`packages/backtesting/tests/no-automatic-deletion.test.ts`** (new):
  pins the no-delete API surface and proves `checkIntegrity()` reports
  orphans without deleting them (see the retention policy §9).

**Explicitly not implemented:** no pointer file, no pointer read/write,
no lock file, no activation endpoint, no status transitions, no
generation listing, no automatic switching of any kind. The validator
can be used by a future implementation, but it does not enable one by
itself — a future implementer still needs the design approved, the
pointer/lock/startup work built, and the crash-injection tests in §13.

## 13. Open decisions — owner approval needed

| # | Decision | Options | Recommendation | Blocks |
|---|---|---|---|---|
| D1 | Approve this design in principle (pointer-file activation, §6.1) | Approve / amend / choose another switching mechanism (§6.2) | **Approve Option A** (pointer file + atomic rename) | Any activation implementation |
| D2 | Pointer location and filename | Beside the generation roots (recommended) / inside the catalog parent / elsewhere | **Beside the generation roots**, outside the repo, `0600` | Pointer implementation |
| D3 | Status transitions: rewrite manifest vs separate status record | Separate append-only status record (recommended) / in-place manifest rewrite with atomic rename | **Separate status record**; manifest immutable after creation | Status bookkeeping |
| D4 | Startup behaviour when the active generation fails validation | Fail closed, no silent fallback (recommended) / offer manual rollback only | **Fail closed**; rollback is an explicit owner act | Startup recovery implementation |
| D5 | Manual pointer repair procedure (pointer lost/corrupt) | Owner-confirmed repair from manifest + verification (recommended) / restore-from-backup only | **Repair from manifest + verification**, logged | Recovery tooling |
| D6 | Activation confirmation UX: what the owner confirms, and how the confirmation is recorded | Confirmation naming candidate + source backup + rollback target (recommended) | **As in §7**; record reference stored in the activation record | Dashboard activation UI |
| D7 | Generation listing (read-only) and active-generation display (§10) | Implement with activation / defer until after activation lands | **With activation** — operators need to see what is active | Dashboard work |
| D8 | Retention of superseded generations (minimum window before §7 removal is even eligible) | ≥30 days after supersession (per retention policy A5) / longer | **≥30 days**; longer if disk allows | Superseded-generation cleanup |

**What owner approval is needed before any implementation:** D1 at
minimum, plus D2–D4 for the core switching/startup work. D5–D8 may be
decided with D1 or deferred, but no pointer, lock, endpoint or status
code may be written until D1 is approved. Any implementation is a
separate, reviewed change with the test plan below; this document is
design-first by design.

## 14. Test plan for the future implementation (not yet built)

When (and only when) D1 is approved, the implementation must be covered
by, at minimum:

1. Manifest validation: the existing `generation-manifest.test.ts` (kept).
2. Pointer write/read round-trip, including atomic-rename semantics:
   a reader never observes a partial pointer.
3. Crash injection at every §7 step and every §8 row (reuse the
   `faultInjector` pattern from `storage.ts`): after each injected
   interruption, startup recovery yields exactly one verified active
   generation (old or new), never a mixture.
4. Rollback: activate A→B→A, verifying each step and that both
   generations remain intact and verifiable throughout.
5. Concurrency: a second activation while one holds the lock fails
   explicitly; a stale lock is not auto-broken.
6. Startup validation: corrupt pointer, missing manifest, digest
   mismatch, and integrity failure each fail closed with a specific
   error and no store opened.
7. Generation listing: candidates are never presented as active.
8. No regression: existing storage/backup/restore tests, the
   no-automatic-deletion test, and the dashboard restore browser smoke
   (candidate-only behaviour) still pass; the browser smoke must be
   extended to cover the activation confirmation flow before activation
   ships.

These are injected software fault simulations, not physical power-loss
certification — the same caveat as the existing storage fault tests.
