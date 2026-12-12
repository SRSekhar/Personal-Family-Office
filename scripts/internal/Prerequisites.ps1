Set-StrictMode -Version Latest

<#
.SYNOPSIS
Converts version text such as "v22.16.0" or "23" to a comparable version.

.OUTPUTS
System.Version, or $null when the text is not a dotted numeric version.
#>
function ConvertTo-PFOVersion {
    [CmdletBinding()]
    param([AllowNull()][string]$Text)

    if ([string]::IsNullOrWhiteSpace($Text)) { return $null }
    $candidate = $Text.Trim().TrimStart('v', 'V')
    if ($candidate -notmatch '^\d+(\.\d+){0,3}$') { return $null }

    $parts = @($candidate.Split('.'))
    while ($parts.Count -lt 3) { $parts += '0' }
    try {
        return [version]($parts -join '.')
    }
    catch {
        return $null
    }
}

<#
.SYNOPSIS
Tests a version against a space-separated comparator range.

.DESCRIPTION
Supports the comparator forms used by package.json engines metadata, for
example ">=22.16.0 <23". Returns $true or $false, or $null when the range
contains a token this checker does not understand, so callers can warn
instead of guessing.

.OUTPUTS
System.Boolean or $null.
#>
function Test-VersionRange {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][version]$Version,
        [Parameter(Mandatory)][string]$Range
    )

    foreach ($token in ($Range -split '\s+' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })) {
        if ($token -notmatch '^(>=|<=|>|<|=)?(.+)$') { return $null }
        $operator = $Matches[1]
        $bound = ConvertTo-PFOVersion -Text $Matches[2]
        if ($null -eq $bound) { return $null }

        $satisfied = switch ($operator) {
            '>=' { $Version -ge $bound }
            '<=' { $Version -le $bound }
            '>' { $Version -gt $bound }
            '<' { $Version -lt $bound }
            default { $Version -eq $bound }
        }
        if (-not $satisfied) { return $false }
    }
    return $true
}

<#
.SYNOPSIS
Reports whether a command is available and which version it reports.

.OUTPUTS
A check object with Found, Version, and Raw properties.
#>
function Get-CommandVersion {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Name)

    $command = Get-Command -Name $Name -ErrorAction SilentlyContinue
    if ($null -eq $command) {
        return [PSCustomObject]@{ Found = $false; Version = $null; Raw = $null }
    }

    $raw = $null
    try {
        $output = & $command.Source --version 2>$null
        if ($LASTEXITCODE -eq 0 -and $null -ne $output) {
            $raw = [string](@($output)[0])
        }
    }
    catch {
        $raw = $null
    }

    return [PSCustomObject]@{
        Found   = $true
        Version = ConvertTo-PFOVersion -Text $raw
        Raw     = $raw
    }
}

<#
.SYNOPSIS
Validates the tool prerequisites declared by the repository.

.DESCRIPTION
Reads the required Node.js range (engines.node) and pinned pnpm version
(packageManager) from the repository package.json, which is the source of
truth also used by CI, and compares them with the tools on PATH. The
running PowerShell version is reported as well.

A check is Unmet when a required tool is missing or the Node.js version
is outside the declared range. A pnpm version that differs from the pin
is a warning only, because Corepack downloads the pinned release. When
package.json or the relevant metadata is absent, the affected checks are
skipped with a warning instead of failing.

.OUTPUTS
A result object with IsSatisfied, Checks, and UnmetCount properties.
#>
function Test-RepositoryPrerequisites {
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$RepositoryRoot)

    Write-Section "Prerequisites"
    $checks = [System.Collections.Generic.List[object]]::new()

    $powerShellVersion = $PSVersionTable.PSVersion
    $powerShellStatus = if ($powerShellVersion -ge [version]"5.1") { "Ok" } else { "Unmet" }
    $powerShellMessage = if ($powerShellStatus -eq "Ok") {
        "PowerShell {0} is supported." -f $powerShellVersion
    }
    else {
        "PowerShell {0} is too old; install PowerShell 7.x." -f $powerShellVersion
    }
    $checks.Add([PSCustomObject]@{
        Name     = "PowerShell"
        Required = "5.1 or later (7.x recommended)"
        Found    = ("{0} ({1})" -f $powerShellVersion, $PSVersionTable.PSEdition)
        Status   = $powerShellStatus
        Message  = $powerShellMessage
    })

    $packageJsonPath = Join-RepositoryPath -RepositoryRoot $RepositoryRoot -RelativePath "package.json"
    if (-not (Test-Path -LiteralPath $packageJsonPath -PathType Leaf)) {
        Write-WarningLog "package.json not found; Node.js and pnpm prerequisite checks skipped."
        $checks.Add([PSCustomObject]@{
            Name     = "Node.js / pnpm"
            Required = "Declared in package.json"
            Found    = "package.json missing"
            Status   = "Skipped"
            Message  = "Prerequisite metadata unavailable; checks skipped."
        })
    }
    else {
        $package = Import-JsonFile -Path $packageJsonPath

        $nodeRange = $null
        if ($null -ne $package.PSObject.Properties["engines"] -and
            $null -ne $package.engines.PSObject.Properties["node"]) {
            $nodeRange = [string]$package.engines.node
        }

        if ([string]::IsNullOrWhiteSpace($nodeRange)) {
            Write-WarningLog "package.json does not declare engines.node; Node.js check skipped."
            $checks.Add([PSCustomObject]@{
                Name     = "Node.js"
                Required = "Declared in package.json engines.node"
                Found    = "Not declared"
                Status   = "Skipped"
                Message  = "Node.js prerequisite metadata unavailable; check skipped."
            })
        }
        else {
            $node = Get-CommandVersion -Name "node"
            if (-not $node.Found) {
                $checks.Add([PSCustomObject]@{
                    Name     = "Node.js"
                    Required = $nodeRange
                    Found    = "Not found on PATH"
                    Status   = "Unmet"
                    Message  = ("Node.js was not found on PATH. Install Node.js matching '{0}' (see package.json engines)." -f $nodeRange)
                })
            }
            elseif ($null -eq $node.Version) {
                $checks.Add([PSCustomObject]@{
                    Name     = "Node.js"
                    Required = $nodeRange
                    Found    = $node.Raw
                    Status   = "Unmet"
                    Message  = ("Node.js version could not be determined from 'node --version' output: {0}" -f $node.Raw)
                })
            }
            else {
                $inRange = Test-VersionRange -Version $node.Version -Range $nodeRange
                if ($null -eq $inRange) {
                    $checks.Add([PSCustomObject]@{
                        Name     = "Node.js"
                        Required = $nodeRange
                        Found    = $node.Version.ToString()
                        Status   = "Warning"
                        Message  = ("Node.js {0} found, but the declared range '{1}' could not be evaluated." -f $node.Version, $nodeRange)
                    })
                }
                elseif ($inRange) {
                    $checks.Add([PSCustomObject]@{
                        Name     = "Node.js"
                        Required = $nodeRange
                        Found    = $node.Version.ToString()
                        Status   = "Ok"
                        Message  = ("Node.js {0} satisfies '{1}'." -f $node.Version, $nodeRange)
                    })
                }
                else {
                    $checks.Add([PSCustomObject]@{
                        Name     = "Node.js"
                        Required = $nodeRange
                        Found    = $node.Version.ToString()
                        Status   = "Unmet"
                        Message  = ("Node.js {0} is outside the required range '{1}'. Install a matching Node.js release." -f $node.Version, $nodeRange)
                    })
                }
            }
        }

        $pinnedPnpm = $null
        if ($null -ne $package.PSObject.Properties["packageManager"] -and
            [string]$package.packageManager -match '^pnpm@(.+)$') {
            $pinnedPnpm = ConvertTo-PFOVersion -Text $Matches[1]
        }

        if ($null -eq $pinnedPnpm) {
            Write-WarningLog "package.json does not pin a pnpm version; pnpm check skipped."
            $checks.Add([PSCustomObject]@{
                Name     = "pnpm"
                Required = "Pinned in package.json packageManager"
                Found    = "Not pinned"
                Status   = "Skipped"
                Message  = "pnpm prerequisite metadata unavailable; check skipped."
            })
        }
        else {
            $pnpm = Get-CommandVersion -Name "pnpm"
            if (-not $pnpm.Found) {
                $checks.Add([PSCustomObject]@{
                    Name     = "pnpm"
                    Required = $pinnedPnpm.ToString()
                    Found    = "Not found on PATH"
                    Status   = "Unmet"
                    Message  = ("pnpm was not found on PATH. Run 'corepack enable' or install pnpm {0}." -f $pinnedPnpm)
                })
            }
            elseif ($null -eq $pnpm.Version) {
                $checks.Add([PSCustomObject]@{
                    Name     = "pnpm"
                    Required = $pinnedPnpm.ToString()
                    Found    = $pnpm.Raw
                    Status   = "Warning"
                    Message  = ("pnpm version could not be determined from 'pnpm --version' output: {0}" -f $pnpm.Raw)
                })
            }
            elseif ($pnpm.Version -eq $pinnedPnpm) {
                $checks.Add([PSCustomObject]@{
                    Name     = "pnpm"
                    Required = $pinnedPnpm.ToString()
                    Found    = $pnpm.Version.ToString()
                    Status   = "Ok"
                    Message  = ("pnpm {0} matches the pinned version." -f $pnpm.Version)
                })
            }
            else {
                $checks.Add([PSCustomObject]@{
                    Name     = "pnpm"
                    Required = $pinnedPnpm.ToString()
                    Found    = $pnpm.Version.ToString()
                    Status   = "Warning"
                    Message  = ("pnpm {0} differs from the pinned {1}; Corepack downloads the pinned release when enabled." -f $pnpm.Version, $pinnedPnpm)
                })
            }
        }
    }

    foreach ($check in $checks) {
        switch ($check.Status) {
            "Ok" { Write-Success $check.Message }
            "Warning" { Write-WarningLog $check.Message }
            "Skipped" { Write-WarningLog $check.Message }
            "Unmet" { Write-WarningLog $check.Message }
        }
    }

    $unmetCount = @($checks | Where-Object { $_.Status -eq "Unmet" }).Count
    return [PSCustomObject]@{
        IsSatisfied = ($unmetCount -eq 0)
        Checks      = $checks
        UnmetCount  = $unmetCount
    }
}

<#
.SYNOPSIS
Displays the prerequisite validation summary.
#>
function Show-PrerequisiteSummary {
    [CmdletBinding()]
    param([Parameter(Mandatory)][pscustomobject]$PrerequisiteResult)

    Write-Section "Prerequisite Summary"
    Write-Host ("Prerequisites Satisfied : {0}" -f $PrerequisiteResult.IsSatisfied)
    foreach ($check in $PrerequisiteResult.Checks) {
        Write-Host ("{0,-12} Required: {1} | Found: {2} | {3}" -f $check.Name, $check.Required, $check.Found, $check.Status)
    }
    Write-Host ""
}
