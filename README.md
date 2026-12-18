# PFO OS

**Personal Family Office Operating System** — an early-stage project exploring an engineering-first, AI-assisted way to manage personal and family finances.

> **Status:** early development. This repository is not yet a production-ready financial application. Roadmap items are plans, not shipped capabilities.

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

The local preview includes an opt-in SQLite persistence API. In the dashboard, switch to **Use my data**, then use **Save private workspace to SQLite** to persist a validated schema-v16 private workspace. The snapshot includes the financial, cash, investment, family-wealth and policy records plus ledger import templates, pending-review items, reconciliation history and runs, import sessions and outcomes, correction proposals, reconciliation findings, corporate actions, account links, account connection/sync history, and dashboard import history where present. Optional collections are validated and preserved across backup/restore; older backups remain supported. The restore preview reports collection counts, and malformed records are rejected rather than silently discarded. Users configure their own per-group maximum weights and comparison boundaries; no product-wide risk thresholds are supplied. **Restore from SQLite** runs the normal backup preview, confirmation, validation, and transactional browser-storage restore flow. Saving can be explicit or opt-in automatic: enable **Automatic SQLite saves** only after a successful initial snapshot to write subsequent successful workspace changes to SQLite. Automatic saves are debounced and serialized; browser-local storage remains the immediate recovery copy, and database failures are surfaced rather than reported as successful persistence. The database file is not encrypted; secure the device and maintain separate backups. On POSIX systems, database and SQLite sidecar files are restricted to owner-only permissions. On Windows, protect the file through the current user's profile ACL.

By default, the database file is stored outside the repository at `%LOCALAPPDATA%\\PFO-OS\\pfo-os.sqlite` on Windows or `~/.local/share/PFO-OS/pfo-os.sqlite` on Linux/macOS. Set `$env:PFO_DATABASE_PATH = "D:\\PrivateData\\pfo-os.sqlite"` before starting the server to choose another path. Database files are not encrypted by this feature: protect the device and filesystem, keep the file out of source control, and maintain separate secure backups. This local API is not a cloud database or multi-user service.

This is a local development preview, not a production hosting service. Publishing the hosted GitHub Pages demo still requires the one-time repository setting **Settings → Pages → Source: GitHub Actions**. The hosted dashboard is sample-only on every non-loopback hostname: private-workspace entry and backup imports are blocked because a hosted origin is not the trusted local workspace. Personal records are available only from `localhost`/`127.0.0.1`/IPv6 loopback; use the loopback-only preview for household records.

The dashboard supports local asset/liability records, saved financial goals, cash-flow planning, historical snapshots, and investment portfolio workflows. Broker transaction and holdings statements can be imported as normalized, source-attributed JSON evidence and reconciled privately against immutable ledger transactions and FIFO-projected positions. Statement matching is read-only: it reports matched, mismatched, ambiguous and unmatched evidence without directly modifying ledger entries. Findings can produce explicit correction proposals; an operator must review and approve a proposal before it is applied through the ledger import gate, with stale-basis protection and audit history. Broker-specific CSV/PDF parsing and automatic column guessing are not provided. Investment accounts and instruments have explicit currencies; immutable transactions are projected into FIFO positions with cost basis, realized/unrealized results, income, fees and taxes. Manual/provider valuation observations retain provenance and are selected by effective and recorded-at cutoffs. The cash ledger requires explicit cash accounts, opening balances and statement evidence; it reconciles linked investment cash movements and produces currency-separated portfolio XIRR only when required records and terminal valuations are complete. Allocation policies are user-authored, immutable and versioned; the dashboard reports actual-versus-target drift and descriptive concentration only. Missing valuations suppress partial allocation results. No FX conversion, inferred prices, risk thresholds, investment recommendations, rebalancing orders or autonomous trading are provided.

The investment CSV interchange exports/imports eight PFO-native ledger collections (accounts, instruments, transactions, valuations, cash accounts, cash movements, cash transfers and cash statements). The dashboard import workspace supports ledger CSV/JSON and mapped statement CSV, server-validated row previews, duplicate classification, explicit row approval, partial commits, checksum-bound restart-safe resume, and retained import history. Unsupported spreadsheet uploads and unmapped external broker formats are refused with guidance rather than guessed. Formula-like text is reversibly encoded for spreadsheet safety. General dashboard CSV export/import remains available for financial records. The goal tracker supports multiple saved financial goals with editable targets, dates and accumulated amounts, and shows an approximate monthly savings pace without assuming investment returns. The dashboard can also download a self-contained HTML financial summary. Exports are created locally in the browser and are not uploaded by the preview server.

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

This GitHub repository is **public**. Do not commit real financial records, account identifiers, statements, tax documents, credentials, API keys, private reports, or personal configuration. Use synthetic examples only. See [SECURITY.md](SECURITY.md), [the repository exposure review](docs/security/REPOSITORY_EXPOSURE_REVIEW.md), and the [third-party dependency license inventory](docs/security/DEPENDENCY_LICENSE_INVENTORY.md). The inventory records package metadata; it is not legal clearance.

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
