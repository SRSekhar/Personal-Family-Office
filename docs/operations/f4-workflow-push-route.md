# F4 — workflow-file push route (Mission 7, 2026-12-01; updated Mission 8, 2026-12-01; updated Mission 8.1, 2026-12-01)

Status: **Workflow changes ready as patch `m8.1-workflows.patch`
(177 lines, 4 files, base main `5499134a`); landing them still
needs the owner-side route — the permission probe was re-run in
Mission 8.1 and failed again with the same 403 (see below).**
Nothing in this document claims the F4 fix is operational: no
workflow file has reached `main` through this route yet, and no
hourly run has succeeded.

## What F4 is

Two separate problems share the label:

1. **The push block.** The Muse GitHub App cannot create a Git tree
   containing `.github/workflows/` changes: the App installation
   lacks the `workflows` permission, so tree creation fails with
   `403 Resource not accessible by integration` before any commit
   exists. Verified in Missions 7 and 8, and re-verified in Mission
   8.1 (2026-12-01): a probe push of a one-line comment to
   `.github/workflows/ci.yml` on scratch branch `m8.1/perm-probe`
   via the App's `github push-files` route failed with exactly
   `failed to create tree: POST
   https://api.github.com/repos/SRSekhar/Personal-Family-Office/git/trees:
   403 Resource not accessible by integration`. The probe was
   attempted once, with the owner's approval of the push; it was
   not retried. No remote probe branch was created (tree creation
   fails before any commit exists); the local probe branch was
   deleted.
2. **The pinning gap (LOW-1).** `.github/workflows/deploy-dashboard.yml`
   referenced five actions by mutable major-version tags while every
   other workflow pins by full commit SHA. A compromised or moved tag
   could change what runs on the GitHub Pages deploy path. Fixed
   in-repo on this branch (see below); the fix is subject to the
   same push block.

## What is ready in the Mission 8.1 patch (`m8.1-workflows.patch`)

The patch contains only the four workflow files below (177 lines,
+94/−6 vs main `5499134a`). The `e2e-product-journey.mjs`
networkidle fix and this route document are already on main via
PR #506 and are therefore NOT in the patch — the Mission 8 patch
(`m8-workflows.patch`, 383 lines, base `6f36572c`) no longer applies
cleanly for that reason. One change is new in Mission 8.1: the
`deploy` job in `deploy-dashboard.yml` is now gated on
`github.ref == 'refs/heads/main'` as well as non-PR, so a manual
`workflow_dispatch` run from an unapproved branch cannot deploy to
production.

- **Playwright E2E wiring in `ci.yml`:** two steps appended after
  the backtesting-backup browser smoke — "Verify the product
  journey over HTTP (no browser required)"
  (`node scripts/dashboard/e2e-http-journey.mjs`) and "Verify the
  product journey in a real browser"
  (`node scripts/dashboard/e2e-product-journey.mjs`). Main's
  `ci.yml` already contains the Playwright install and the three
  browser-smoke steps; only the journey wiring was missing.
- **Journey script fix (already on main, NOT in this patch):** the
  `networkidle` fix in `e2e-product-journey.mjs` (all 12 navigations
  `networkidle` → `load`) landed via PR #506. The `ci.yml` journey
  wiring in this patch is FINAL as of Mission 8.1: Agent S2's audit
  spec was incorporated — the two journey steps (HTTP + real browser,
  Mission 8 baseline) plus a failure-only `upload-artifact` step
  (`product-journey-evidence`, `/tmp/pfo-e2e-journey-*`, SHA-pinned
  `actions/upload-artifact` v7.0.2, the same pin already used twice
  in main's `ci.yml`). The journey script itself now keeps its temp
  directory on failure (S2's fix, on main via the Mission 8.1 PR),
  so the artifact has content. `ci.yml` is +13 in the final patch.
- **Hourly-agent workflow fixes** (re-applied from Mission 6
  commit `8df884fc`, which lived only on local branch
  `mission/m6-integration` and never reached `main`):
  Node.js 22 + pnpm 11.25.0 setup in the agent jobs of
  `parallel-agents.yml` and `autonomous-development.yml`
  (ubuntu-latest has no pnpm, so every agent `pnpm` command would
  fail even after auth is fixed), plus the diagnostic-only
  hcnsec gateway probe in the `parallel-agents.yml` preflight
  (records only the HTTP status and whether the configured model
  is listed; never prints the credential or any response body;
  never fails the job).
- **Action pinning** in `deploy-dashboard.yml`: all five
  references now pin by full commit SHA, with the `# vX` version
  comments kept beside them. SHAs were re-resolved on 2026-12-01
  via `git ls-remote` (the public REST API was rate-limited at
  the time) and match the F4 findings document exactly:

    | Reference                          | SHA                                                                      |
    | ---------------------------------- | ------------------------------------------------------------------------ |
    | `pnpm/action-setup@v6`             | `73e46992e05b19abd31f2f3c20e0e7370d762115` (annotated tag, dereferenced) |
    | `actions/setup-node@v7`            | `949feb2413d6458794dcd2491c4babbbce0c15c1`                               |
    | `actions/configure-pages@v6`       | `45bfe0192ca1faeb007ade9deae92b16b8254a0d`                               |
    | `actions/upload-pages-artifact@v5` | `fc324d3547104276b827a68afc52ff2a11cc49c9`                               |
    | `actions/deploy-pages@v5`          | `368f82528645a54fb793d4d04e342629a3f51346`                               |

    A repository-wide grep confirms no workflow file references an
    action by tag anymore.

## Exact minimum permission required from the owner

Exactly one of these closes F4:

1. **App permission grant (preferred).** In the GitHub App
   installation settings for this repository, grant the Muse
   GitHub App the **`workflows` repository permission
   (read/write)**. After the grant, the normal App push path can
   create the tree and workflow changes land like any other
   change. No other permission is needed for this.
2. **Owner-side push (available now).** The owner pushes the
   branch containing the workflow changes from their own machine,
   using their own GitHub account with write access. See
   "Owner-side route" below. No token is stored anywhere for this.

### What does NOT close F4

- The documented repo automation token `PFO_AUTOMATION_TOKEN`
  (fine-grained PAT, Contents / Pull requests / Issues
  read-write, Actions read-only) does **not** list a Workflows
  permission, and whether a Contents-RW token can push
  `.github/workflows/` changes was not verifiable from this
  environment. Do not assume it works: confirm it with one trial
  push of a workflow-only change before relying on it. For a
  fine-grained PAT the expected minimum is Contents read/write
  **plus** Workflows read/write; that scope statement is the
  documented GitHub requirement for modifying workflow files,
  not a verified fact about this token.
- Retrying the App push without the grant cannot succeed.

## Owner-side route

### Getting the branch onto the owner's machine (patch handoff)

The workflow changes exist only in the agent sandbox as a patch
file; the owner cannot fetch a branch directly, and the Muse
GitHub App cannot push workflow files (that is the F4 block
itself). The patch is `m8.1-workflows.patch` (177 lines, produced
with `git diff` against main `5499134a`; it is a plain unified
diff, so apply it with `git apply`, not `git am`). The owner
applies it on their own machine:

```sh
git fetch origin
git checkout -b m8.1/workflows origin/main
git apply --check m8.1-workflows.patch   # must print nothing (clean)
git apply m8.1-workflows.patch
git status --short   # expect exactly the 4 .github/workflows/ files modified
git diff --stat      # expect 4 files, +94/−6
```

### Validation (after applying, before pushing)

```sh
# All four workflow files must parse as YAML:
python3 -c "import yaml; [yaml.safe_load(open(f)) for f in ['.github/workflows/ci.yml','.github/workflows/deploy-dashboard.yml','.github/workflows/parallel-agents.yml','.github/workflows/autonomous-development.yml']]; print('YAML OK')"
# Every action reference must be SHA-pinned — this must print nothing:
grep -h "uses:" .github/workflows/*.yml | grep -vE "@[0-9a-f]{40}"
# The journey steps must be present in ci.yml:
grep -n "product journey" .github/workflows/ci.yml
```

If `git apply --check` reports a failure, main has drifted from
`5499134a` — stop and ask for a rebased patch instead of
resolving workflow files by hand. Once the patch applies cleanly,
commit it and push with the script below or the manual fallback.

```sh
git add .github/workflows
git commit -m "Mission 8.1: workflow integration (CI journey wiring, F4 pinning, hourly fixes, deploy main-branch gate)"
```

### Scripted

```sh
scripts/ops/push-workflow-changes.sh [--branch <name>] [--base <branch>]
```

The script uses the operator's own `gh` authentication and the
repository's existing git remote. It refuses to run when `gh` is
not authenticated, when the tree is dirty, or when the branch
changes no `.github/workflows/` file. It never reads, prints, or
stores any token. Verified 2026-12-01 in the sandbox: with `gh`
unauthenticated it exits 2 with the login instruction before any
push attempt.

### Manual fallback (no script)

1. On the owner's machine, with a checkout of this repository
   and `gh` authenticated as the owner:
   `git fetch origin` and check out the branch holding the
   workflow changes.
2. `git push --set-upstream origin <branch>`.
3. `gh pr create --base main --head <branch>` (or open the PR
   in the GitHub UI).
4. Wait for CI + Secret Scan on the PR head, then merge once
   green, exactly like any other PR.

## What happens after the workflow changes land

1. Watch one hourly run: preflight green + the gateway-probe
   line in the job summary + agent jobs past the 3-minute mark
   is the first healthy signal.
2. The first published `agent/pfo-hourly-*` branch is the
   acceptance signal that the hourly runs work. As of
   2026-12-01, `git ls-remote origin 'refs/heads/agent/pfo-hourly-*'`
   returns nothing: **no hourly run has ever published a branch**,
   and runs 1–145 all failed (see
   `docs/operations/parallel-agents-run-failure-diagnosis.md`).
   The workflow fixes on this branch address the certain
   secondary defect (no Node/pnpm) and add gateway diagnostics;
   the remaining cause class is credential health (expired
   Claude OAuth token, bad gateway key, down gateway, retired
   model), which only the owner can check — the exact error is
   in the admin-only job logs.
3. If the next run still fails at the agent step after the
   workflow changes land and credentials are confirmed good,
   read the "Run isolated engineering agent" step log in the
   GitHub UI and treat its first error line as the new evidence.
   Do not re-run blind.

## Owner-controlled dispatch (already available)

The hourly runs do not depend on this push route to _run_: the
scheduler (`.github/workflows/parallel-agent-scheduler.yml`,
cron `7 * * * *`) dispatches the worker with `gh workflow run
parallel-agents.yml --ref main`, and both workflows accept
`workflow_dispatch` from the GitHub UI. Dispatching is healthy
(the scheduler's runs complete `success`); the failure is inside
the worker's agent step. Dispatching a run while the credentials
are dead only burns three failing agent jobs — fix credentials
first (diagnosis doc, owner actions 1–2).
