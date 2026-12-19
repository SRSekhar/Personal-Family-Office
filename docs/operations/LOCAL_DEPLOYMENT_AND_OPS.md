# Local Deployment and Operations Runbook

PFO OS is local-first: the dashboard server binds loopback only
(`127.0.0.1`) and is not a hosted/multi-tenant service. This runbook
covers running it dependably on one household machine. Backup and
recovery procedures live in
[LOCAL_BACKUP_AND_RECOVERY.md](LOCAL_BACKUP_AND_RECOVERY.md); this
document covers deployment, health, drills, upgrade/rollback and
corruption response.

## Runtime requirements

- Node.js per `package.json` engines (`>=22.16.0 <23` at time of
  writing) with the built-in `node:sqlite` module; pnpm per
  `packageManager`.
- Build once per checkout/update: `pnpm install`, `pnpm build`, then
  `node scripts/dashboard/prepare-calculators.mjs` (generates the
  dashboard runtime modules; the server warns at startup and
  `/api/v1/ready` reports not-ready when they are missing).
- Start: `pnpm dashboard:serve` (builds, prepares, serves) or
  `node scripts/dashboard/serve.mjs` on an already-built tree.
- Stop with Ctrl+C / SIGTERM: the server closes listeners, checkpoints
  the SQLite WAL and closes the database. Shutdown is idempotent.

## Configuration (environment)

| Variable | Purpose | Default |
|---|---|---|
| `PFO_DASHBOARD_PORT` | Loopback port (1–65535) | 4173 |
| `PFO_DATABASE_PATH` | SQLite workspace path | `~/.local/share/PFO-OS/pfo-os.sqlite` (Windows: `%LOCALAPPDATA%\PFO-OS\`) |
| `PFO_DASHBOARD_OPERATOR_AUTH_ENABLED` / `PFO_DASHBOARD_OPERATOR_TOKEN` | Operator-token gate; enabling without a usable token fails startup closed | disabled (loopback-only) |
| `PFO_AUDIT_LOG_PATH` | Server audit JSONL location | alongside database |
| `PFO_BACKTESTING_ENABLED` | Enables backtesting storage (`true`) | disabled |
| `PFO_BACKTEST_*_PATH` / `PFO_BACKTEST_*_DIRECTORY` | Backtesting catalog/artifact/backup locations | under the PFO-OS data directory |

The database directory is created `0700`, database/WAL/SHM files
`0600` (POSIX). Never place the database inside the git checkout.

## Health and readiness

- `GET /api/v1/health` — liveness only; never touches the database.
- `GET /api/v1/ready` — readiness: database status **and full
  integrity check**, generated runtime modules present, backtesting
  state (disabled-by-configuration is ready). Answers 200 only when
  every component is usable; reasons are generic, no household data.
- Startup verifies database integrity before listening and fails
  closed with a recovery pointer on damage. A corrupt or truncated
  database file is never reinitialised over: preserve it and restore
  from a verified backup.

Example probe (any local monitor/cron):

```sh
curl -fsS http://127.0.0.1:4173/api/v1/ready >/dev/null || echo "PFO OS not ready"
```

## Running as a service (example, systemd user unit)

```ini
[Unit]
Description=PFO OS dashboard (loopback)
After=network.target

[Service]
WorkingDirectory=%h/Personal-Family-Office
ExecStart=/usr/bin/node scripts/dashboard/serve.mjs
Environment=PFO_DASHBOARD_PORT=4173
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
```

Build and prepare runtime modules before enabling; the unit does not
build. Do not expose the port beyond loopback — there is no TLS or
multi-user authorization model for network exposure; use the operator
token gate plus your own tunnel/VPN if remote access is ever needed,
as an explicit owner decision.

## Scheduled verification (non-destructive)

Nothing in PFO OS deletes or rotates backups automatically. Schedule
verification/drills; retention stays a manual owner decision.

```sh
# Verify every SQLite backup and drill-restore the latest (temp dirs only)
node scripts/ops/verify-backups.mjs --drill latest --json

# Scale drill on synthetic data (temp dir only, never live data)
node scripts/ops/benchmark-workspace.mjs --json
```

Exit code is non-zero when any backup fails verification or no
backups are found — wire that into your monitor of choice.

## Scale limits (measured 2026-12-19, synthetic)

- Workspace payload cap: **10 MiB**. At ~280 bytes/transaction,
  roughly 35,000 investment transactions of typical shape reach the
  cap; saves beyond it are refused, never truncated.
- At 10,000 records + 20,000 transactions (6.6 MiB payload):
  save ≈ 2.9 s, read ≈ 1.8 s, online backup ≈ 3.4 s, restore drill
  ≈ 1.2 s, full integrity check ≈ 11 ms (sandbox hardware; re-run
  the benchmark on the target machine).
- Raising the cap or normalising collections into tables is an owner
  decision with migration implications; the benchmark's headroom
  figure is the early-warning signal.

## Upgrade and rollback

1. Create a verified SQLite backup and a portable JSON export
   (see LOCAL_BACKUP_AND_RECOVERY.md); run `verify-backups.mjs`.
2. Update the checkout, `pnpm install`, `pnpm build`,
   `prepare-calculators`, start, check `/api/v1/ready`.
3. Schema migrations (currently v4→v16 chain) run transactionally at
   startup, each writing a pre-migration recovery artifact first; a
   failed migration rolls back and startup fails closed.
4. Rollback = stop, restore the pre-upgrade backup/export into the
   previous build. There is no in-place downgrade migration; a newer
   schema is refused by older builds rather than partially read.
   Prove that refusal + rollback path any time (temp dirs only):

   ```sh
   node scripts/ops/future-schema-rollback-drill.mjs --json
   ```

## Corruption response

1. Server refuses to start or readiness fails: **preserve** the
   database file (and `-wal`/`-shm`) untouched for diagnosis.
2. Restore from the latest verified backup/export per
   LOCAL_BACKUP_AND_RECOVERY.md into a fresh database path.
3. Verify counts and key balances, run the integrity check, take a
   fresh backup before resuming normal use.
