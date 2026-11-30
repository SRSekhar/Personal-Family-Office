# Security & Dependency Audit — 2026-11-30

**Date:** 2026-11-30
**Base commit:** `0ef67113` (main, after merge of PR #458)
**Branch audited:** `mission/security-architecture` (worktree)
**Scope:** full regression, dependency audit, dashboard API surface,
SQLite/backtesting storage, GitHub Actions workflows, secret scan,
misleading or incomplete implementations.
**Verdict:** no critical security defects found. No critical fixes were
needed or made. Three low-severity findings and two informational notes
below; everything else reviewed was sound.

## 1. Regression results (exact counts)

Run in the worktree on 2026-11-30. `pnpm` is not on PATH in this
environment, so the canonical `pnpm test` flow was reproduced with the
local binaries: `tsc` build per package, `node
scripts/dashboard/prepare-calculators.mjs`, then
`./node_modules/.bin/vitest run`. Node here is v24.22.1 (repo engines ask
for Node 22); nothing in the run depended on that difference.

| Check                                   | Result                                                                       |
| --------------------------------------- | ---------------------------------------------------------------------------- |
| Build (`tsc`, 11 packages + `apps/cli`) | 12/12 OK                                                                     |
| Full vitest suite                       | **116 files, 1175 tests, 1175 passed, 0 failed**                             |
| Typecheck (`tsc --noEmit`, 12 projects) | 12/12 OK                                                                     |
| ESLint (`eslint .`)                     | exit 0, no findings                                                          |
| Prettier (`prettier . --check`)         | **391 files fail** — pre-existing formatting drift on clean main (see LOW-3) |

Notes on the run:

- A bare `vitest run` without the build + prepare steps fails 8 suites
  on missing generated artifacts (`packages/*/dist`, dashboard
  `*-runtime/` modules). That is the documented behaviour, not a
  regression: `vitest.workspace-alias.ts` explains that tests resolve
  `@pfo/*` to source, while two dashboard suites import built output
  directly.
- Two suites (`scripts/dashboard/serve.test.mjs`,
  `scripts/dashboard/backtesting-run.test.mjs`) additionally failed with
  `Cannot find package '@pfo/models'` until the pnpm-style per-package
  `node_modules/@pfo/*` symlinks were recreated in this worktree (the
  worktree only had the root `node_modules` symlinked from the main
  clone, with no per-package links). Environment-only fix, not a repo
  change; after it, the full suite is green. Other mission worktrees
  built the same way will hit the same failure unless they run a real
  `pnpm install` or recreate those links.

## 2. Dependency audit

- **Production dependencies: zero.** Every dependency in the workspace
  is dev-only (TypeScript, ESLint, Vitest, Prettier, tsx, rimraf,
  `@types/node`). The shipped dashboard and packages import no
  third-party runtime code.
- **Lockfile:** `pnpm-lock.yaml` (v9.0) lists 218 unique packages. All
  223 resolution entries carry a `sha512` integrity hash; there are no
  git, file, or bare-URL dependencies. All workspace cross-references
  are `link:` entries.
- **Known vulnerabilities:** `pnpm audit --audit-level=high` (the check
  CI runs) could **not** run here — the registry proxy answers the audit
  bulk endpoint with `403 policy_denied`
  (`POST /-/npm/v1/security/advisories/bulk`). Instead, the 149
  non-platform resolved packages were queried against the OSV database
  (`api.osv.dev/v1/querybatch`, 2026-11-30): **0 known vulnerabilities
  across all 149 packages.** The 69 packages excluded from the OSV query
  are platform-specific native binaries (esbuild/rolldown/lightningcss
  bindings, `@pnpm/*`, `@reflink/*`) and were not individually checked.
- **Versions are current for the pinned majors:** typescript 6.0.3,
  eslint 10.14.0, vitest 5.1.0, vite 8.3.4, prettier 3.10.1,
  tsx 4.23.15, rimraf 6.1.4, `@types/node` 26.6.6,
  typescript-eslint 8.72.2. No abandoned or typo-squatted names observed.
- **License inventory:** the repo's own generator
  (`scripts/security/Generate-LicenseInventory.mjs`) and packed-artifact
  inspector exist and run in CI; no new license concern was raised by
  this audit.

## 3. Dashboard API surface (`scripts/dashboard/serve.mjs`)

Reviewed line by line; the server is deliberately hardened and the
controls hold together:

- Binds `127.0.0.1` only; every `/api/v1/*` request must carry a
  loopback `Host`, a matching loopback `Origin` when present, and a
  non-`cross-site` `sec-fetch-site` (`isSafeLocalApiRequest`).
  Static files are served to any local client, API writes are not.
- Static serving resolves the requested path against the realpath'd
  dashboard root and re-checks the realpath after resolution, rejects
  dot-segments, and allow-lists extensions (`.html`, `.css`, `.js`,
  `.json`, `.svg`). No path traversal found.
- Security headers on every response, including
  `Content-Security-Policy: default-src 'self'` with
  `frame-ancestors 'none'` and `X-Frame-Options: DENY`.
- Body limits enforced (10 MiB JSON default, 64 MiB canonical-base64
  CSV import, 16 KiB restore request); oversized bodies get 413/400.
- Backtest import requires exactly `csvBase64` + `metadata`, canonical
  base64 only, re-verified against the stored digest on load.
- Backup IDs are allow-listed (`backup-<13 digits>-<uuid>`); restore
  only activates a backup that appears in the managed catalog and
  restores into a fresh generation directory — existing datasets are
  never overwritten.
- No authentication token: **any process on the same machine can call
  the loopback API.** That is the documented single-user local-app
  threat model (see open decision D-1), not an oversight, but it means
  a malicious local process or a compromised browser tab on this
  machine is in scope for the API. Do not bind the server to a LAN
  address or put it behind a reverse proxy without adding auth.

## 4. Database and backtesting storage

- `scripts/dashboard/workspace-database.mjs`: all queries are
  parameterised; migrations run inside `BEGIN IMMEDIATE` /
  `COMMIT` / `ROLLBACK` with an exclusive-create (`openSync(..., 'wx',
0o600)`) migration backup; the database directory is `0o700` and the
  database plus WAL/SHM/journal sidecars are `0o600` (verified live:
  `~/.local/share/PFO-OS/pfo-os.sqlite` is mode 600). Workspace payloads
  are schema-version-checked and fully validated before any write;
  optimistic concurrency uses `expectedUpdatedAt` (409 on conflict).
- `packages/backtesting/src/storage.ts` and `run-storage.ts`: artifact
  paths are derived only from validated SHA-256 digests
  (`sha256/xx/yy/<digest>.csv`); backup manifests pin every artifact to
  its digest and byte length and restore re-hashes every file; catalog
  and artifact trees must be absolute, outside the repository, and
  disjoint, with symlink-aware canonicalisation (`isWithin` /
  `canonicalizePath`). Restore validates `relativePath` against the
  digest-derived path before copying. No SQL injection surface: all
  dataset access is parameterised, and `loadDataset` re-parses the
  source CSV and compares digests and observation counts before serving.
- No `eval`, `new Function`, or `child_process` execution in product
  code (one `execFileSync`/`spawnSync` use exists only in the
  license-artifact inspector script).

## 5. Browser dashboard (`apps/dashboard/*.js`)

- Every `innerHTML` interpolation sampled escapes user-controlled
  strings with an `escapeHtml`/`escape` helper that covers `& < > " '`
  (defined in `app.js:143`, `financial-report.js:1`, and the workspace
  modules). Numbers go through `Intl.NumberFormat` or `toFixed`.
- The print path (`app.js:1977`, `printWindow.document.write`) writes
  HTML built by `renderFinancialReportHtml`, which escapes record
  fields the same way; the print window is same-origin with
  `opener = null`.
- No remote JavaScript or CSS is loaded; the deploy workflow fails the
  build if any `https?://...*.js|css` reference appears. The only
  `fetch()` calls target relative `./api/v1/...` loopback endpoints.
- Private (real-data) workspace features are gated by
  `isPrivateWorkspaceAllowed(hostname)` (`workspace-security.js`),
  which allows only `localhost`, `127.0.0.1`, `::1`.
- Household data lives in `localStorage` and the local SQLite file,
  unencrypted at rest beyond OS file permissions. That matches the
  local-first design; it is not a defect, but disk encryption and
  screen-lock hygiene are the only protections (see D-1).

## 6. Workflows and secrets

- All workflows declare minimal `permissions` (`contents: read`, plus
  `pull-requests: read` / `pages: write` / `id-token: write` only where
  needed). The new `stale-pr-detection.yml` follows the same pattern
  and performs no writes.
- `secret-scan.yml` runs gitleaks over full history on PRs, pushes to
  main, weekly, and on demand. A pattern grep over source for API
  keys, passwords, tokens, and private-key material found **no
  secrets** in the tree. No `.sqlite`, `.db`, or real-data files are
  tracked; `pfo.json` records `personalFinancialDataMustNotBeCommitted:
true` and repository visibility `public`.
- The stale "repository is private" documentation issue from the
  2026-10-10 exposure review appears resolved: no remaining claim of
  a private repository was found in `README.md`, `START_HERE.md`,
  `CONTRIBUTING.md`, `docs/`, or `.ai/`.

## 7. Findings

| ID     | Severity | Finding                                                                                                                                                                                                                                                                                                         | Evidence                                                                                                                                                                                                |
| ------ | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LOW-1  | Low      | `deploy-dashboard.yml` uses 5 unpinned actions (mutable tags) while every other workflow pins by commit SHA. A compromised tag could change what runs on the Pages deploy path.                                                                                                                                 | `.github/workflows/deploy-dashboard.yml:34,38,86,90,108` — `pnpm/action-setup@v6`, `actions/setup-node@v7`, `actions/configure-pages@v6`, `actions/upload-pages-artifact@v5`, `actions/deploy-pages@v5` |
| LOW-2  | Low      | CSP allows `style-src 'unsafe-inline'`. Required by the dashboard's inline styles, but it widens the style-injection surface if an escaping bug is ever introduced.                                                                                                                                             | `scripts/dashboard/serve.mjs` — `securityHeaders` CSP                                                                                                                                                   |
| LOW-3  | Low      | Prettier formatting drift: 391 files fail `prettier --check` on a clean checkout of main. Not a security issue; CI does not enforce `format:check`, so it is invisible until someone runs it. Recommend either running `prettier --write` once (separate commit) or dropping the check from the local workflow. | `prettier . --check` output, 2026-11-30                                                                                                                                                                 |
| INFO-1 | Info     | OSV audit covered 149/218 resolved packages (0 vulnerabilities). The remaining 69 are platform native binaries and pnpm internals, not individually checked; `pnpm audit` is blocked by the sandbox registry proxy (403). Re-run `pnpm audit --audit-level=high` in CI, where it already runs.                  | §2 above                                                                                                                                                                                                |
| INFO-2 | Info     | The loopback API has no authentication by design. Any local process can read/write the workspace database through it. Acceptable for a single-user local app; must be revisited before any LAN exposure, remote access, or multi-user use.                                                                      | §3 above; open decision D-1                                                                                                                                                                             |

**No critical or high findings. No critical fixes were made**, per the
mission scope (fix only critical defects, one small fix per defect).

## 8. Misleading or incomplete implementations

Checked and **none found**:

- No `TODO`, `FIXME`, `XXX`, `HACK`, `not implemented`, or stub markers
  in `packages/*/src`, `apps/dashboard/*.js`, `apps/cli/src`, or
  `scripts/dashboard/*.mjs` (one hit is a UI placeholder label, not a
  stub).
- No `Math.random` in financial/product code; IDs use `randomUUID`.
- No empty `catch` blocks swallowing errors in product code.
- No silent numeric fallbacks in the sampled calculators/analytics
  paths; validation failures throw `WorkspaceValidationError` /
  `RangeError` and fail closed.
- The "sample workspace" in the dashboard is explicitly labelled and
  gated off from private data by `isPrivateWorkspaceAllowed`.

## 9. Limitations and open decisions

- **L-1.** `pnpm audit` could not run in this environment (registry
  proxy 403 on the advisories bulk endpoint). Mitigated with the OSV
  querybatch check above; CI still runs `pnpm audit --audit-level=high`.
- **L-2.** `gh` is installed but not authenticated in this worktree,
  so the stale-PR script's live GitHub path was verified only up to its
  error handling (clean exit 2 with an actionable message) and through
  injected `--input` fixtures. The live path needs one CI run of
  `stale-pr-detection.yml` to confirm end to end.
- **L-3.** The full suite was run with Node v24.22.1, not the repo's
  pinned Node 22; the suite is green, but CI on Node 22 remains the
  authoritative check. Browser smoke tests (Playwright) were not run
  here; CI covers them.
- **L-4.** This audit is a static review plus the checks above. It is
  not a penetration test, and it did not review the full Git history
  for secrets (gitleaks in CI covers that on every PR and weekly).
- **D-1 (owner decision).** Confirm the loopback-no-auth threat model:
  the dashboard API trusts any local process. If Sekhar ever wants
  the dashboard reachable beyond this machine, an auth token (or
  equivalent) must be added first.
- **D-2 (owner decision).** LOW-1 pinning and LOW-3 formatting are
  left unfixed by design (outside the critical-fix scope); either can
  be a one-commit follow-up.
