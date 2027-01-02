# Independent recovery drill

Use a separate authorized device, the same application commit, supported Node and pnpm versions, a frozen lockfile install, private local storage and a disposable synthetic workspace. Stop writers, workers and automatic restarts. Record source and target device identifiers without secrets, application SHA, UTC times and operator. Directory isolation on one machine is only an automated rehearsal.

| Material | Coverage |
| --- | --- |
| Workspace SQLite | Use the verified online backup for the whole committed database including snapshot, family record, account links and schema metadata. Never transport live WAL, SHM or journal files as an independent backup. |
| Workforce runtime, paper portfolio, investment committee, durable automation, research watchlist | Separate manifest and checksummed files beside the online backup. Inventory all five statuses. Missing and unconfigured stores are preserved during restore. |
| catalog.sqlite (dataset default, tests may use datasets.sqlite) | Separate managed dataset bundle with its artifacts and manifest. Verify listed findings, import reports and account documents according to bundle version. |
| runs.sqlite, versioned-store.sqlite, family-office.sqlite | Excluded from workspace and five-store bundles. Inventory configured catalogs and associated artifact directories separately. Require verified offline copies of each consistent set before attempting whole-installation recovery. |
| Audit logs, environment settings, credentials, browser preferences, encryption keys | Excluded. Preserve logs separately, provision fresh operator configuration and supply keys outside the transfer. |

1. Create the online backup and companion bundle at a quiet point. Save their paths, IDs, independent SHA-256 digests, expected revisions and record counts outside the transfer. A partial response is a failed drill. The portable encrypted JSON export is a separate recovery surface. Its authentication does not protect raw SQLite or side-store files. Use approved encrypted storage in transit and at rest.
2. Transfer only copies into an empty private directory. Verify trusted digests before opening anything. Use the encrypted export CLI verify command with the separately supplied passphrase for portable exports. Stop on authentication errors. Never pass a passphrase on the command line.
3. On the destination use exclusive creation, never force replacement. Check SQLite integrity_check returns ok and schema is supported. Set isolated absolute paths for every store. Follow LOCAL_BACKUP_AND_RECOVERY.md to verify the side-store bundle and restore offline with --confirm-server-stopped. Retain the pre-restore bundle. Restore dataset dependencies before paper replay. Check the five file digests and compare source and target schema, revisions, history, balances and pending orders.
4. On interruption keep all processes stopped. Preserve originals, partial files, markers and both manifests. Compare each target to original and intended hashes. Reconcile any third version manually. A process crash can leave a mixed set. Never blindly roll back a newer commit. See PAPER_LOCK_RECOVERY.md for abandoned locks.
5. Start one isolated instance with external integrations disabled. Confirm read-only reports and history match, then stop it. Record results, omissions and evidence paths. A real second-device pass requires evidence from two distinct devices. No such pass is asserted here.

Software verification (`verify-backups.mjs`, scheduled wrapper) is
same-machine evidence only and states in every report that the
physical two-device drill is **not performed**. Do not cite a
passing verification, restore drill, or round-trip hash match as a
second-device pass.

## Two-device acceptance sheet (physical result pending)

Use clean disposable Windows accounts on A and B with no existing PFO data, credentials, environment overrides or running services. Disconnect external integrations. On each record a pseudonymous device label, Windows build (Get-CimInstance Win32_OperatingSystem | Select-Object Version,BuildNumber), git rev-parse HEAD, node -v, pnpm -v and node -p "process.versions.sqlite". Require identical source, lockfile, Node and pnpm. Run pnpm install --frozen-lockfile and pnpm build. Record UTC start and finish with (Get-Date).ToUniversalTime().ToString('o').

1. On A use only labelled synthetic fixtures. Seed an isolated workspace with ledger, portfolio, account links, settings and revisions. Populate all five side stores without enabling jobs. Inventory configured catalog and artifact roots using packages/backtesting/src/host-storage-paths.ts. Record row counts, latest revisions, pending order count, portfolio and ledger totals, currency and settings fingerprint. If a required store is absent mark that check blocked.
2. Use the local database backup control and verify both returned IDs. Stop the server and verify process exit before copying catalogs. Refuse remaining SQLite sidecars. Copy each closed catalog with its entire artifact tree, the workspace backup, dataset bundle and side-store bundle into separate subfolders of an empty encrypted transfer volume. Keep the source untouched. Reject links and reparse points. Set $evidencePath to a fresh external evidence file. With PowerShell 7 in the transfer root run the following and retain the resulting CSV separately on trusted media.

~~~powershell
Get-ChildItem -Recurse -File -Force | ForEach-Object {
    [pscustomobject]@{Relative=[IO.Path]::GetRelativePath($PWD.Path,$_.FullName)
        Length=$_.Length
        SHA256=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash}
} | Sort-Object Relative | Export-Csv -NoTypeInformation -LiteralPath $evidencePath
~~~

3. Set $evidencePath to a new external filename before each inventory. Repeat on B before opening any file and again on the private restored copy before startup. Compare with Compare-Object (Import-Csv $sourceCsv) (Import-Csv $targetCsv) -Property Relative,Length,SHA256 -CaseSensitive. Any difference stops recovery. Preserve originals. Map each verified tree into a fresh isolated profile using the configured paths. Never replace existing files. Follow steps 2–5 above for workspace and side stores. Check each closed database with the command below, passing the actual absolute path in $database.

~~~powershell
node -e "const db=new (require('node:sqlite').DatabaseSync)(process.argv[1],{readOnly:true});try{require('node:assert/strict').deepEqual(db.prepare('PRAGMA integrity_check').all().map(x=>x.integrity_check),['ok'])}finally{db.close()}" $database
if ($LASTEXITCODE) { throw 'Integrity check failed' }
~~~

4. On B confirm startup via loopback and compare every recorded count, setting, revision, total and order plus dataset/run digests, universe/calendar versions and family history. Record each as pass, fail or blocked. Record elapsed restore seconds, interruption point, discrepancies and recovery action. Retain only sanitized counts, hashes, versions and timings. Never attach raw records, keys, paths or device serials. Both operators sign before claiming a physical pass.

Automated control on the Sprint 2 baseline plus these changes passed 105 tests in six files (run-storage, family-office-store, versioned-universe-calendar-storage, dashboard and CLI side-store-backup, and encrypted-export). A separate run included all 53 tests in packages/backtesting/tests/storage.test.ts, including the restored dataset. All 53 passed. See [Sprint 3 evidence](../../acceptance/outputs/SPRINT3_ASSURANCE.md) for other failures in that run. offline-rehearsal.ts compares synthetic closed-store trees twice before a read-only integrity check and domain reopen. It does not emulate transport, power loss or simultaneous cross-catalog snapshot isolation.
