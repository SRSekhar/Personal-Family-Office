# AI workforce runtime in the dashboard (Mission R closure, slice A)

The persistent workforce runtime and financial-context integration from
`packages/ai` (`workforce-runtime.ts`, `financial-context-integration.ts`)
are wired into the loopback dashboard server
(`scripts/dashboard/serve.mjs`) through
`scripts/dashboard/workforce-service.mjs`, and surfaced in the AI
workforce command centre and the AI command centre
(`apps/dashboard/workforce-command-centre.js`,
`apps/dashboard/ai-command-centre.js`).

## Persistence

- Tasks, results, approvals and the append-only audit log persist in
  the runtime's checksum-sealed JSON store file and survive a server
  restart. Default location: `workforce-runtime.json` beside the
  workspace SQLite database. Override with `PFO_WORKFORCE_STORE_PATH`
  (must be absolute; a relative value fails startup).
- A tampered, truncated or malformed store fails startup (eager
  initialisation in `startDashboardServer`) and is never silently
  reset. Inspect or restore the file before retrying.
- The financial context is never persisted. It is rebuilt per request
  from the actual saved workspace payload (SQLite workspace) with its
  provenance sidecar. With no saved workspace, context, workflow and
  handler-execution requests refuse with 409; nothing is invented.
- `pnpm dashboard:serve` builds `@pfo/ai` before starting, so the
  lazily imported dist the service needs is present.

## Routes (loopback only, operator gate applies when enabled)

All under `/api/v1/workforce/`:

| Route | Purpose |
| --- | --- |
| `GET status` | Runtime status, task counts, gate state |
| `GET agents` | 15 roles; which have a deterministic handler |
| `GET tasks?state=` / `POST tasks` | List / submit (idempotency key supported) |
| `GET tasks/:id` | One task with its approvals |
| `POST tasks/:id/run` | Claim and execute the real specialist handler |
| `POST tasks/run-next` | Execute the oldest claimable queued task |
| `POST tasks/:id/cancel` | Cancel a queued/running task |
| `POST tasks/:id/approvals` / `GET approvals?taskId=` | Record / list approvals |
| `GET results` | Completed tasks with handler results |
| `GET audit?limit=` | Append-only audit entries (bounded) |
| `GET context?maxAgeDays=` | Context summary + provenance from the saved payload |
| `GET workflows` / `GET workflows/:kind` | Deterministic financial workflows (no AI call) |

Unknown fields, unknown specialists/action classes and out-of-bound
values are rejected, never ignored. `maxRetries` is required and
explicit (0–5). The task store is bounded at 1,000 tasks; nothing is
pruned automatically.

## Safety gates

- Handlers are deterministic and local. No paid provider is called, no
  credential is accepted, no order is placed and no money moves.
- Only the nine specialists with a handler (`data-quality`,
  `portfolio`, `risk`, `planner`, `equity`, `mutual-fund`, `quant`,
  `reconciliation`, `chief-analyst`) can be submitted; the other six
  roles are registry-only.
- `write` tasks execute only with a recorded approval for the exact
  task and action class. `paid` and `trade` tasks can be submitted
  and carry a recorded approval, but execution is refused (403) while
  paid AI activation and live trading remain owner-gated off.
- Context freshness uses a disclosed `maxAgeDays` (default 7, bounded
  1–365); undated collections use the workspace save instant as their
  effective date when the payload carries no `exportedAt`.
