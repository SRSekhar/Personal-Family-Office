# PFO OS — AI Contributor Start Here

This file is the entry point for AI agents and new contributors working in
this repository. It points at the canonical documents; it does not replace
them.

> **Repository visibility:** this GitHub repository is **public**. Never
> commit real personal financial data, statements, account identifiers,
> credentials, API keys, or private configuration. Synthetic fixtures only.
> Read [../SECURITY.md](../SECURITY.md) before contributing.

## Read in this order

1. [../START_HERE.md](../START_HERE.md) — project entry point, principles,
   licensing status.
2. [AI_CONTEXT.md](AI_CONTEXT.md) — project context.
3. [AI_CONTRACT.md](AI_CONTRACT.md) — mandatory contributor rules.
4. [PROJECT_STATE.md](PROJECT_STATE.md) — current status. **Read the top
   section first**; everything below it is dated history.
5. [CURRENT_SPRINT.md](CURRENT_SPRINT.md) — active work board (top section
   is current; below is history).
6. [HANDOFF.md](HANDOFF.md) — latest handoff and exact next actions (top
   section is current; below is history).
7. [BACKLOG.md](BACKLOG.md) — open items and owner decisions (top section
   is current; below is history).
8. [DECISIONS.md](DECISIONS.md) — executive decision records.
9. [../docs/mission9/shared-schema-decisions.md](../docs/mission9/shared-schema-decisions.md)
   — Mission 9 schema decisions S1–S12 (governing for workspace schema,
   corporate actions, account linking, import, transaction vocabulary).
10. [../docs/mission10/integrity-audit.md](../docs/mission10/integrity-audit.md)
    — Mission 10 integrity audit; merged-vs-queued workstream state is in
    PROJECT_STATE.md's top section.
11. [../ARCHITECTURE.md](../ARCHITECTURE.md) and
    [../CONTRIBUTING.md](../CONTRIBUTING.md) when relevant.

Trust code and tests over any document, including this one. If a document
contradicts the code, flag the mismatch; do not silently "fix" either side.

## Run and verify

Requirements: Node.js 22.x (`engines.node` in `package.json`) and the
pinned pnpm via Corepack.

```powershell
corepack enable
pnpm install
pnpm dashboard:serve   # loopback-only dashboard at http://127.0.0.1:4173/
```

Bootstrap / structure validation (PowerShell):

```powershell
pwsh ./scripts/build/Initialize-PFO.ps1            # initialize missing structure
pwsh ./scripts/build/Initialize-PFO.ps1 -Validate  # structure check
pwsh ./scripts/build/Initialize-PFO.ps1 -Doctor    # prerequisite check (fails on unmet)
```

See [../docs/governance/BOOTSTRAP.md](../docs/governance/BOOTSTRAP.md).

Verification gates (the same checks CI runs):

```powershell
pnpm build        # build packages + CLI
pnpm typecheck    # build + typecheck
pnpm lint         # eslint .
pnpm test         # build + prepare dashboard runtime + full Vitest suite
```

Run the full suite under the household timezone; CI runs in UTC and has
missed timezone-sensitive defects before:

```bash
TZ=Asia/Calcutta ./node_modules/.bin/vitest run
```

End-to-end journeys:

```bash
node scripts/dashboard/e2e-http-journey.mjs      # HTTP journey (runs locally)
node scripts/dashboard/e2e-product-journey.mjs   # browser journey (CI step 28)
```

The browser journey needs a real Chromium with loopback access to the
dashboard server; where that is unavailable locally, CI is the arbiter —
never weaken its assertions to make it pass.

## Non-negotiable boundaries

- Synthetic data only in this public repository.
- No live trading, broker orders, or money movement. Broker integrations
  are read-only and fixture-only until explicitly activated by the owner.
- No unlicensed market data for analysis or backtesting. NSE-sourced data
  is `restricted`; display permission never implies simulation eligibility.
- No invented market or financial facts (prices, balances, holdings,
  returns, costs, corporate-action economics, lot/tick rules). Missing or
  ambiguous information fails closed with an explicit unavailable state.
- Integer-paise INR accounting; sub-paise amounts are refused, never
  rounded silently (owner-confirmed rule, ruling 5B, 2026-12-19).
  Bonus shares are a zero-cost lot, total cost basis unchanged
  (owner-confirmed rule, ruling 2A, 2026-12-19); fractional bonus
  entitlements are refused, never rounded.
- Dashboard is loopback-only. AI is advisory only: it never executes,
  mutates records, or receives private financial data through a paid
  external provider without explicit owner approval.
- Never weaken validation, authentication, integrity checks, or backup
  verification to make a test pass.
