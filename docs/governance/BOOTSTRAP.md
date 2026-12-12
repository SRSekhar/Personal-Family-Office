# Repository Bootstrap Framework

## Purpose

The repository bootstrap framework creates missing configured paths without overwriting existing files, validates repository structure, and reports basic repository health.

The implementation is configuration-driven and designed to be idempotent. It validates configured relative paths before creating them and rejects paths that attempt to escape the repository root.

## Entry point

```powershell
pwsh ./scripts/build/Initialize-PFO.ps1
```

The legacy root-level bootstrap.ps1 script delegates to the same entry point.

## Supported operations

### Initialize

```powershell
pwsh ./scripts/build/Initialize-PFO.ps1
```

Creates missing directories and files defined in scripts/config/repository.structure.json. Existing files are not overwritten.

### Validate

```powershell
pwsh ./scripts/build/Initialize-PFO.ps1 -Validate
```

Checks required repository markers and configured paths. Tool
prerequisites are reported, but unmet prerequisites only warn in this
mode. Returns a non-zero process exit code when structure validation
fails.

### Doctor

```powershell
pwsh ./scripts/build/Initialize-PFO.ps1 -Doctor
```

Reports missing configured paths and unmet tool prerequisites without
creating anything. Returns a non-zero process exit code when missing
paths or unmet prerequisites are detected.

### Preview changes

```powershell
pwsh ./scripts/build/Initialize-PFO.ps1 -WhatIf
```

Uses PowerShell WhatIf support to preview creation operations. Post-initialization validation is skipped because the preview does not apply changes.

### Target a repository root

```powershell
pwsh ./scripts/build/Initialize-PFO.ps1 -Validate -RepositoryRoot "C:\work\Personal-Family-Office"
```

The target must already contain the PFO repository marker files. The script and its internal modules must be present in the invoking checkout.

## Prerequisites

Every operation reports the tool prerequisites declared by the
repository: the running PowerShell version, the Node.js version against
the `engines.node` range in `package.json`, and the pnpm version against
the `packageManager` pin in `package.json`. `package.json` is the source
of truth; the bootstrap does not duplicate version numbers.

- A missing Node.js or pnpm, or a Node.js version outside the declared
  range, is an unmet prerequisite. `-Doctor` fails (non-zero exit code);
  initialization and `-Validate` warn and continue, because their
  contract is repository structure.
- A pnpm version that differs from the pin only warns, because Corepack
  downloads the pinned release when enabled (`corepack enable`).
- When `package.json` or the relevant metadata is absent, the affected
  checks are skipped with a warning.

## Configuration

Repository structure is defined in scripts/config/repository.structure.json. Do not duplicate the list of paths inside the entry point.

## Internal modules

- Common.ps1 — path and file helpers.
- Logger.ps1 — structured console output and operation counts.
- Configuration.ps1 — configuration loading and validation.
- Repository.ps1 — repository root and metadata helpers.
- Structure.ps1 — safe creation of configured directories and files.
- Validation.ps1 — repository structure checks and doctor output.
- Prerequisites.ps1 — Node.js, pnpm, and PowerShell prerequisite checks.
- Banner.ps1 — console presentation.

## Safety

- Existing files are never overwritten.
- Absolute paths, drive-qualified paths, and parent-directory traversal are rejected in the structure configuration.
- The repository's .gitignore excludes the local data and reports directories so real financial records and generated reports are not accidentally committed.
- Run validation after initialization and review Git status before committing any generated files.

## Current limitations

The bootstrap framework validates repository structure and declared tool
prerequisites. It does not install dependencies, build TypeScript
packages, run tests, scan secrets, or certify security. Those checks
belong in CI and dedicated security tooling.
