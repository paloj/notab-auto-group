$ErrorActionPreference = 'Stop'
$global:notabTestRoot = $PSScriptRoot
$global:notabTestScenario = ''
$global:notabTestGitCalls = @()
function global:git {
    param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Arguments)
    $global:LASTEXITCODE = 0
    $command = $Arguments[2..($Arguments.Length - 1)] -join ' '
    $global:notabTestGitCalls += $command
    switch -Wildcard ($command) {
        'rev-parse --show-toplevel' { return $global:notabTestRoot }
        'branch --show-current' { return 'main' }
        'status *' { if ($global:notabTestScenario -eq 'dirty') { return ' M background.js' }; return }
        'fetch *' { if ($global:notabTestScenario -eq 'offline') { $global:LASTEXITCODE = 1 }; return }
        'rev-parse FETCH_HEAD' { return 'remote-commit' }
        'show *' {
            $version = if ($global:notabTestScenario -eq 'downgrade') { '0.1.0' } else { '0.3.0' }
            return "{`"name`":`"NOTAB Auto Group`",`"manifest_version`":3,`"version`":`"$version`"}"
        }
        'rev-list *' { if ($global:notabTestScenario -eq 'diverged') { return '1' }; return '0' }
        'rev-parse HEAD' { return 'local-commit' }
        'merge --ff-only remote-commit' { return }
        default { throw "Unexpected Git command: $command" }
    }
}
try {
    foreach ($case in @('dirty', 'offline', 'downgrade', 'diverged', 'check', 'update')) {
        $global:notabTestScenario = $case
        $global:notabTestGitCalls = @()
        $failed = $false
        try {
            & (Join-Path $PSScriptRoot 'update.ps1') -CheckOnly:($case -eq 'check') | Out-Null
        } catch { $failed = $true; $failure = $_ }
        $shouldFail = $case -in @('dirty', 'offline', 'downgrade', 'diverged')
        if ($failed -ne $shouldFail) { throw "Unexpected result: $case (failed=$failed): $failure" }
        $merged = @($global:notabTestGitCalls | Where-Object { $_ -like 'merge *' }).Count -gt 0
        if ($merged -ne ($case -eq 'update')) { throw "Unexpected merge: $case" }
        if ($case -eq 'dirty' -and @($global:notabTestGitCalls | Where-Object { $_ -like 'fetch *' }).Count) {
            throw 'Dirty checkout must be rejected before fetching.'
        }
        Write-Output "PASS: $case"
    }
} finally {
    Remove-Item Function:\git
}


