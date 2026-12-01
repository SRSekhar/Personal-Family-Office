# Mission 7 security, reliability & operations review (2026-12-01)

Branch: `m7/security-ops`, base `5a008a48`. Scope: production
readiness of the local-first dashboard server and its operational
tooling, plus the F4 workflow-file route. No live trading, no broker
integration, no credential or household record was touched.

## What was reviewed

- `scripts/dashboard/serve.mjs` — every route, auth gating order,
  loopback/origin checks, body limits, error bodies.
- `scripts/dashboard/operator-auth.mjs` and
  `operator-session.mjs` — token rules, timing-safe compare,
  session lifetime and cookie flags.
- `scripts/dashboard/workspace-database.mjs` — migrations v4→v13,
  file permissions, integrity, verified online backup.
- `packages/backtesting/src/storage.ts` (backup/restore paths only)
  — manifest versions, digest verification, restore staging.
- `.github/workflows/*` — action pins, permissions, scheduler health.
- `docs/security/2026-11-30-SECURITY-AUDIT.md` — open findings
  LOW-1 (pinning), LOW-2 (CSP `unsafe-inline`), LOW-3 (prettier drift).

## Findings fixed in this branch

1. **F4 action pinning (LOW-1, closed in-repo).** All five
   unpinned actions in `deploy-dashboard.yml` now pin by full
   commit SHA, re-resolved 2026-12-01 via `git ls-remote`
   (matching the F4 findings document). A repo-wide grep confirms
   no workflow file references an action by tag anymore. Landing
   still needs the owner-side route (see F4 below).
2. **Mission 6 workflow fixes never landed (found, re-applied).**
   Commit `8df884fc` (Node/pnpm setup + gateway probe) lived only
   on local branch `mission/m6-integration` and never reached
   `main`. Re-applied on this branch for `parallel-agents.yml`
   and `autonomous-development.yml`.
3. **No health/readiness probes (added).** `GET /api/v1/health`
   (liveness, no DB touch) and `GET /api/v1/ready` (database,
   runtime modules, backtesting state; 503 while any component
   is unusable). Loopback-only, ungated by the operator token
   like the auth-status endpoint: they reveal component state,
   never household data.
4. **No startup integrity verification (added).** A database that
   fails `quick_check` now fails closed before the server
   listens, with a recovery pointer to
   `docs/operations/LOCAL_BACKUP_AND_RECOVERY.md`, instead of
   serving reads from a damaged workspace. Migrations still run
   in the constructor; this verifies the resulting file.
5. **No structured logs or request correlation (added).**
   JSON-line request logs (method, path, status, duration,
   correlation id) and an `X-Request-Id` header on every
   response; unsafe incoming ids are replaced. Bodies, headers,
   tokens and financial payloads are never logged. Error
   response bodies are unchanged (existing tests assert exact
   bodies).
6. **Uncaught route errors could take the server down
   (hardened).** The request handler is now wrapped: an uncaught
   throw answers a generic 500 and is logged, instead of
   rejecting the listener. This caught a real bug during
   development (see below).
7. **No audit trail (added).** Append-only JSONL audit log for
   login success/failure, logout, authorization failures,
   workspace saves and backup/restore operations — identifiers
   only, never credentials, session ids or financial values.
   Sink is operator-chosen via `PFO_AUDIT_LOG_PATH`
   (0600 file, 0700 parent); otherwise events go through the
   structured server log. A failed audit write never fails the
   request it audits.
8. **No backup verification or restore drills (added).**
   `scripts/ops/verify-backups.mjs` verifies SQLite workspace
   backups (read-only `quick_check`, schema/currency/payload
   checks) and managed backtesting backups (manifest shape and
   version, re-computed SHA-256 of the catalog and every
   digest-listed file), and runs restore drills into isolated
   temp storage. The live database, catalog and backup files are
   never modified. Exit code is non-zero on any failure.
9. **Real bug found by the new hardening (fixed).**
   `buildHealthStatus` defaulted `now` to `Date.now()` (a
   number) instead of `() => Date.now()`, so `/api/v1/health`
   threw. The request wrapper turned it into a clean 500 and
   the log line pointed straight at it; fixed with a one-line
   change and covered by tests.

## Reviewed and intentionally unchanged

- **Operator-token gate (D-1, off by default).** Token rules
  (32+ chars, no whitespace, fail-closed at startup),
  timing-safe SHA-256 compare, generic 401s, loopback-only
  binding: all sound. Static files stay ungated by design
  (they contain no household data).
- **Browser sessions (D-2).** 32 random bytes, HttpOnly +
  `SameSite=Strict`, 30-minute absolute TTL, no sliding
  renewal, in-memory only. No `Secure` flag is correct while
  the server binds loopback-only plain HTTP; TLS + `Secure`
  would be mandatory before any non-loopback listener (D-6).
- **No login lockout (accepted, per design).** The design doc
  records the decision: a 32+ character random token is not
  brute-forceable in practice, and the server is loopback-only,
  so the attacker would already be on the machine. Failed
  logins are now audit-logged, which is the proportionate
  control. Revisit if the gate is ever exposed beyond loopback.
- **Workspace database.** Migrations are transactional with
  pre-migration recovery artifacts; WAL + `synchronous = FULL`;
  0600 file permissions; verified online backup. No change
  needed.
- **CSP `style-src 'unsafe-inline'` (LOW-2).** Required by the
  dashboard's inline styles; left as is. It widens the
  style-injection surface only if an escaping bug is introduced.
- **Prettier drift (LOW-3).** 391 files fail `prettier --check`
  on main; not a security issue and CI does not enforce it.
  Left alone — a repo-wide reformat is a separate decision.
- **Error-message content.** API error bodies echo library
  validation messages for import/run/paper routes. Checked:
  those messages describe the submitted data, not filesystem
  paths or internals. The generic 500 paths stay generic.
- **Family/member data isolation.** The product is a
  single-household, loopback-only application: there is no
  multi-family tenancy to isolate, and the boundary is the
  loopback binding plus the optional operator-token gate. That
  is the design, not a gap; it must be re-examined before any
  multi-user or networked deployment.
- **Exports are unencrypted by design.** JSON exports and the
  SQLite database rely on device/full-disk encryption and
  access control; the application does not encrypt, rotate or
  delete backups (keep-all retention policy unchanged).

## F4 — what is operational and what is not

- **Operational:** the pinning fix and the hourly-agent workflow
  fixes are implemented and tested in-repo on this branch; the
  owner-side push helper (`scripts/ops/push-workflow-changes.sh`)
  was verified to refuse unauthenticated use (exit 2, no push
  attempted); the exact minimum owner action is documented at
  `docs/operations/f4-workflow-push-route.md` (App `workflows`
  read/write permission, or an owner-side push with the owner's
  own `gh` auth).
- **Not operational:** no workflow file has reached `main`
  through either route yet, and no hourly run has ever
  published an `agent/pfo-hourly-*` branch (verified via
  `git ls-remote`, 2026-12-01). The public REST API was
  rate-limited during this session, so run numbers past #145
  were not re-checked; the branch check is the evidence that
  no run has succeeded. The remaining hourly-run failure cause
  class is credential health, which only the owner can check
  (see the diagnosis doc).

## Dependency and secret scanning

- `pnpm audit` cannot run in this sandbox (registry policy
  403); dependency vulnerabilities remain covered by CI and by
  Dependabot (weekly npm + GitHub Actions updates, configured
  in `.github/dependabot.yml`). No new dependencies were added
  by this branch.
- Secret scanning (gitleaks, weekly + on PR/push) is unchanged
  and green on the base. This branch adds no secrets, tokens or
  credentials; the only new environment variable is
  `PFO_AUDIT_LOG_PATH` (a file path, not a secret).

## Verification (this branch)

- Full suite and lint are run before handoff: **179 files / 2043
  tests passed** (baseline 175 / 2014 on main `5a008a48`; +4 files,
  +29 tests), `tsc -b` clean on backtesting/calculators/models/reports,
  ESLint clean on changed files, Prettier clean on new files. New
  coverage: `server-log`, `server-health`,
  `server-audit` unit tests; `serve.test.mjs` integration tests
  for health/readiness, correlation ids, request logging and
  audit events (including the assertion that no token, session
  id, record name or value ever reaches the audit trail);
  `verify-backups` CLI tests (real backup verify + drill,
  corrupted-backup failure, tampered-manifest failure, JSON
  output, usage errors). `scripts/ops` was added to the
  vitest workspace projects — its tests were previously not
  picked up by any project. Two earlier full-suite runs showed
  load-sensitive 5 s timeouts only: three verify-backups CLI
  tests (fixed with an explicit 30 s budget per test, following
  the `backtesting-run-report.test.js` convention — no assertion
  changed) and one pre-existing `run-storage.test.ts` size-limit
  timeout (file untouched here; the same flake recorded in the
  Mission 6 analytics notes).
- The health-endpoint bug above was caught by the new tests,
  not by inspection alone.
