# Local Backup and Recovery Guide

This guide applies to the local-first PFO OS dashboard and the schema-v16 SQLite workspace. It documents the current manual backup/recovery workflow; it is not an automated backup or retention service.

## Understand the copies

- **Browser workspace:** The dashboard's private workspace in browser-local storage. It is the immediate working copy and remains available when SQLite autosave is delayed or fails, but it is tied to that browser profile and device.
- **SQLite workspace:** The local dashboard server's last committed complete schema-v16 snapshot. It contains 33 required collections plus optional collections (import sessions, reconciliation runs, account connections, account sync history, dashboard import history) when present. The 33 required collections are: financial records, goals, cash-flow entries, budgets, historical snapshots, investment accounts, investment instruments, investment transactions, investment valuations, investment cash accounts, investment cash movements, investment cash transfers, investment cash statements, investment allocation policy versions, investment concentration policy versions, weighted investment exposure classifications, user-defined investment exposure policy versions, investment drawdown snapshots, investment drawdown calendars, investment statement evidence, family members, family institutions, family accounts, family manual holdings, family liabilities, ledger import templates, ledger pending-review queue entries, and reconciliation history entries, investment corporate actions, account links, ledger correction proposals, reconciliation findings, and investment ledger import outcomes.
- **Portable JSON export:** A validated, versioned full-workspace snapshot downloaded from the dashboard's SQLite backup/export action. It represents the last committed SQLite snapshot, not browser edits that have not yet reached SQLite. It is the portable recovery format; CSV interchange is not a replacement.

SQLite saves are opt-in and debounced when automatic mode is enabled. Transient save failures receive bounded retries, but retries can be exhausted. A successful SQLite integrity check does not prove that a backup can be restored or that financial values are correct.

## Recommended backup cadence

For a workspace that changes regularly:

1. Export a portable JSON backup at least weekly.
2. Export another backup immediately after a material change, such as a major import, correction, new historical snapshot, or large batch of edits.
3. Before a device migration, OS reinstall, browser-profile reset, or database-path change, export and verify a fresh backup.
4. Keep at least two independent copies: one on the primary device and one on separate, access-controlled storage.

These are manual recommendations, not enforced application settings. Increase frequency if data changes more often or the cost of re-entry is high.

## Retention and security

A practical manual starting policy is:

- Keep the latest four weekly exports.
- Keep one month-end export for each of the last twelve months.
- Keep milestone exports before migrations or major corrections until the change is verified.
- Periodically test an older retained export before deleting it.

Do not store real exports in this public Git repository, issue trackers, chat transcripts, or unencrypted shared folders. PFO OS JSON exports and the SQLite database are not encrypted by default. Protect them with device/full-disk encryption and appropriate account access controls, or encrypt a portable export with the encrypted-export option below before copying it to independent storage. PFO OS does not upload, rotate, or delete backups for you.

The SQLite database uses WAL journaling. Do not copy only the live `.sqlite` file while the server is running. Use **Create verified SQLite file backup** to create an online snapshot through Node's SQLite backup API. The server writes a unique file under `<database path>.backups`, verifies SQLite integrity and the complete schema-v16 payload (all 33 collections), flushes the file, and only then publishes it. Existing backup files are never overwritten. Creating a backup is a manual action; verification of existing backups can be scheduled non-destructively (below), but rotation, retention enforcement and remote copy are not provided. Continue to create portable JSON exports as an independent backup format.

## Encrypted export option (ruling 9A)

A portable JSON export can be encrypted locally before it leaves the
device. Nothing is uploaded; the encrypted file is yours to copy to
independent storage.

```sh
# Encrypt (interactive no-echo passphrase prompt, asked twice)
node scripts/ops/encrypted-export.mjs encrypt \
  --in ~/pfo-backups/pfo-export-2026-12-19.json \
  --out ~/pfo-backups/pfo-export-2026-12-19.json.pfoenc

# Restore drill: decrypt in memory and run the restore validator.
# Writes nothing.
node scripts/ops/encrypted-export.mjs verify \
  --in ~/pfo-backups/pfo-export-2026-12-19.json.pfoenc

# Decrypt when actually restoring, then import the JSON in the
# dashboard and delete the plaintext afterwards.
node scripts/ops/encrypted-export.mjs decrypt \
  --in ~/pfo-backups/pfo-export-2026-12-19.json.pfoenc \
  --out ~/pfo-backups/pfo-export-2026-12-19.json
```

Cryptography: AES-256-GCM with a key derived by scrypt
(N=2^17, r=8, p=1, random 16-byte salt, random 12-byte nonce),
using Node.js built-ins only. The envelope header is authenticated,
so tampering fails decryption. The passphrase (minimum 12
characters) is taken from an interactive prompt or the
`PFO_EXPORT_PASSPHRASE` environment variable — never from a
command-line argument — and is never stored or logged. Outputs are
written atomically with mode `0600` on POSIX (on Windows the mode bits do not set NTFS ACLs; protection relies on the user-profile ACL — keep outputs under your own profile, never a shared folder) and never overwrite an existing
file without `--force`. A wrong passphrase fails closed and leaves
no output file.

**There is no recovery without the passphrase.** Store it in a
password manager or equivalent, separately from the encrypted file.
Run the `verify` drill after creating each encrypted export, and
periodically thereafter, so a forgotten passphrase is discovered
while other backups still exist.

## Scheduled verification (ruling 9A)

Existing backups can be verified on a schedule without touching
live data or deleting anything:

```sh
node scripts/ops/scheduled-backup-verification.mjs \
  --config ~/.config/pfo-os/backup-verification.json
node scripts/ops/scheduled-backup-verification.mjs --check-status \
  --status-file ~/.local/state/pfo-os/backup-verification-status.json
```

See `LOCAL_DEPLOYMENT_AND_OPS.md` for cron/systemd examples, the
status-file format, stale-backup detection, and the overlap lock.
Retention and rotation remain manual owner decisions; scheduling
never deletes a backup.

## Verification reporting and restore round-trip evidence (N9)

`node scripts/ops/verify-backups.mjs --drill latest [--json]` is the
software confidence check. Its report (JSON and text) always carries
these disclosures, and a pass must be read with them:

- **Physical two-device drill NOT performed** by this check. It is a
  same-machine isolated rehearsal only, never a second-device pass;
  the physical drill still needs the owner and a second device (see
  `SECOND_DEVICE_RECOVERY.md`).
- **Non-destructive:** verification and drills never delete, rotate,
  prune or overwrite backups. Retention stays a manual owner
  decision; no destructive retention is implemented.
- **Restore never enables 15C context-pack export.** Export
  enablement is not carried in a backup, restoring one is not owner
  approval, and a backup whose payload carries
  `contextPackExportEnablement` fails verification. Bridge records
  (hash-only share log + inbox) are reported with counts; absent
  records report `null`, never zero.
- **Side stores have no single-writer/CAS guarantee**
  (A01-C06-01 disclosure): run one writer. A verified bundle does
  not prove concurrent writers were safe. The bundle report names
  the durable-automation store status as recorded
  (present/absent/not-configured) — automation pause state travels
  verbatim inside that store, and no paused/running verdict is
  guessed when it is absent.

The SQLite drill copies the backup into an isolated temp directory,
opens it as a live workspace, then **re-backs it up and reopens that
re-backup**: the report's `roundTrip` evidence requires the payload
SHA-256 and every collection count to match exactly, with no export
enablement carried. The hash basis is labelled
`canonical-json-of-raw-payload-json` and is judged on the **raw
stored `payload_json`** of the drilled copy and of the re-backup —
unknown fields and the stored `exportedAt` included — never on the
validated payload, which strips unknown keys (including
`contextPackExportEnablement`) and regenerates an unusable
`exportedAt`. A backup that fails verification is never drilled:
the drill is refused with the raw evidence attached, so no PASS
drill line can appear beside a failed verification. Bridge-record
evidence likewise distinguishes absent records (`null` counts,
never zero) from present-but-malformed records
(`bridgeRecordsMalformed`, hash-only unknown). The scheduled wrapper
(`scheduled-backup-verification.mjs`) records side-store bundle
counts in its status summary alongside SQLite/managed/drill counts,
plus the same disclosures in short form; a legacy directory with no
side-store bundle yet reports `noBundle` in the summary (named as
such beside a PASS, never as a 0/1 failed-bundle count), distinct
from an invalid bundle, so bundle coverage is never hidden.

## Create a portable backup

1. Start the local dashboard with `pnpm dashboard:serve`.
2. Open the loopback address printed by the server (normally `http://127.0.0.1:4173/`).
3. Switch to **Use my data** and confirm the expected private workspace is visible.
4. If using SQLite, wait for the save status to confirm the latest changes are committed, or use the explicit **Save private workspace to SQLite** action.
5. Use **Create verified SQLite file backup** and wait for the verified filename and location. Copy the resulting `.sqlite` file to independent protected storage.
6. Also use the portable JSON export actions (full-workspace and saved-SQLite exports carry the local export date in the filename); save the downloaded JSON to a separate private backup folder and copy it to independent protected storage. The export confirmation names the next drill steps: the file is not encrypted, so encrypt and verify it before relying on it.
7. Record the export date and, if useful, a non-sensitive milestone note.

If automatic SQLite save is paused after retry exhaustion, do not assume the latest browser edits are included in the export. Resolve the save issue or explicitly save successfully before exporting.

## Recovery procedures

### Restore from the local SQLite snapshot

1. Start the local dashboard and review the currently displayed workspace.
2. If possible, export the current committed SQLite snapshot before replacing anything.
3. Run **Check database integrity**. If it fails, preserve the database file for diagnosis and use a known-good portable JSON export instead.
4. Use **Restore from SQLite** and review the preview, including counts across all 33 collections.
5. Confirm only when the preview represents the intended snapshot.
6. Inspect key balances, recent transactions, investment accounts/transactions, cash-ledger reconciliation, allocation/concentration/exposure policy history, goals, budgets, and historical snapshot dates.

### Restore from a portable JSON export

1. Start the local dashboard on the destination device and switch to **Use my data**.
2. Preserve a separate copy of the current workspace/database if it may need recovery.
3. Use the dashboard's JSON backup import action and select the intended dated export.
4. Review the preview before confirming: source file, schema version, currency, export date and age (unknown, future-dated and over-30-days-old backups are flagged), current-vs-backup record/net-worth divergence (an empty backup replacing a non-empty workspace is hard-warned), and collection counts. Cancel if any of it is not the intended recovery point — cancelling changes nothing. An encrypted `.pfoenc` file cannot be imported directly; decrypt it first (above).
5. After import, inspect important financial values and selected historical records.
6. Save the restored workspace to SQLite and wait for a successful save.
7. Export a fresh backup from the destination device and retain it as the new recovery point.

Schema-v16 backups preserve all 33 required collections and any optional collections present (import sessions, reconciliation runs, account connections, account sync history, dashboard import history). Export runs the exact restore validator before producing the file, so a successful export is always restorable by the same build. Anything not included is disclosed, not silent: the backup file carries `excludedCollections` metadata with reasons (SQLite auto-save preference, restore-in-progress marker, operator-auth configuration, server audit log, backtesting datasets/runs — a separate managed bundle — online SQLite backup files, and the five server side stores below), named again in the export confirmation and restore preview.

**Side stores are covered by a separate verified bundle.** The workforce runtime (`workforce-runtime.json`), investment committee (`investment-committee.json`), durable automation (`durable-automation.json`) and research watchlist (`research-watchlist.json`) JSON stores beside the workspace database, and the paper-portfolio store (`paper-portfolios.json`) beside the backtesting artifacts, are not carried by the portable JSON export. Instead, every online SQLite backup (`POST /api/v1/database/backup`) also creates a verified side-store bundle (`side-stores-<timestamp>-<uuid>/` in the same `<database path>.backups` directory) holding a verbatim copy of each present store plus a checksummed manifest recording present/absent/not-configured per store; a bundle failure fails the backup response with the SQLite backup named, never silent partial coverage. Every workspace restore likewise snapshots the side stores into a pre-restore bundle first and names it in the response (`sideStorePreRestoreBackup`, `sideStoresRolledBack: false`): the workspace restore itself neither restores nor rolls back the side stores. Bundles are listed at `GET /api/v1/database/side-store-backups` (tampered bundles are named with their defect, not omitted). To restore side stores, stop the server and run `node scripts/ops/side-store-backup.mjs restore <bundle-id> --confirm-server-stopped` — restore is offline-only because in-memory paper/watchlist caches would overwrite files restored under a running server. The restore verifies the bundle whole (manifest checksum, per-file digests, each store's internal checksum; legacy manifest-less backups are refused by name), snapshots the current stores into a new pre-restore bundle before changing anything, stages and renames each file atomically with rollback on any failure, and never deletes a store that was absent or not configured in the bundle (such stores are preserved and reported). Start the server only after the restore completes. `create`, `list` and `verify` subcommands cover the same bundles from the shell. Nothing deletes or rotates bundles; retention stays an operator decision. A backup containing unrecognised top-level keys — for example from a newer build — is refused by name rather than restored partially. Connection records carry only opaque credential-store handles, never credential material; restoring them on another machine leaves handles that resolve nowhere.

Restoring a complete schema-v16 backup while the local server is reachable also restores the canonical server records: the workspace snapshot, family-wealth record (including liabilities), and account-links record are written in one SQLite transaction after the current database is preserved as a verified online backup. If the server refuses, nothing changes. If the server is unreachable, restore proceeds locally in the browser and says so explicitly; server records reconcile on the next save. Older backups restore through the dashboard import (migration and preservation rules below) and reconcile server records on next save.

Browser storage and SQLite cannot commit as one transaction, so a confirmed restore first writes a durable restore-in-progress marker in browser storage and pauses database saves (automatic and manual) in every tab and across reloads until the browser mirrors have been replaced. If the tab closes, the browser phase fails, or the server response is lost after the server committed, the marker remains and the dashboard reports the divergence explicitly instead of letting the older browser data autosave over the restored server workspace. Resolve it by restoring from SQLite or re-importing the backup; the only save-over path is the database save button's explicit confirmation naming the divergence. A partial browser-mirror write is rolled back to the pre-restore snapshot with read-back verification, and an incomplete rollback is reported with saves paused. Do not edit the workspace while a restore is in progress.

Legacy JSON schemas v1–v9 remain importable. When a legacy backup omits newer investment policy, classification, drawdown, calendar or statement-evidence collections, PFO OS applies the documented compatibility rules and does not fabricate missing history. If references would become invalid, the import is rejected before any workspace write; the application does not silently discard or carry invalid policy history.

If import is rejected, preserve the rejected file for diagnosis. Do not repeatedly overwrite the current workspace or manually edit the JSON to bypass validation. Use another known-good export if available.

## Schema migrations

The SQLite workspace migrations are transactional and preserve existing collections and stable IDs:

- v4→v5: investment ledger collections; writes a pre-v5 recovery artifact.
- v5→v6: investment cash ledger collections; writes a pre-v6 recovery artifact.
- v6→v7: allocation policy history; starts empty and writes a pre-v7 recovery artifact.
- v7→v8: concentration policy history; starts empty and writes a pre-v8 recovery artifact.
- v8→v9: weighted exposure classifications; starts empty and writes a pre-v9 recovery artifact. No instrument classifications are inferred.
- v9→v10: user-defined exposure policy history; starts empty and writes a pre-v10 recovery artifact. No thresholds, comparators or policy sets are inferred.
- v10→v11: flow-adjusted drawdown snapshots; starts empty and writes a pre-v11 recovery artifact.
- v11→v12: explicit drawdown calendars; starts empty and writes a pre-v12 recovery artifact. No market sessions are inferred.
- v12→v13: transaction and holdings statement evidence; starts empty and writes a pre-v13 recovery artifact. No broker history is inferred.
- v13→v14: family registry (members, institutions, accounts, manual holdings, liabilities); starts empty and writes a pre-v14 recovery artifact. No family data is inferred.
- v14→v15: ledger collections (import templates, pending-review queue, reconciliation history); start empty and write a pre-v15 recovery artifact. No ledger data is inferred.
- v15→v16: Mission 9 collections (investment corporate actions, account links, ledger correction proposals, reconciliation findings, investment ledger import outcomes); start empty and write a pre-v16 recovery artifact. No corporate-action, link, proposal, finding or outcome data is inferred.
- Within v16, optional collections (import sessions, reconciliation runs, account connections, account sync history, dashboard import history) are additive: absent in older v16 backups, strictly validated when present, preserved on restore when absent. No schema bump or migration is involved.

Each pre-migration JSON artifact is created before the schema transaction changes the live snapshot. On failure, the migration transaction rolls back. Keep recovery artifacts until the migrated workspace and a fresh portable backup have been verified.

## Device migration checklist

- [ ] Export a fresh portable schema-v16 JSON backup after the latest SQLite save succeeds.
- [ ] Copy it to a separate protected location.
- [ ] Set up the destination with the repository's supported Node.js runtime and dashboard dependencies.
- [ ] Start the local dashboard and import the JSON backup.
- [ ] Review the preview and all 33 collection counts before confirming.
- [ ] Inspect key financial values, investment policy versions and historical records.
- [ ] Save the restored workspace to the destination SQLite database and confirm success.
- [ ] Run the database integrity check.
- [ ] Export and retain a fresh destination backup.
- [ ] Only then retire or wipe the old device/profile/database.

## Important limitations

- Browser-local storage and SQLite are separate persistence systems; they are not one atomic transaction. The restore-in-progress marker makes the gap explicit and pauses saves, but it cannot make the two commits atomic: an interrupted restore still needs the operator resolution described above.
- SQLite automatic saves are optional/debounced and bounded retries do not guarantee persistence during a prolonged outage.
- SQLite and JSON exports are not encrypted by default; use the encrypted-export option before copying an export to less-trusted storage.
- The SQLite database defaults outside the repository and is not a cloud backup or multi-device synchronization service.
- Browser-local storage is tied to the browser profile and can be lost if that profile is cleared.
- Automatic SQLite saves do not create historical backup generations.
- Online SQLite backup creation is manual and user-initiated. Verification/drills can be scheduled non-destructively and exports can be encrypted locally, but automatic backup creation, rotation, retention enforcement, remote backup and cloud upload are not implemented.
- A structurally valid backup does not guarantee financial correctness. Review restored values against trusted source records.

## Schema-v13 investment history and evidence collections

Schema v13 stores immutable allocation, concentration and weighted exposure policy/classification histories, flow-adjusted drawdown snapshots and calendars, and broker statement evidence alongside the investment ledger. Exposure classifications are user-entered weighted group mappings with provenance and effective/recorded-at timestamps. Exposure policies contain only user-entered group limits and explicit comparison operators. Drawdown snapshots/calendars and statement evidence are separate evidence collections; migrations initialize each new collection empty and do not fabricate market sessions, valuations, broker statements, classifications, thresholds or risk appetite.

Legacy imports preserve existing policy history only when it remains valid against the restored investment ledger and classifications. Review the policy names, versions, currency, scope, dimension and group references after every restore.
