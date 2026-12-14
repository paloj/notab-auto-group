# Updates an existing Git checkout without overwriting local work.
[CmdletBinding()]
param([switch]$CheckOnly)

$ErrorActionPreference = 'Stop'
$repositoryUrl = 'https://github.com/paloj/notab-auto-group.git'
$extensionRoot = [IO.Path]::GetFullPath($PSScriptRoot)

function Invoke-UpdateGit {
    param([string[]]$GitArguments)
    $result = & git -C $extensionRoot @GitArguments
    if ($LASTEXITCODE -ne 0) {
        throw "Git failed: $($GitArguments -join ' '). No forced update was performed."
    }
    return $result
}

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    throw 'Install Git for Windows before running this updater.'
}
$checkoutRoot = Invoke-UpdateGit -GitArguments @('rev-parse', '--show-toplevel')
if ([IO.Path]::GetFullPath($checkoutRoot) -ne $extensionRoot) {
    throw 'Run this script from the root of a clone of paloj/notab-auto-group.'
}
$branch = Invoke-UpdateGit -GitArguments @('branch', '--show-current')
if ($branch -ne 'main') {
    throw 'Switch to the main branch before updating. This script does not switch branches.'
}
$changes = Invoke-UpdateGit -GitArguments @('status', '--porcelain', '--untracked-files=all')
if ($changes) {
    throw 'Local changes or untracked files found. Commit or move them before updating.'
}

$localManifest = Get-Content -LiteralPath (Join-Path $extensionRoot 'manifest.json') -Raw | ConvertFrom-Json
# Use the fixed repository URL, regardless of how origin is configured.
Invoke-UpdateGit -GitArguments @('fetch', '--no-tags', $repositoryUrl, 'refs/heads/main') | Out-Null
$target = Invoke-UpdateGit -GitArguments @('rev-parse', 'FETCH_HEAD')
$remoteManifest = (Invoke-UpdateGit -GitArguments @('show', "${target}:manifest.json")) -join "`n" | ConvertFrom-Json
if ($remoteManifest.name -ne 'NOTAB Auto Group' -or $remoteManifest.manifest_version -ne 3) {
    throw 'The downloaded manifest does not describe NOTAB Auto Group.'
}
if ([version]$remoteManifest.version -lt [version]$localManifest.version) {
    throw "Refusing to downgrade $($localManifest.version) to $($remoteManifest.version)."
}
$localOnly = Invoke-UpdateGit -GitArguments @('rev-list', '--count', "${target}..HEAD")
if ([int]$localOnly -gt 0) {
    throw 'This checkout has local commits absent from GitHub main. Push or reconcile them before updating.'
}
$current = Invoke-UpdateGit -GitArguments @('rev-parse', 'HEAD')
if ($current -eq $target) {
    Write-Output "Already up to date (version $($localManifest.version))."
    return
}
if ($CheckOnly) {
    Write-Output "Update available: $($localManifest.version) -> $($remoteManifest.version). Run .\update.ps1 to install."
    return
}
# Fast-forward only: never reset, force, stash, or discard the user's files.
Invoke-UpdateGit -GitArguments @('merge', '--ff-only', $target) | Out-Null
Write-Output "Updated to version $($remoteManifest.version). Open chrome://extensions or brave://extensions and click Reload on NOTAB Auto Group."

