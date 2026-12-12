<#
.SYNOPSIS
Initializes, validates, or health-checks the PFO OS repository structure.

.DESCRIPTION
Initialize-PFO.ps1 is the PFO OS repository bootstrap entry point. The
legacy root-level bootstrap.ps1 wrapper delegates to this script; new
automation should call this entry point directly (CI and the package.json
bootstrap/validate/doctor scripts already do).

The repository root is detected by walking up from -RepositoryRoot (or
from this script's location) until the PFO OS marker files are found.
Configured directories and files from
scripts/config/repository.structure.json are created only when missing:
existing files are never overwritten, so initialization is idempotent
and safe to run repeatedly. Configured paths are validated before any
change is made; absolute paths, parent-directory traversal, and symbolic
links that escape the repository root are rejected.

Tool prerequisites declared in package.json (the Node.js engines range
and the pinned pnpm version) are checked and reported in every mode.
Unmet prerequisites fail -Doctor; -Validate and initialization report
them as warnings because their contract is repository structure.

.PARAMETER Validate
Checks repository markers and configured paths without creating anything.
Returns a non-zero exit code when structure validation fails.

.PARAMETER Doctor
Reports missing or invalid configured paths and unmet tool prerequisites
without creating anything. Returns a non-zero exit code when the
repository is unhealthy.

.PARAMETER RepositoryRoot
A directory or file inside the target repository. The repository root is
discovered by walking up from this path. Defaults to the checkout that
contains this script.

.EXAMPLE
pwsh ./scripts/build/Initialize-PFO.ps1

Creates any missing configured directories and files, then validates.

.EXAMPLE
pwsh ./scripts/build/Initialize-PFO.ps1 -WhatIf

Previews creation operations without applying them.

.EXAMPLE
pwsh ./scripts/build/Initialize-PFO.ps1 -Doctor

Health-checks repository structure and tool prerequisites.

.NOTES
Exit code 0 means the requested operation succeeded. Exit code 1 means
validation, doctor, or initialization failed; the failure banner and
message name the cause. See docs/governance/BOOTSTRAP.md.
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [switch]$Validate,
    [switch]$Doctor,
    [string]$RepositoryRoot
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

try {
    if ($Validate -and $Doctor) {
        throw "Choose either -Validate or -Doctor, not both."
    }

    $scriptRepositoryRoot = [System.IO.Path]::GetFullPath(
        (Join-Path -Path $PSScriptRoot -ChildPath "../..")
    )

    $modulePaths = @(
        "Common.ps1",
        "Logger.ps1",
        "Configuration.ps1",
        "Repository.ps1",
        "Structure.ps1",
        "Validation.ps1",
        "Prerequisites.ps1",
        "Banner.ps1"
    )

    foreach ($moduleName in $modulePaths) {
        $modulePath = Join-Path -Path $scriptRepositoryRoot -ChildPath ("scripts/internal/{0}" -f $moduleName)
        if (-not (Test-Path -LiteralPath $modulePath -PathType Leaf)) {
            throw "Required bootstrap module was not found: $modulePath"
        }
        . $modulePath
    }

    $rootCandidate = if ([string]::IsNullOrWhiteSpace($RepositoryRoot)) {
        $scriptRepositoryRoot
    }
    else {
        [System.IO.Path]::GetFullPath($RepositoryRoot)
    }

    $resolvedRepositoryRoot = Find-RepositoryRoot -StartPath $rootCandidate
    $configuration = Get-PFOConfiguration -RepositoryRoot $resolvedRepositoryRoot
    $structure = Get-RepositoryStructure -RepositoryRoot $resolvedRepositoryRoot
    Show-Banner -Configuration $configuration
    $prerequisiteResult = Test-RepositoryPrerequisites -RepositoryRoot $resolvedRepositoryRoot
    Show-PrerequisiteSummary -PrerequisiteResult $prerequisiteResult

    if ($Validate) {
        Show-Operation -Operation "Validate Repository"
        Test-RepositoryRoot -RepositoryRoot $resolvedRepositoryRoot
        $validationResult = Test-RepositoryStructure -RepositoryRoot $resolvedRepositoryRoot -Structure $structure
        Show-ValidationSummary -ValidationResult $validationResult
        if (-not $validationResult.IsValid) {
            throw "Repository validation failed. Review the missing and invalid paths listed above."
        }
        if (-not $prerequisiteResult.IsSatisfied) {
            Write-WarningLog "Tool prerequisites are not fully satisfied (see above). -Validate checks repository structure; run -Doctor to enforce prerequisites."
        }
        Write-Success "Repository validation passed."
        exit 0
    }

    if ($Doctor) {
        Show-Operation -Operation "Repository Doctor"
        Test-RepositoryRoot -RepositoryRoot $resolvedRepositoryRoot
        $validationResult = Test-RepositoryStructure -RepositoryRoot $resolvedRepositoryRoot -Structure $structure
        Invoke-RepositoryDoctor -ValidationResult $validationResult
        Show-ValidationSummary -ValidationResult $validationResult
        if (-not $validationResult.IsValid -and -not $prerequisiteResult.IsSatisfied) {
            throw "Repository doctor found missing or invalid configured paths and unmet tool prerequisites. Run the bootstrap operation to create missing paths and install the prerequisites listed above."
        }
        if (-not $validationResult.IsValid) {
            throw "Repository doctor found missing or invalid configured paths. Run the bootstrap operation to create missing paths."
        }
        if (-not $prerequisiteResult.IsSatisfied) {
            throw "Repository doctor found unmet tool prerequisites. Install the prerequisites listed above."
        }
        Write-Success "Repository doctor found no missing or invalid configured paths and all prerequisites are satisfied."
        exit 0
    }

    Show-Operation -Operation "Initialize Repository"
    $initializationResult = Initialize-RepositoryStructure -RepositoryRoot $resolvedRepositoryRoot -Structure $structure
    $initializationResult | Format-List

    if ($WhatIfPreference) {
        Write-WarningLog "WhatIf mode is active. Post-initialization validation was skipped because changes were not applied."
        exit 0
    }

    Test-RepositoryRoot -RepositoryRoot $resolvedRepositoryRoot
    $validationResult = Test-RepositoryStructure -RepositoryRoot $resolvedRepositoryRoot -Structure $structure
    Show-ValidationSummary -ValidationResult $validationResult
    if (-not $validationResult.IsValid) {
        throw "Bootstrap finished but repository validation failed."
    }

    Show-CompletionBanner
    Show-RepositoryInformation -Repository (Get-RepositoryInformation -RepositoryRoot $resolvedRepositoryRoot -Configuration $configuration)
    if (-not $prerequisiteResult.IsSatisfied) {
        Write-WarningLog "Repository structure is initialized, but tool prerequisites are not fully satisfied (see above). Install them before building or running tests."
    }
    Show-LogSummary
    exit 0
}
catch {
    if (Get-Command -Name Show-FailureBanner -ErrorAction SilentlyContinue) {
        Show-FailureBanner
    }
    else {
        Write-Host "Repository Bootstrap Failed" -ForegroundColor Red
    }
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
