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
- Stop with Ctrl+C / SIGTERM: the server stops accepting connections,
  closes idle keep-alive sockets at once, lets in-flight requests
  finish for up to 10 seconds, then checkpoints the SQLite WAL and
  closes the database. A second signal, or exceeding the 10-second
  drain bound, force-closes the remaining connections, is reported on
  stderr, and exits non-zero — a forced stop is not a clean stop.
  Further signals after shutdown completes are no-ops.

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
`0600` (POSIX). On Windows those mode bits do not set NTFS ACLs and
the permission hardening is a no-op: protection relies entirely on
the user-profile ACL, so keep the data directory under your own
profile (`%LOCALAPPDATA%\PFO-OS\` by default) and never under a
shared path. Never place the database inside the git checkout.

Configuration is read once at startup: changing any `PFO_*`
environment variable (operator-auth gate/token, Ollama proxy, store
paths, port) has no effect on a running server and requires a
restart to apply. There is no live configuration reload; the startup
banner states the configuration actually in force. Durable
automation runs an in-process hourly timer while the server runs
(WP30-17B): exactly 3,600s cadence, first tick 1h after start with
no start-up burst (missed periods reported once per job), only the
five allowlisted safe local templates auto-run, and the snapshot
template is prompt-only (no automatic capture). Pause/resume in
the review desk persist across restart; manual
`POST /api/v1/automation/tick` is retained. There is no host
scheduler and no external delivery; run one server per data dir.

## Health and readiness

- `GET /api/v1/health` — liveness only; never touches the database.
  Ungated, so the body is exactly `{ "status": "ok" }`.
- `GET /api/v1/ready` — readiness: internally checks database status
  **and full integrity**, generated runtime modules present, and
  backtesting state (disabled-by-configuration is ready), but the
  ungated body is exactly `{ "ready": true | false }` — 200 only
  when every component is usable, 503 otherwise. Per-component
  detail (workspace existence, schema version, missing modules,
  reasons), uptime and request-metric aggregates are operator
  detail on gated `GET /api/v1/monitoring`, never probe material
  (Wave K2). Probe responses are `Cache-Control: no-store`.
- Startup verifies database integrity before listening and fails
  closed with a recovery pointer on damage. A corrupt or truncated
  database file is never reinitialised over: preserve it and restore
  from a verified backup.

Example probe (any local monitor/cron):

```sh
curl -fsS http://127.0.0.1:4173/api/v1/ready >/dev/null || echo "PFO OS not ready"
```

## Local monitoring and alerts

`GET /api/v1/monitoring` (behind the operator-token gate when it
is enabled; health/readiness probes stay ungated and minimal)
aggregates detailed readiness, process uptime, aggregate request
metrics (status classes + duration; no paths or household data),
the last scheduled backup-verification result and the last
rollback-drill result, plus deterministic local alerts
(`critical` / `warning`, each with a next action). It always
answers 200 — the payload `status` field (`ok` / `degraded` /
`critical`) carries severity so the dashboard's local-database
panel can render degraded state. Nothing is transmitted or
persisted; alerts exist only in the response and the panel.

Point the server at the two status files (absolute paths outside
the checkout):

```sh
export PFO_BACKUP_VERIFICATION_STATUS_PATH=~/.local/state/pfo-os/backup-verification-status.json
export PFO_ROLLBACK_DRILL_STATUS_PATH=~/.local/state/pfo-os/rollback-drill-status.json
pnpm dashboard:serve
```

Status files are untrusted input: size-capped (64 KiB), strict
format/version, future timestamps refused, problem text
path-redacted. A missing, stale (>48h verification, >90d drill)
or failed status surfaces as an alert — unknown never reads as
healthy. Default alert thresholds also cover: newest SQLite
backup older than 72h, zero SQLite backups, 5xx share above 5%
(minimum 20 requests), and mean request duration above 1000ms.

Record the rollback drill the same way (run before upgrades;
schedule quarterly if desired — it only uses temp directories):

```sh
node scripts/ops/future-schema-rollback-drill.mjs \
  --status-file ~/.local/state/pfo-os/rollback-drill-status.json
node scripts/ops/future-schema-rollback-drill.mjs --check-status \
  --status-file ~/.local/state/pfo-os/rollback-drill-status.json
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
verification/drills; retention stays a manual owner decision
(owner ruling 9A).

```sh
# Scheduler wrapper: verify + drill the latest, write a status file,
# fail if the newest backup is older than a week (backups stopped).
node scripts/ops/scheduled-backup-verification.mjs \
  --status-file ~/.local/state/pfo-os/backup-verification-status.json \
  --max-backup-age-hours 192

# Or with a config file (see
# docs/operations/examples/backup-verification.config.example.json):
node scripts/ops/scheduled-backup-verification.mjs \
  --config ~/.config/pfo-os/backup-verification.json

# Monitor probe: fail unless the last run succeeded recently.
node scripts/ops/scheduled-backup-verification.mjs --check-status \
  --status-file ~/.local/state/pfo-os/backup-verification-status.json \
  --max-status-age-hours 48

# Direct verification without the scheduler wrapper:
node scripts/ops/verify-backups.mjs --drill latest --json

# Scale drill on synthetic data (temp dir only, never live data)
node scripts/ops/benchmark-workspace.mjs --json
```

Example systemd user service+timer units are in
`docs/operations/examples/pfo-backup-verification.systemd.example`;
a cron equivalent is:

```cron
17 6 * * * cd ~/Personal-Family-Office && node scripts/ops/scheduled-backup-verification.mjs --config ~/.config/pfo-os/backup-verification.json
```

The wrapper refuses to overlap with itself (lock file; exit 3),
replaces an abandoned lock older than `--lock-stale-minutes`
(default 180) and records that in the status file, and writes the
status file atomically after every run — including failures — so a
monitor can alert on "not succeeded recently". The status file
holds counts, timestamps and problem summaries only — not the full
verification report or any household financial data. Exit code is
non-zero when any backup fails verification, no backups are found,
or the newest backup is stale.

## Scale limits (measured 2026-12-19, synthetic)

- Workspace payload cap: **32 MiB** (owner ruling 8A, 2026-12-19,
  raised from 10 MiB with benchmark guardrails instead of
  normalising collections into tables). At ~280 bytes/transaction,
  roughly 110,000 investment transactions of typical shape reach
  the cap; saves beyond it are refused, never truncated, and the
  previous saved workspace is left unchanged.
- At 10,000 records + 20,000 transactions (6.6 MiB payload):
  save ≈ 0.9–2.9 s, read ≈ 0.6–1.8 s, online backup ≈ 1.2–3.4 s,
  restore drill ≈ 0.6–1.2 s, full integrity check ≈ 11 ms (sandbox
  hardware, two runs; re-run the benchmark on the target machine,
  e.g. `--transactions 100000` for a near-cap drill). Near-cap
  drill measured 2026-12-19: 10,000 records + 100,000 transactions
  = 27.5 MiB payload, save 6.9 s, read 3.2 s, online backup 8.7 s,
  restore drill 4.0 s — single-digit seconds, far inside the
  server's 300 s request timeout.
- Guardrails: only workspace-scale endpoints (workspace save,
  restore validate/restore, family-wealth, account-links) accept
  bodies up to the cap plus a 64 KiB envelope; all other endpoints
  keep the 10 MiB body bound. The browser backup import limit is
  aligned at 32 MiB; per-file CSV/collection import limits remain
  10 MiB. Transient memory is a few copies of the request body.
- Compatibility: no schema change. Payloads at or under the old
  10 MiB cap behave identically. A workspace grown past 10 MiB can
  be read by an older build but that build will refuse to save it —
  keep a verified backup before downgrading. The benchmark's
  headroom figure is the early-warning signal for the next review.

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

## Release preflight and packaging

Before install, upgrade, rollback or copying a release tree, run the
fail-closed preflight (version consistency across `VERSION`,
`package.json`, `pfo.json` and every workspace package; Node vs
`engines`; configuration validation — unknown `PFO_*` variables,
boolean flags, operator-auth token usability, data paths outside the
checkout; secret values are never echoed):

```sh
node scripts/ops/release-readiness.mjs preflight --strict
node scripts/ops/release-readiness.mjs checklist
```

Packaging is a tarball/`git archive` of the CI-green tree plus a
SHA-256 manifest (`manifest` / `verify-manifest` subcommands),
verified after copying to the target machine. Full procedure:
[RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md).

## Local Ollama proxy (ruling 6A)

Ollama commentary is proxied by the dashboard server; the browser
never calls Ollama directly and CSP stays `connect-src 'self'`.
Disabled by default. To enable, start the server with
`PFO_OLLAMA_PROXY_ENABLED=true` (optionally `PFO_OLLAMA_ENDPOINT`,
`PFO_OLLAMA_MODEL`, `PFO_OLLAMA_TIMEOUT_MS` — loopback origin only,
bounded timeout; invalid values refuse startup). The startup banner
states the proxy state. See
[../ai/ollama-proxy-decision.md](../ai/ollama-proxy-decision.md).
