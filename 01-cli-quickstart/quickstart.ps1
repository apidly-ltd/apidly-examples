#Requires -Version 7.2
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$Plan,
    [Parameter(Mandatory)]
    [string]$TemplateId,
    [Parameter(Mandatory)]
    [string]$SshKeyId,
    [Parameter(Mandatory)]
    [ValidateScript({ $_ -gt 0 })]
    [decimal]$MaxHourlyUsd,
    [ValidateRange(1, 86400)]
    [int]$TimeoutSeconds = 900
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$null = Get-Command apidly -ErrorAction Stop
$cleanupScript = Join-Path $PSScriptRoot 'connect-and-stop.ps1'
if (-not (Test-Path -LiteralPath $cleanupScript -PathType Leaf)) {
    throw 'Keep connect-and-stop.ps1 next to this script before deploying.'
}

$cap = $MaxHourlyUsd.ToString([System.Globalization.CultureInfo]::InvariantCulture)
$label = "ps-quickstart-$([Guid]::NewGuid().ToString('N').Substring(0, 12))"
$deployArgs = @('--plan', $Plan, '--template', $TemplateId, '--ssh-key', $SshKeyId, '--label', $label)
& apidly deploy @deployArgs --dry-run
if ($LASTEXITCODE -ne 0) { throw "Dry run failed (exit $LASTEXITCODE); nothing was requested." }

Write-Host "Maximum running rate (disk included): USD $cap/hour. A stopped disk may still incur charges."
if ((Read-Host 'Type deploy to provision, SSH, and then stop the server') -cne 'deploy') {
    Write-Host 'Cancelled; no server was requested.'
    return
}

try {
    $output = & apidly deploy @deployArgs --expected-price $cap --yes --json
    if ($LASTEXITCODE -ne 0) { throw "Deploy exited $LASTEXITCODE." }
    $serverId = ($output -join "`n" | ConvertFrom-Json).server.id
    if (-not $serverId) { throw 'Deploy output did not contain server.id.' }
} catch {
    throw "Deploy did not return a confirmed server ID. Check for label '$label' before retrying: $_"
}
Write-Host "Server ID: $serverId"
& $cleanupScript -ServerId $serverId -TimeoutSeconds $TimeoutSeconds
