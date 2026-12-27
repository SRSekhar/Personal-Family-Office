# PFO OS

**Personal Family Office Operating System** — an early-stage project exploring an engineering-first, AI-assisted way to manage personal and family finances.

> **Status:** active development (Mission 10 workstreams A–J, maximum-execution next wave and gap waves S/T/U merged, PR #542–#566, main `0e6dfab6`). This repository is not yet a production-ready financial application. Roadmap items are plans, not shipped capabilities; see `.ai/PROJECT_STATE.md` for current state.

## Product direction

PFO OS aims to help individuals and families maintain structured financial records, run deterministic calculations, track goals, analyze portfolios, generate repeatable reports, and use AI to explain—not replace—validated analysis.

## Engineering principles

- Clean Architecture and domain-driven design.
- Deterministic, testable financial calculations separated from AI interpretation.
- Data ownership, exportability, and explainability.
- No invented market data, holdings, or balances.
- Security and privacy by design.

## Current repository

The TypeScript monorepo contains deterministic financial models/calculators, a local-first browser dashboard, investment ledger and FIFO portfolio analysis, a cash ledger with statement reconciliation, portfolio XIRR, allocation targets/drift, an offline HTML report renderer, and a local report CLI. These are early development capabilities, not a production-ready financial application. The loopback dashboard preview supports validated local SQLite persistence; cloud persistence, automatic synchronization, multi-user hosted services, market-data ingestion, AI integrations, and paid product capabilities remain incomplete.

```text
apps/       Local report CLI and static browser dashboard
packages/   Reusable TypeScript packages
docs/       Product, architecture, governance, and security documentation
scripts/    Development and repository automation
.ai/        Project context and engineering handoff
```

## Development setup

Requirements: Node.js 22.x and pnpm 11.25.0, matching the current package metadata.

```powershell
corepack enable
pnpm install
pnpm test
pnpm lint
```

Use the root commands below for the current CI-aligned build, typecheck, lint, and test gates. The CLI and dashboard remain early-stage and require review before production financial use.

## Local dashboard preview

Run the static dashboard on your own machine without GitHub Pages:

```powershell
pnpm dashboard:serve
```

Open `http://127.0.0.1:4173/` in your browser. To choose a different port, set `$env:PFO_DASHBOARD_PORT = "4174"` before running the command. The server binds only to loopback and does not expose a public network listener.

The local preview includes an opt-in SQLite persistence API. In the dashboard, switch to **Use my data**, then use **Save private workspace to SQLite** to persist one validated schema-v16 snapshot: 33 required collections (financial records, goals, cash-flow entries, budgets, historical snapshots, investment accounts, instruments, transactions, valuations, cash accounts, cash movements, cash transfers, cash statements, allocation/concentration/exposure policy versions and classifications, flow-adjusted drawdown snapshots and calendars, statement evidence, family members, institutions, accounts, manual holdings, liabilities, ledger import templates, pending-review queue, reconciliation history, investment corporate actions, account links, ledger correction proposals, reconciliation findings, and investment ledger import outcomes) plus optional collections for import sessions, reconciliation runs, account connections, sync history, and dashboard import history. **Restore from SQLite** runs the normal backup preview, confirmation, validation, and transactional restore flow; restoring a complete schema-v16 backup file writes the workspace, family-wealth record (including liabilities), and account-links record atomically on the server after preserving a verified pre-restore backup. Export self-validates with the restore validator, and anything excluded from a backup is disclosed in the file itself. Saving can be explicit or opt-in automatic: enable **Automatic SQLite saves** only after a successful initial snapshot. The database file is not encrypted; secure the device and maintain separate backups. On POSIX systems, database and SQLite sidecar files are restricted to owner-only permissions. On Windows, protect the file through the current user's profile ACL.

By default, the database file is stored outside the repository at `%LOCALAPPDATA%\\PFO-OS\\pfo-os.sqlite` on Windows or `~/.local/share/PFO-OS/pfo-os.sqlite` on Linux/macOS. Set `$env:PFO_DATABASE_PATH = "D:\\PrivateData\\pfo-os.sqlite"` before starting the server to choose another path. Database files are not encrypted by this feature: protect the device and filesystem, keep the file out of source control, and maintain separate secure backups. This local API is not a cloud database or multi-user service.

This is a local development preview, not a production hosting service. Publishing the hosted GitHub Pages demo still requires the one-time repository setting **Settings → Pages → Source: GitHub Actions**. The hosted dashboard is sample-only on every non-loopback hostname: private-workspace entry and backup imports are blocked because a hosted origin is not the trusted local workspace. Personal records are available only from `localhost`/`127.0.0.1`/IPv6 loopback; use the loopback-only preview for household records.

The dashboard supports local asset/liability records, saved financial goals, cash-flow planning, historical snapshots, family setup, and investment portfolio workflows.

**Ledger import.** The Ledger import workspace imports ledger CSV, ledger JSON, broker statement CSV, or broker statement spreadsheet (`.xlsx`, first sheet with the header in row 1; both statement formats mapped through a user-authored import template). The server previews every row before anything is committed: valid, invalid with reasons, duplicate within the file, duplicate already in the ledger, and suspected duplicate are distinguished. Approved valid rows commit partially with an explicit outcome report; invalid rows are never committed and duplicates are never silently accepted. Import sessions persist with source filename and checksum, so a partially completed import survives restart and resumes without duplicating transactions; a changed re-uploaded file is refused explicitly. Completed sessions are retained as import history. Workbook row errors name the spreadsheet row to fix, Excel date cells keep their calendar date in every timezone, and malformed or oversized (over 10 MiB) workbooks are refused with nothing imported.

**Reconciliation and corrections.** Statement evidence reconciles against the ledger on the server with persisted findings (matched, unmatched, mismatched with expected-versus-actual paise, ambiguous). A discrepancy can generate a correction proposal; proposals are reviewed (approve/reject/withdraw with reviewer identity) and only an approved proposal applies, through the same import gate, with a stale-basis guard. Original transactions are never modified or deleted, and re-running reconciliation shows the updated result. Amount discrepancies generate flag-for-review proposals only; no compensating amount is invented.

**Corporate actions.** Split and dividend evidence is stored with provenance, reviewed, and applied deterministically (whole-share/whole-paise or explicit refusal with residuals). Rights, merger, spin-off, delisting, and symbol-change records can be recorded and reviewed; until their economics are modelled they surface explicitly as unapplied on the affected position instead of breaking projections or being silently ignored. A possible dividend double-count (corporate-action credit plus a matching ledger Dividend transaction) is warned about, never auto-adjusted.

**Family wealth.** Family members, institutions, accounts, manual holdings, and liabilities live in a canonical server record. Ledger accounts link explicitly to family accounts (duplicate links rejected, unlink tombstones preserved, no name matching), so consolidated net worth counts linked holdings once, discloses excluded accounts with reasons, and shows unavailable metrics explicitly instead of inventing values. Each account belongs to one member at 100%; fractional/joint ownership shares are not supported yet.

**Transactions and reporting.** Transaction types are Purchase, Sale, Dividend, Interest, Fee, Tax, Transfer (between accounts, lots move oldest-first at existing cost, no realised gain), Deposit, and Withdrawal (cash-only, never income). Transactions carry provenance (manual, import session, correction proposal, provider sync, pending review). The dashboard's portfolio analysis delegates to the canonical package analytics; per-account cash traces with statement checkpoints expose offsetting errors. Missing valuations, incomplete records, and unmodelled actions produce explicit unavailable states. No FX conversion, inferred prices, risk thresholds, investment recommendations, rebalancing orders, or autonomous trading are provided. Broker integrations are read-only and fixture-only; market data labelled restricted is refused for simulation; AI features are advisory only with no paid external provider activated.

The investment CSV interchange exports/imports eight PFO-native ledger collections (accounts, instruments, transactions, valuations, cash accounts, cash movements, cash transfers and cash statements); ledger export format v2 includes destination and provenance columns, and v1 files remain importable. Formula-like text is reversibly encoded for spreadsheet safety. General dashboard CSV export/import remains available for financial records. The goal tracker supports multiple saved financial goals with editable targets, dates and accumulated amounts, and shows an approximate monthly savings pace without assuming investment returns. The dashboard can also download a self-contained HTML financial summary. Exports are created locally in the browser and are not uploaded by the preview server.

For the recommended export cadence, retention, encryption responsibilities, and recovery procedures, see [Local Backup and Recovery Guide](docs/operations/LOCAL_BACKUP_AND_RECOVERY.md).

## Local report CLI

The local `@pfo/cli` host turns a versioned JSON portfolio input into a self-contained HTML report using the existing deterministic analysis and report packages. It requires explicit source selections and a valuation timestamp, rejects mixed currencies and unknown fields, and performs no network, database, market-data, or AI calls.

```powershell
New-Item -ItemType Directory -Force reports
pnpm install --frozen-lockfile
pnpm build
node apps/cli/dist/index.js create --input apps/cli/examples/sample-portfolio.json --output reports/sample-portfolio.html
```

The example input is synthetic. Generated reports can contain sensitive financial information; keep real inputs and outputs out of version control. The root `reports/` directory and `*.pfo-report.html` files are ignored.

### Report a dashboard backup

1. Run `pnpm dashboard:serve` and enter your data in the local browser workspace.
2. Use the dashboard's JSON export and save the backup to a private local path.
3. Build the CLI if you have not already, then generate the report:

```powershell
pnpm build
$backup = Join-Path $env:USERPROFILE "Downloads\pfo-dashboard-backup.json"
node apps/cli/dist/index.js create --format dashboard-backup --input $backup --as-of 2026-10-01T00:00:00.000Z --output reports/dashboard-report.html
```

Choose `--as-of` to represent the date the values actually describe. The dashboard's `exportedAt` timestamp is not treated as a valuation date. Dashboard asset/liability records are converted to generic domain types while their reporting categories are preserved; the CLI does not infer investments or property subtypes, and it does not convert currencies.

## Security and personal data

This GitHub repository is **public**. Do not commit real financial records, account identifiers, statements, tax documents, credentials, API keys, private reports, or personal configuration. Use synthetic examples only. See [SECURITY.md](SECURITY.md) for the dashboard security model (loopback-only binding, same-origin and `sec-fetch-site` checks on state-changing requests, Content-Security-Policy without `unsafe-inline` styles, operator-auth decisions), [the repository exposure review](docs/security/REPOSITORY_EXPOSURE_REVIEW.md), and the [third-party dependency license inventory](docs/security/DEPENDENCY_LICENSE_INVENTORY.md). The inventory records package metadata; it is not legal clearance.

## Licensing

There is currently **no usable open-source license in this repository**. The empty LICENSE.md does not grant permission to reuse, redistribute, or modify the code. Public visibility is not the same as an open-source license. Licensing and the open-core product boundary are still under review.

## Product and monetization

Candidate directions include a free reusable framework with paid professional features, support, or hosted services. No paid service is currently offered from this repository.

## Roadmap

See [ROADMAP.md](ROADMAP.md). Roadmap items are plans, not claims of shipped functionality.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Until licensing and the public/private product boundary are finalized, do not assume that submitting a contribution grants any particular license or commercial arrangement.

## Disclaimer

PFO OS is software for organizing information and performing calculations. It is not a bank, broker, tax adviser, or registered investment adviser. Outputs require validation and are not a substitute for qualified financial, tax, or legal advice.
