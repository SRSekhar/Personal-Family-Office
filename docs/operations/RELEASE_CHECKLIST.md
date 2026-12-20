# PFO OS Release Checklist (local-first)

PFO OS ships as a verified source tree run on one household machine —
no hosted deployment, no paid infrastructure. A release is the exact
commit whose CI and Secret Scan are green; packaging is a tarball /
`git archive` of that tree plus a SHA-256 manifest, verified after
copying to the target machine.

Print the machine-readable checklist any time:

```sh
node scripts/ops/release-readiness.mjs checklist
```

## Before tagging / copying a release

- [ ] Full suite green under `TZ=Asia/Calcutta` on the exact release
      commit; CI (including browser journey step 28) and Secret Scan
      green on that SHA.
- [ ] `node scripts/ops/release-readiness.mjs preflight --strict`
      passes: `VERSION`, root `package.json`, `pfo.json` and every
      workspace package agree on one version; Node satisfies
      `engines`; configuration valid; every data path outside the
      checkout; no unknown `PFO_*` variables.
- [ ] `CHANGELOG.md` updated; version bumped in all release files
      together (preflight refuses a half-bump).
- [ ] Verified SQLite backup + portable JSON export of the live
      workspace taken; `verify-backups.mjs --drill latest` passes;
      encrypted export `verify` drill passes if used.
- [ ] `node scripts/ops/future-schema-rollback-drill.mjs --json`
      passes (newer schema refused by older build; rollback proven).
- [ ] Release manifest generated over the shipped file list and
      verified after copying:

      ```sh
      node scripts/ops/release-readiness.mjs manifest \
        --out release-manifest.json VERSION package.json pnpm-lock.yaml
      node scripts/ops/release-readiness.mjs verify-manifest \
        --in release-manifest.json
      ```

      (List every shipped file, or generate from `git ls-files`.)
- [ ] Manifest file list reviewed: no secrets, no household data, no
      database/backup files inside the release tree.

## Install (clean machine)

1. Install Node per `engines` and pnpm per `packageManager`.
2. Copy/unpack the release tree; `verify-manifest` before building.
3. `pnpm install --frozen-lockfile`, `pnpm build`,
   `node scripts/dashboard/prepare-calculators.mjs`.
4. `preflight --strict` with the production environment set.
5. Start (`pnpm dashboard:serve` or the systemd user unit in
   LOCAL_DEPLOYMENT_AND_OPS.md); `GET /api/v1/ready` must answer 200.
6. Restore the portable JSON export (preview counts reviewed), save
   to SQLite, integrity check, fresh backup from the new machine.

## Upgrade

1. Verified backup + export of the current workspace (above) —
   migrations run transactionally at first startup of the new build,
   each writing a pre-migration recovery artifact, but the verified
   pre-upgrade backup is the rollback point.
2. Unpack the new tree beside the old one; verify its manifest;
   build; preflight with the same environment.
3. Stop the old server (SIGTERM checkpoints the WAL), start the new
   build against the same `PFO_DATABASE_PATH`, check
   `/api/v1/ready`, inspect counts and key balances.
4. Take a fresh backup from the new build before normal use.

## Rollback

There is no in-place downgrade migration; a newer schema is refused
by older builds rather than partially read (proven by the rollback
drill). Rollback = stop the new build, start the previous build
against the **pre-upgrade backup/export restored into a fresh
database path**, verify readiness and counts, then resume. Never
point an older build at a database the newer build has migrated and
expect it to open.

## After release

- [ ] Fresh verified backup from the new build retained.
- [ ] Scheduled backup verification status fresh and succeeding
      (`scheduled-backup-verification.mjs --check-status`).
- [ ] Old tree and pre-upgrade backup kept until the new build has
      run clean through at least one backup cycle; deletion stays a
      manual owner decision.
