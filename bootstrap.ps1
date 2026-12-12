<#
.SYNOPSIS
Legacy root-level wrapper for the PFO OS repository bootstrap.

.DESCRIPTION
Delegates to scripts/build/Initialize-PFO.ps1, which is the supported
entry point used by CI and the package.json bootstrap scripts. This
wrapper is kept for convenience and forwards -Validate, -Doctor,
-RepositoryRoot, -WhatIf, and -Confirm unchanged. See
docs/governance/BOOTSTRAP.md.
#>
[CmdletBinding()]
param(
    [switch]$Validate,
    [switch]$Doctor,
    [string]$RepositoryRoot,
    [switch]$WhatIf,
    [switch]$Confirm
)

$entryPoint = Join-Path -Path $PSScriptRoot -ChildPath "scripts/build/Initialize-PFO.ps1"

if (-not (Test-Path -LiteralPath $entryPoint -PathType Leaf)) {
    Write-Error "PFO bootstrap entry point not found: $entryPoint"
    exit 1
}

$forwardedArguments = @{}

if ($Validate) { $forwardedArguments["Validate"] = $true }
if ($Doctor) { $forwardedArguments["Doctor"] = $true }
if (-not [string]::IsNullOrWhiteSpace($RepositoryRoot)) {
    $forwardedArguments["RepositoryRoot"] = $RepositoryRoot
}
if ($WhatIf) { $forwardedArguments["WhatIf"] = $true }
if ($Confirm) { $forwardedArguments["Confirm"] = $true }

& $entryPoint @forwardedArguments

# The entry point signals failure with its process exit code, but a script
# invoked with the call operator does not terminate the calling process on
# exit: without this line the wrapper would report success (exit 0) even
# when validation, doctor, or initialization failed.
exit $LASTEXITCODE
