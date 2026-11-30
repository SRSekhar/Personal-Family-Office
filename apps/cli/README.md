# @pfo/cli

## Purpose

`@pfo/cli` is the local host/composition layer for creating an offline HTML report from a versioned JSON portfolio input. It owns command-line parsing and filesystem I/O; domain models, calculations, analysis, and HTML rendering remain in the existing `@pfo/*` packages.

## Build

From the repository root:

```powershell
pnpm install --frozen-lockfile
pnpm build
```

## Generate a report

The repository includes fictional sample data only. Create the ignored output directory if it does not exist, then run:

```powershell
New-Item -ItemType Directory -Force reports
node apps/cli/dist/index.js create --input apps/cli/examples/sample-portfolio.json --output reports/sample-portfolio.html
```

To make the generation timestamp deterministic, pass an explicit canonical UTC timestamp:

```powershell
node apps/cli/dist/index.js create --input apps/cli/examples/sample-portfolio.json --output reports/sample-portfolio.html --generated-at 2026-10-13T12:00:00.000Z --force
```

Existing output is not overwritten unless `--force` is supplied. The valuation timestamp (`asOfDate`) is required in the input; it is never inferred. Output is self-contained HTML and can be opened offline.

## Generate a report from a dashboard backup

1. Start the local dashboard with `pnpm dashboard:serve`.
2. Export the dashboard workspace as JSON and save it to a private local file.
3. Run the CLI with the explicit valuation date:

```powershell
New-Item -ItemType Directory -Force reports
pnpm build
$backup = Join-Path $env:USERPROFILE "Downloads\pfo-dashboard-backup.json"
node apps/cli/dist/index.js create --format dashboard-backup --input $backup --as-of 2026-10-01T00:00:00.000Z --output reports/dashboard-report.html
```

The dashboard backup's `exportedAt` field records when the file was exported, not when the financial values were valid. Therefore `--as-of` is required and must be the valuation date you intend the report to describe. Dashboard records are mapped to generic `Other` asset/liability types, while their original categories are retained for reporting. No inference, currency conversion, or network lookup occurs.

## Check a transaction import for duplicates

Before importing investment transactions into the ledger, check the batch for duplicates:

```powershell
New-Item -ItemType Directory -Force reports
node apps/cli/dist/index.js check-duplicates --input apps/cli/examples/sample-transactions.json --output reports/sample-duplicates.html --generated-at 2026-11-30T03:15:00.000Z --force
```

The input is a versioned envelope (`schemaVersion` 1) with a `sourceName` and an array of investment transactions in the same shape as `InvestmentTransaction` (signed cash amounts, canonical UTC timestamps, trade quantity/unit price that reconciles to the cash amount). The command writes a self-contained duplicate report and exits `0` when clean, `1` when any duplicate group is found, so an import can be gated on it. A repeated ledger id or a repeated external reference within one account is a hard duplicate; identical business fields under different ids with no shared reference is reported as suspected and needs human review — the report never silently counts a duplicate twice. See `docs/architecture/IPM-08-LEDGER-INTEGRITY.md` for the full contract.

## Input contract (schema version 1)

- `schemaVersion` must be `1`.
- `currency` must be one of the supported `@pfo/models` currencies.
- Every record's money value must use that same currency; the CLI does not convert currencies or fetch exchange rates.
- The `portfolio` object contains `id`, `name`, and arrays for `assets`, `investments`, `liabilities`, and `properties`. Record field names and enum values mirror the current domain models.
- `selections` must explicitly map records to canonical positions and reporting categories. This avoids automatic aggregation that could double-count the same economic holding across asset, investment, and property collections.
- `asOfDate` must be a canonical ISO-8601 UTC timestamp such as `2026-10-13T00:00:00.000Z`.
- Unknown fields, duplicate IDs within a collection, negative/invalid amounts, missing source records, duplicate selections, and duplicate canonical IDs are rejected.

## Data and safety boundary

- All input and output are local files; no network, bank connection, market-data source, database, or AI provider is used.
- No files are discovered automatically. Both input and output paths must be explicit.
- The CLI never writes to the input file and refuses to overwrite output unless `--force` is explicit.
- Generated reports may contain sensitive financial information. Keep real input files and reports outside version control; the repository's root `reports/` directory is ignored.
- The report is an informational summary, not investment, tax, or legal advice.
