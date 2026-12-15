#Requires -Version 7.2
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$ServerId,
    [ValidateRange(1, 86400)]
    [int]$TimeoutSeconds = 900
)

$ErrorActionPreference = 'Stop'
# Handle CLI exits ourselves so cleanup behaves consistently across PowerShell versions.
$PSNativeCommandUseErrorActionPreference = $false
$null = Get-Command apidly -ErrorAction Stop

$workSucceeded = $false
try {
    & apidly servers wait $ServerId --for running --timeout $TimeoutSeconds
    if ($LASTEXITCODE -ne 0) { throw "Server $ServerId did not become ready (exit $LASTEXITCODE)." }

    & apidly ssh $ServerId -- nvidia-smi
    if ($LASTEXITCODE -ne 0) { throw "SSH check failed for $ServerId (exit $LASTEXITCODE)." }
    $workSucceeded = $true
} finally {
    try {
        & apidly stop $ServerId --wait
        if ($LASTEXITCODE -ne 0) { throw "Stop exited $LASTEXITCODE." }
        Write-Host 'Compute is stopped; persistent storage may still be billed.'
    } catch {
        $message = "Could not verify stopping server ${ServerId}. Check its status immediately: $_"
        if ($workSucceeded) { throw $message }
        Write-Warning $message
    }
}
