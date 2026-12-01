#!/usr/bin/env bash
# Owner-side push route for workflow-file changes (F4).
#
# The Muse GitHub App cannot push `.github/workflows/` changes: its
# installation lacks the `workflows` permission, so tree creation
# fails with 403 before any commit exists. This script is the
# owner-controlled alternative: the OWNER runs it on their own
# machine, where git and `gh` already authenticate as the owner.
# It pushes a local branch (default: the current branch) and opens
# (or updates) a pull request for it.
#
# It never reads, prints, or stores any token. It uses the operator's
# own `gh` authentication and the repository's existing git remote.
# Run it only for branches whose purpose is landing workflow changes
# (or workflow changes plus their directly supporting docs); it
# refuses a branch whose diff against main contains no
# `.github/workflows/` file, so it cannot become a general push
# bypass.
#
# Usage:
#   scripts/ops/push-workflow-changes.sh [--branch <name>] [--base <branch>]
#
# Requirements: git, gh (authenticated as an account with write
# access to this repository). See
# docs/operations/f4-workflow-push-route.md for the full procedure,
# the manual fallback, and the exact minimum permission the App
# needs instead.
set -euo pipefail

BRANCH="$(git branch --show-current)"
BASE="main"

while [[ $# -gt 0 ]]; do
    case "$1" in
        --branch) BRANCH="$2"; shift 2 ;;
        --base) BASE="$2"; shift 2 ;;
        -h|--help)
            echo "Usage: $0 [--branch <name>] [--base <branch>]"
            exit 0
            ;;
        *) echo "Unknown argument: $1" >&2; exit 2 ;;
    esac
done

if [[ -z "$BRANCH" ]]; then
    echo "No branch checked out and none given with --branch." >&2
    exit 2
fi

if ! git rev-parse --verify --quiet "refs/heads/$BRANCH" >/dev/null; then
    echo "Branch '$BRANCH' does not exist locally." >&2
    exit 2
fi

if ! command -v gh >/dev/null 2>&1; then
    echo "gh is required. Install the GitHub CLI and run 'gh auth login' first." >&2
    exit 2
fi

if ! gh auth status >/dev/null 2>&1; then
    echo "gh is not authenticated. Run 'gh auth login' as the repository owner first." >&2
    exit 2
fi

if ! git diff --quiet; then
    echo "Working tree has uncommitted changes. Commit or stash them first." >&2
    exit 2
fi

WORKFLOW_FILES="$(git diff --name-only "$BASE...$BRANCH" -- '.github/workflows/')"
if [[ -z "$WORKFLOW_FILES" ]]; then
    echo "Branch '$BRANCH' changes no .github/workflows/ files; this script is only for workflow changes." >&2
    exit 2
fi

echo "Workflow files in this branch:"
echo "$WORKFLOW_FILES"
echo

git push --set-upstream origin "$BRANCH"

REPO="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
EXISTING_PR="$(gh pr list --repo "$REPO" --head "$BRANCH" --state open --json number --jq '.[0].number // empty')"
if [[ -n "$EXISTING_PR" ]]; then
    echo "Updated existing PR #$EXISTING_PR."
else
    gh pr create --repo "$REPO" --base "$BASE" --head "$BRANCH" \
        --title "Workflow changes from $BRANCH" \
        --body "Owner-side push of workflow-file changes (F4 route). The Muse GitHub App cannot push .github/workflows/ changes without the workflows permission; see docs/operations/f4-workflow-push-route.md."
fi
