# Stale pull request detection — coordinator guide

## What it is

`scripts/maintenance/check-stale-prs.mjs` lists open pull requests for
`SRSekhar/Personal-Family-Office` and flags any that are older than a
threshold (default 30 days) or whose head commit has a failing check run
(`failure`, `cancelled`, `timed_out`, `action_required`). It is **read-only**:
it never opens, closes, comments on, or otherwise mutates any pull request.

The script landed in PR #468 (cycle 1). The scheduled workflow that runs
it, `.github/workflows/stale-pr-detection.yml`, was added in cycle 3:
the 2026-11-30 security audit (§6, L-2) described the workflow as already
existing, but no such file was in the repository — only the script and its
tests. The workflow now exists; its first scheduled run is the live-path
confirmation the audit asked for.

## How the coordinator runs it

### Scheduled (normal path)

The workflow runs weekly, Mondays 08:00 UTC, and on manual dispatch
(Actions → "Stale pull request detection" → Run workflow). Each run uploads
a `stale-prs-report` artifact (retention 30 days) containing:

- `stale-prs.json` — machine-readable report (counts, flagged PRs with age,
  reasons, failing check names, and the full open-PR list);
- `stale-prs.md` — the same summary as Markdown.

The run is informational: it does **not** fail when stale PRs are found
(no `--fail-on-stale`), so a stale queue never turns CI red. The
coordinator reads the artifact and triages from it.

### Locally (ad-hoc triage)

```sh
# Live, via the gh CLI (needs gh installed and authenticated):
node scripts/maintenance/check-stale-prs.mjs

# With a custom threshold, JSON + Markdown outputs:
node scripts/maintenance/check-stale-prs.mjs --stale-days 14 \
    --output stale-prs.json --summary stale-prs.md

# Offline, from a saved PR list (public API or gh):
curl -s "https://api.github.com/repos/SRSekhar/Personal-Family-Office/pulls?state=open&per_page=100" -o prs.json
node scripts/maintenance/check-stale-prs.mjs --input prs.json

# Exit 1 when anything is flagged (for a gating check, not the default):
node scripts/maintenance/check-stale-prs.mjs --fail-on-stale
```

Exit codes: `0` = report produced; `1` = stale/failing PRs found with
`--fail-on-stale`; `2` = usage error, unreadable input, or the GitHub API
could not be reached (the live path needs `gh`; the error message says so).

Options: `--repo owner/name` (default `SRSekhar/Personal-Family-Office`,
or `$GITHUB_REPOSITORY`), `--stale-days N` (default 30, non-negative
integer), `--input prs.json`, `--output report.json`,
`--summary report.md`, `--fail-on-stale`, `--help`.

## How flagging works

- **Stale:** `ageDays > stale-days`, where age is measured from `created_at`
  (whole days). A PR exactly at the threshold is not flagged.
- **Failing checks:** any completed check run on the head commit whose
  conclusion is in `failure`, `cancelled`, `timed_out`, `action_required`.
  Pending checks are reported, not flagged.
- **Unknown checks:** when check-run data cannot be read for a PR (for
  example `--input` JSON without check runs), the report says so
  explicitly (`checksUnknown`) instead of assuming pass or fail.

## Verification (cycle 3, 2026-11-30)

- Ran the script against the live open-PR list (0 open PRs): exit 0,
  "No stale or failing open pull requests."
- The script's own test suite (`scripts/maintenance/check-stale-prs.test.mjs`)
  is part of the repo test suite (vitest project `scripts/maintenance`).
- The workflow file pins its actions by commit SHA, matching the
  repository standard (`actions/checkout`, `actions/setup-node`,
  `actions/upload-artifact`). It declares only `contents: read` and
  performs no writes.
- The live scheduled path still needs its first run after merge to confirm
  end to end (the `gh` path inside Actions, and the artifact upload).

## Pushing the workflow file

`.github/workflows/stale-pr-detection.yml` is itself a workflow change, so
it is subject to the same block as F4: the Muse GitHub App cannot push it
(403, lacks the `workflows` permission). It is kept in its own commit on
the cycle-3 branch; see
`docs/architecture/F4-WORKFLOW-ACTION-PINNING-FINDINGS.md` for the two
routes (App permission grant vs. token route) and push the workflow commit
through a permitted route.
