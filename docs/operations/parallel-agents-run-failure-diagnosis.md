# Parallel-agents hourly runs 140–145 — failure diagnosis (Mission 6, 2026-11-30)

Status: **Root cause narrowed to the Claude Code CLI startup/auth step; the exact
error text is only visible in the job logs, which require admin rights.**
Two in-repo fixes are implemented on branch `mission/m6-integration` (local
only — workflow files need the owner-side push route, see below). This is
**not** a recent regression: the workflow has never succeeded once.

## The incident

- Workflow `PFO Parallel Engineering Agents` (`.github/workflows/parallel-agents.yml`,
  dispatched hourly by `parallel-agent-scheduler.yml`, cron `7 * * * *`, plus
  on pushes to `main` that touch the workflow files).
- **All 145 runs of this workflow have conclusion `failure` (0 successes,
  3 cancelled), from run #1 (2026-10-25) through run #145
  (2026-11-30T07:53:34Z).** Runs 140–144 are simply the five most recent
  before this investigation, not the start of the failure.
- No `agent/pfo-hourly-*` branch has ever existed on the remote
  (`git ls-remote --heads origin 'agent/pfo-hourly-*'` returns nothing), and
  no agent PR was ever published — no agent session has ever completed.

## Step-level evidence (public GitHub Actions API, 2026-11-30)

Run #144 (id `46346931532`, head `7773c296`, created 2026-11-30T03:25:02Z):

| Job                                 | Result    | Timing                      |
| ----------------------------------- | --------- | --------------------------- |
| Check agent credentials (preflight) | `success` | 03:25:05–03:25:07Z (~2 s)   |
| Calculator Agent                    | `failure` | 03:25:09–03:26:53Z (~104 s) |
| Dashboard Agent                     | `failure` | 03:25:09–03:27:40Z (~151 s) |
| Reports & Data Integrity Agent      | `failure` | 03:25:09–03:26:38Z (~89 s)  |

In every agent job: step 2 Checkout `success`, step 3 **"Run isolated
engineering agent" `failure`**, step 4 Publish `skipped`. The scheduler that
dispatched it (scheduler run #137, id `46346922269`) completed `success`, and
the worker started ~5 s after the dispatch — dispatch is healthy. The same
step pattern holds for run #145 (id `46377221060`, 2026-11-30T07:53:34Z).

Reading: preflight passes, so the required secrets are **present**
(non-empty). The failure is fast (~90–150 s across all three matrix jobs in
parallel) and lands in the single `anthropics/claude-code-action` step — that
window covers Bun install, the action's prepare checks, Claude Code CLI
install, and the first CLI API call. It is far too fast for an agent to have
done real work and failed on a task (35 max turns of real work takes many
minutes), and no branch was ever created, so the agent session never got
going. The failure is in action/CLI startup, not in agent reasoning.

## Hypotheses checked against the action source — and refuted

Each of these was verified by reading `anthropics/claude-code-action`
v1.0.290 (the pinned SHA `4411a9e9…`) source, not assumed:

1. **`allowed_bots: "github-actions"` does NOT reject the dispatcher.**
   `src/github/validation/actor.ts` `isAllowedBot()` strips a trailing
   `[bot]` from both the allow-list entries and the actor before comparing,
   so `github-actions` matches actor `github-actions[bot]`. The workflow's
   own comment names the actor correctly. **Refuted.**
2. **Write-permission check does not apply.** `src/entrypoints/run.ts`
   runs `checkWritePermissions` only for entity contexts (issue/PR/comment)
   or `workflow_run` events; `workflow_dispatch` is neither, so the check is
   skipped. Even if it ran, `src/github/validation/permissions.ts`
   auto-passes any actor ending in `[bot]`. **Refuted.**
3. **OIDC / `id-token: write` is not required.** `src/github/token.ts`
   `setupGitHubToken()` uses the provided `github_token` input when set and
   skips the OIDC exchange entirely; the workflow passes
   `github_token: ${{ github.token }}`. **Refuted.**
4. **Mixed credentials are not rejected.** `base-action/src/validate-env.ts`
   only requires at least one of `ANTHROPIC_API_KEY` /
   `CLAUDE_CODE_OAUTH_TOKEN`; it does not error when both are set. The
   workflow also already gates each credential input by the preflight's
   selected `auth_mode`, so no mixing occurs in the first place. **Refuted.**
5. **Fork refusal does not apply** (not a fork event). **Refuted.**
6. **The 1.0.284 → 1.0.290 action bump (#466, 2026-11-30) is not the
   trigger.** Runs 140–143 failed on the 1.0.284 head, and runs 1–139 failed
   on earlier versions. **Refuted.**

## Remaining cause class (most probable, not directly provable from outside)

With dispatch, preflight, checkout, and every actor/permission/OIDC/env gate
eliminated, the failure sits in the Claude Code CLI run itself — i.e. one of:

- **(a)** the `CLAUDE_CODE_OAUTH_TOKEN` is expired/revoked (subscription
  setup-tokens expire; preflight checks only that it is non-empty);
- **(b)** the `HCNSEC_API_KEY` is invalid/expired, the gateway
  `https://api.hcnsec.cn` is unreachable, or the configured model
  (`vars.PFO_GATEWAY_MODEL`, default `kimi-k3`) no longer exists on it;
- **(c)** the CLI install itself fails (`curl https://claude.ai/install.sh`,
  retried 3× by the action) — least likely, since it would have to fail
  145 times in a row.

The exact error is **unobservable from this environment**: downloading job
logs returns `403 "Must have admin rights to Repository"` through the public
API (verified 2026-11-30; the earlier `rate limit exceeded` responses were
the shared-egress-IP limit masking the same endpoint). The owner must read
the "Run isolated engineering agent" step log in the GitHub UI for run #145
(id `46377221060`) or the next run and look for the first error line — expect
an auth error (`401`, `invalid_api_key`, `OAuth token expired/invalid`, or a
gateway `model not found`).

## Fixes implemented in-repo (branch `mission/m6-integration`, local only)

Workflow files cannot be pushed via the Muse GitHub App (403, lacks the
`workflows` permission — the F4 block, see
`docs/architecture/F4-WORKFLOW-ACTION-PINNING-FINDINGS.md`). These changes
are committed locally; the coordinator handles the owner-side push route
(App permission grant, or a trial push via the repo automation token).

1. **Node.js + pnpm setup in both agent workflows** (the secondary, certain
   defect). Neither `parallel-agents.yml` nor `autonomous-development.yml`
   installed Node or pnpm, but both instruct the agent to run `pnpm`
   commands — `ubuntu-latest` runners do not preinstall pnpm, so every
   agent `pnpm install` / `pnpm test` would fail with `pnpm: command not
found` even after auth is fixed. Added `pnpm/action-setup` v6.0.10 +
   `actions/setup-node` v7.1.0 (Node 22, `cache: pnpm`), same SHAs and
   versions as `ci.yml`, between checkout and the agent step; the agent
   prompt now tells the agent the toolchain is preinstalled and to run
   `pnpm install --frozen-lockfile` before testing.
2. **Diagnostic-only gateway probe in the `parallel-agents.yml` preflight**
   (hcnsec mode only). Preflight previously validated only that secrets are
   non-empty, so a dead credential burned three agent jobs per hour. The new
   step does a `GET https://api.hcnsec.cn/v1/models` with the gateway key
   (max 20 s), records **only** the HTTP status and whether the configured
   model id appears in the list, deletes the response body, never prints the
   credential, and **never fails the job** (`set +e`, `exit 0`). 401/403
   points at the credential, 000/timeout at reachability, 200 + listed means
   the gateway path is healthy and the failure lies elsewhere; 404 is
   explicitly inconclusive (an Anthropic-shaped gateway has no
   `/v1/models`). No probe is added for claude mode: validating an OAuth
   token would need a real Messages API call (spend + a model choice), so
   that stays an owner check (below). Dry-run of the probe script with a
   dummy key: exit 0, summary written; a direct unauthenticated request to
   the endpoint returns 401, confirming the endpoint exists and the probe
   shape is meaningful. (Note: in the sandbox the probe's own curl once
   returned 000 on a slow egress path while a direct curl returned 401 —
   the step records 000 and stays green, as designed.)

Not changed: `allowed_bots`, permissions, the action pin (1.0.290), the
preflight readiness logic, or any secret handling. No `continue-on-error`,
no timeout loosening, no failure hiding.

## Owner actions (in order)

1. Open run #145 (or the next run) in the GitHub UI → any agent job →
   "Run isolated engineering agent" step → copy the first error line. That
   line decides between (a)/(b)/(c) above.
2. If auth-mode is `claude`: re-issue the Claude Code OAuth token
   (`claude setup-token`) and update the `CLAUDE_CODE_OAUTH_TOKEN` secret.
   If `hcnsec`: check the `HCNSEC_API_KEY` secret is current, the gateway
   is up, and the model in `vars.PFO_GATEWAY_MODEL` (default `kimi-k3`)
   still exists on the gateway.
3. Push the `mission/m6-integration` workflow changes via the owner-side
   route (App `workflows` permission grant preferred, else automation-token
   trial), then watch one hourly run: preflight green + probe line in the
   summary + agent jobs past the 3-minute mark is the first healthy signal.
   A fully healthy run ends with agent branches / PRs, which have never
   happened — the first published `agent/pfo-hourly-*` branch is the
   acceptance signal.
4. If the next run still fails at the agent step after auth is confirmed
   good, the log line from step 1 is the new evidence — do not re-run blind.

## Mission 7 addendum (2026-12-01, Agent 10)

- **The Mission 6 workflow fixes never reached `main`.** Commit
  `8df884fc` (Node/pnpm setup + gateway probe) lived only on local
  branch `mission/m6-integration`, based on `9ecb0d4f`; the Mission 6
  batch integration did not carry those workflow-file changes
  forward, and `main` at `5a008a48` still has neither the setup
  steps nor the probe. The same two workflow changes are re-applied
  on branch `m7/security-ops`, together with the F4 action pinning
  for `deploy-dashboard.yml` (five SHAs re-resolved 2026-12-01 via
  `git ls-remote`, matching the F4 findings document).
- **No hourly run has succeeded since #145.** `git ls-remote origin
  'refs/heads/agent/pfo-hourly-*'` returns nothing on 2026-12-01:
  no agent branch has ever been published. The public REST API was
  rate-limited during this session, so the latest run numbers past
  #145 were not re-checked from the API; the branch check above is
  the evidence that no run has completed successfully.
- **Landing route.** Workflow files still cannot go through the
  Muse GitHub App (403, no `workflows` permission). The owner-side
  route is now scripted (`scripts/ops/push-workflow-changes.sh`,
  uses the owner's own `gh` auth, stores no token) and documented
  with the manual fallback and the exact minimum permission at
  `docs/operations/f4-workflow-push-route.md`. The F4 fix is **not**
  operational until the owner pushes the workflow changes via that
  route or grants the App the `workflows` permission.
- Owner actions 1–2 from above (read the agent-step log; check the
  credential for the active auth mode) are unchanged and still
  required: the workflow fixes remove a certain secondary defect
  and add diagnostics, they do not fix a dead credential.

## Related notes

- The scheduler itself is healthy: its runs complete `success` (e.g. #138
  at 2026-11-30T07:53:28Z dispatching worker #145 at 07:53:34Z). Irregular
  worker-run spacing is explained by the scheduler also firing on pushes to
  `main` that touch the workflow files (scheduler runs #136/#137 are
  push-triggered after the #464/#466 dependabot bumps).
- The `autonomous-development.yml` manual-fallback workflow shares the
  no-Node/pnpm gap and got the same setup steps; it has no gateway probe
  (manual runs get the same diagnosis from this document).
- `docs/operations/fire-planner-smoke-flakiness.md` records the same
  logs-are-403 limitation for CI logs.


## 2026-12-27 update — parallel agent recovery

The 2026-12-27 live investigation supersedes the 2026-11-30 diagnosis above.

### Verified current failure signature
- Main commit `7889c953` includes PR #602, which added a read-only model-catalogue preflight and prevented blind matrix launches.
- Worker run #222 (`52072133021`) proves scheduler dispatch, checkout, Node 22 and pnpm setup all succeeded. Each of the three Claude action invocations initialized Claude Code with model `kimi-k3`, then ended with `is_error: true`, one turn, empty `modelUsage`, and zero recorded cost. No agent branch or PR was published.
- The new preflight run #223 completed without launching agents. Its model readiness gate reported false; the exact model catalogue result remains visible in the Actions run summary, not in the normal job log.

### Most likely action/gateway incompatibility
Upstream Claude Code Action reports document a gateway-specific failure when its SDK sets `CLAUDE_CODE_ENTRYPOINT=claude-code-github-action` and/or `CLAUDE_CODE_ACTION=1`. The documented workaround is to invoke the CLI through a wrapper that unsets both markers. This is a strong match for the observed zero-usage failure signature, but is not considered confirmed until a post-fix canary completes. References: https://github.com/anthropics/claude-code-action/issues/1901 and https://github.com/anthropics/claude-code-action/issues/2047.

### Recovery changes proposed in PR #603
- Install the standalone Claude Code CLI for HCNSEC runs and invoke it through a wrapper that removes only the two action markers. OAuth runs continue using the action's normal executable.
- Disable the action's optional inline-comment classifier, which is not needed for these agent jobs and can use the direct Anthropic API path rather than the configured gateway.
- Keep full action output disabled. Add a post-run summary that emits only result metadata (error category/status, turns, duration, cost and model usage), never conversation content or raw output.
- Fetch up to 1,000 model-catalogue entries and parse common OpenAI/New-API catalogue shapes before allowing a gateway worker to start.
- Run the matrix serially with fail-fast enabled: if the first canary fails, the remaining two agents are cancelled; if it succeeds, the rest continue sequentially.
- Apply the same gateway preflight, wrapper and sanitized diagnostics to the manual autonomous-development workflow.

### Safety
The gateway probe is a read-only GET and does not submit inference. No secret, repository variable, billing setting, provider activation, financial data or live financial operation is changed. A successful canary is still required before claiming the agent system is restored.


## 2026-12-27 follow-up — expose safe catalogue diagnostics

After PR #603 merged as `e018ff65`, the scheduler completed run #218 and dispatched worker run #227. Credential selection and the read-only gateway probe completed successfully as a job, but the model-readiness output remained false and the matrix worker was skipped. No inference request was submitted.

The preflight previously wrote its model catalogue details only to `GITHUB_STEP_SUMMARY`, which was not available through the connected Actions log reader. PR #604 therefore mirrors only non-secret diagnostics to both the step summary and job log: HTTP status, curl exit, catalogue parse state, configured-model match, and up to 50 model IDs. The parser also handles root arrays and nested OpenAI/New-API response shapes. It never prints the response body or credential.

The live catalogue returned HTTP 200 and confirmed that the configured `kimi-k3` ID is no longer available to this key. It returned `Qwen3.8-27B` as an exact chat-model ID. The HCNSEC public model matrix classifies Qwen3.8-27B as free-tier. The workflow therefore maps only the legacy `kimi-k3` value to `Qwen3.8-27B`; any different explicit repository override is preserved. This does not activate a subscription or paid model.


## 2026-12-27 follow-up — model initialized, tool permissions remain

After PR #605 merged, worker run #229 initialized the configured `Qwen3.8-27B` model successfully through the HCNSEC gateway. The Claude Code wrapper also launched. The run then ended with `error_max_turns` after 378,610 ms and 36 reported turns, with 11 permission denials; no agent PR was published. The CLI result reported `total_cost_usd=0.6259488`. This is the CLI's reported estimate, not proof of an amount billed by HCNSEC; do not infer actual charges or free-credit deductions from that field alone.

The remaining blocker is therefore agent tool authorization/execution, not missing credentials, an absent model ID, or failure to initialize the CLI. PR #606 adds sanitized tool-use counts, denied tool names when present in the result payload, and permission-denial count to the job log and summary. It deliberately does not enable `bypassPermissions` or broaden shell access before the denied tools are identified.


## 2026-12-27 final diagnosis — Muse GitHub App installation authorization

The latest owner-provided write-probe result is HTTP 403. This is an installation-permission failure, not an agent workflow permission or model failure. The in-repo workflows cannot grant permissions to an external GitHub App installation, and changing workflow YAML cannot repair this response.

### Required maintainer action

For the Muse GitHub App installation:
1. Open GitHub **Settings → Applications → Installed GitHub Apps** (for an organization-owned installation, use the organization settings instead).
2. Select the Muse app and open **Configure**.
3. Confirm `SRSekhar/Personal-Family-Office` is included in repository access.
4. Grant only these repository permissions:
   - **Contents: Read and write**
   - **Pull requests: Read and write**
5. Save/approve the permission update and reinstall/authorize if GitHub prompts for it.

### Acceptance sequence after the grant

1. Repeat the same write probe; require HTTP success rather than 403.
2. Verify creation of a disposable branch at the exact current main tip.
3. Verify opening a draft PR from that branch; close the test PR and remove the test branch after evidence is captured.
4. Run the Calculator-only canary; inspect run #237 diagnostics in the GitHub Actions UI as the connected interface cannot retrieve them.
5. Require one agent-produced commit, focused tests passing, and a published PR before re-enabling parallel agents or any scheduled execution.

Do not widen workflow-level permissions, enable `bypassPermissions`, rotate model credentials, or change the gateway to address this installation-level 403. The hourly cron declaration currently has a job condition that excludes `schedule` events; retain that fail-closed behavior until the acceptance sequence succeeds.
