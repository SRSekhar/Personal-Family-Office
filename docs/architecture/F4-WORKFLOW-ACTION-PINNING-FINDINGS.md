# F4 — Workflow-action pinning findings (cycle 3, 2026-11-30)

Status: **Blocked — not merged.** No `.github/workflows/` change was attempted
from this workstream, and no push containing workflow changes was tried.

## What F4 is

`.github/workflows/deploy-dashboard.yml` references five GitHub Actions by
mutable major-version tags while every other workflow in the repository pins
actions by full commit SHA. A compromised or moved tag could change what runs
on the GitHub Pages deploy path. The 2026-11-30 security audit records this
as finding LOW-1 (`docs/security/2026-11-30-SECURITY-AUDIT.md` §7).

## Unpinned actions (verified 2026-11-30)

| File line | Reference                          | Resolved commit SHA (public GitHub API, 2026-11-30)             |
| --------- | ---------------------------------- | --------------------------------------------------------------- |
| 34        | `pnpm/action-setup@v6`             | `73e46992e05b19abd31f2f3c20e0e7370d762115` (annotated tag `v6`) |
| 38        | `actions/setup-node@v7`            | `949feb2413d6458794dcd2491c4babbbce0c15c1`                      |
| 86        | `actions/configure-pages@v6`       | `45bfe0192ca1faeb007ade9deae92b16b8254a0d`                      |
| 90        | `actions/upload-pages-artifact@v5` | `fc324d3547104276b827a68afc52ff2a11cc49c9`                      |
| 108       | `actions/deploy-pages@v5`          | `368f82528645a54fb793d4d04e342629a3f51346`                      |

Already pinned in the same file: `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1`
(`# v7.0.1`, line 32). A repository-wide grep confirms no other workflow
file references an action by tag — `deploy-dashboard.yml` is the only file
with this gap.

**Re-verify before applying:** tags can move. Whoever applies the pins must
re-resolve each tag to its commit SHA at apply time and confirm it still
matches the SHA above; do not apply a stale SHA blindly. Keep the `# vX.Y`
version comments beside the SHAs, as the other workflow files do.

## What blocks the fix

The Muse GitHub App token returns `403 Resource not accessible by
integration` when creating a Git tree containing `.github/workflows/`
changes, because the App installation lacks the `workflows` permission.
This was verified twice in earlier cycles and was **not** retried here —
retrying a known-permission failure cannot succeed and risks nothing but
noise. The failure is at tree creation, before any commit or push, so no
partial state exists.

## What is needed (exactly one of these)

1. **App permission grant (preferred, owner action).** In the GitHub App
   installation settings for this repository, grant the Muse GitHub App the
   `workflows` repository permission (read/write). After the grant, the
   normal App push path can create the tree and the pinning change can land
   like any other change.
2. **Token route (unverified — needs one owner-side trial).** Push the
   pinning change using a credential that can write workflow files. The
   documented repo automation token, `PFO_AUTOMATION_TOKEN`, is a
   fine-grained personal access token scoped to this repository with
   Contents / Pull requests / Issues read-write and Actions read-only
   (`docs/automation/autonomous-development.md`). That documented scope
   does **not** list a Workflows permission, and whether a Contents:RW
   token can push `.github/workflows/` changes was not verifiable from
   this environment. Do not assume the token route works: confirm it with
   one trial push of a workflow-only change (or a docs check) before
   relying on it.

## Scope warning for the coordinator

This cycle-3 branch also adds a **new** workflow file,
`.github/workflows/stale-pr-detection.yml` (stale-PR detection, read-only).
That file is itself a `.github/workflows/` change and is subject to the
same block. It is kept in its own commit on this branch so the coordinator
can push the non-workflow commits first and land the workflow file
separately once a permitted route exists. Do not push the workflow commit
through the Muse GitHub App expecting it to succeed.

## Verification performed (cycle 3, 2026-11-30)

- Read `.github/workflows/deploy-dashboard.yml` in full; listed all five
  unpinned `uses:` lines and the one pinned checkout.
- Grepped all `.github/workflows/*.yml` for tag-style `uses:` references;
  only `deploy-dashboard.yml` has any.
- Resolved each tag to its current commit SHA through the public GitHub
  API (`/repos/{owner}/{repo}/git/ref/tags/{tag}`; annotated tag resolved
  through its tag object).
- Read `docs/automation/autonomous-development.md` for the documented
  `PFO_AUTOMATION_TOKEN` scope; no Workflows permission is documented.
- Confirmed the 2026-11-30 security audit's LOW-1 matches this file and
  these five lines.
- Did **not** modify `deploy-dashboard.yml`, did **not** attempt any push
  containing workflow changes.
