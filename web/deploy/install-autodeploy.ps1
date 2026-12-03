<#
.SYNOPSIS
  One-time setup (safe to re-run) for MDHub continuous deployment on this PC.

.DESCRIPTION
  - Creates C:\docker\mdhub\{src,bin,state,backups}
  - Clones the repo into src (a dedicated deploy clone, separate from your dev folder)
  - Copies web\.env (and web\certs if present) from your dev folder into the clone
  - Copies the agent to bin\ (the agent never runs code straight from a fetched commit)
  - Records the currently-live commit as deployed
  - Optionally (-Cutover) rebuilds the live container from the deploy clone
  - Registers the "MDHub AutoDeploy" scheduled task (every 2 min + at logon)

  Re-run after changing mdhub-autodeploy.ps1 to install the new version.
#>
[CmdletBinding()]
param(
    [string]$Root      = 'C:\docker\mdhub',
    [string]$RepoUrl   = 'https://github.com/dawood-myob/MyMDEditor.git',
    [string]$DevWeb    = '',          # default: the web folder this script lives in
    [string]$LiveSha   = '',          # commit currently running; default = origin/main
    [int]   $IntervalMinutes = 2,
    [switch]$Cutover,
    [switch]$NoTask
)
$ErrorActionPreference = 'Stop'
if (-not $DevWeb) { $DevWeb = Split-Path -Parent $PSScriptRoot }
$src = Join-Path $Root 'src'; $bin = Join-Path $Root 'bin'; $state = Join-Path $Root 'state'
foreach ($d in @($Root, $bin, $state, (Join-Path $Root 'backups'))) { if (-not (Test-Path $d)) { New-Item -ItemType Directory -Path $d | Out-Null } }

function Run([string]$exe, [string[]]$a) {
    $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try { $o = & $exe @a 2>&1 | ForEach-Object { "$_" }; $c = $LASTEXITCODE } finally { $ErrorActionPreference = $old }
    if ($c -ne 0) { throw "$exe $($a -join ' ') failed: $($o -join "`n")" }
    $o
}

if (-not (Test-Path (Join-Path $src '.git'))) {
    Write-Host "Cloning $RepoUrl -> $src"
    Run git @('clone', '--quiet', '--branch', 'main', $RepoUrl, $src) | Out-Null
} else {
    Run git @('-C', $src, 'fetch', '--quiet', 'origin', 'main') | Out-Null
}
if (-not $LiveSha) { $LiveSha = (Run git @('-C', $src, 'rev-parse', 'origin/main')) -join '' }
Run git @('-C', $src, 'reset', '--quiet', '--hard', $LiveSha) | Out-Null

$envSrc = Join-Path $DevWeb '.env'; $envDst = Join-Path $src 'web\.env'
if (-not (Test-Path $envDst)) {
    if (-not (Test-Path $envSrc)) { throw "No .env at $envSrc - create $envDst first." }
    Copy-Item $envSrc $envDst
    Write-Host "Copied .env into the deploy clone."
}
$certsSrc = Join-Path $DevWeb 'certs'; $certsDst = Join-Path $src 'web\certs'
if ((Test-Path $certsSrc) -and -not (Test-Path $certsDst)) { Copy-Item $certsSrc $certsDst -Recurse }
if (-not (Test-Path $certsDst)) { New-Item -ItemType Directory -Path $certsDst | Out-Null }

Copy-Item (Join-Path $PSScriptRoot 'mdhub-autodeploy.ps1') (Join-Path $bin 'mdhub-autodeploy.ps1') -Force
Set-Content (Join-Path $state 'deployed.sha') $LiveSha
Write-Host "Agent installed to $bin; live commit recorded as $($LiveSha.Substring(0,7))."

if ($Cutover) {
    Write-Host 'Rebuilding the live container from the deploy clone...'
    $web = Join-Path $src 'web'
    Run docker @('compose', '--project-directory', $web, '-f', (Join-Path $web 'docker-compose.yml'), 'up', '-d', '--build', '--remove-orphans') | Out-Null
    Start-Sleep 20
    Run docker @('ps', '--filter', 'name=^mdhub$', '--format', '{{.Names}} {{.Status}}')
}

if (-not $NoTask) {
    $ps   = Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $taskArgs = "--headless `"$ps`" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$(Join-Path $bin 'mdhub-autodeploy.ps1')`" -Root `"$Root`""
    $action   = New-ScheduledTaskAction -Execute (Join-Path $env:WINDIR 'System32\conhost.exe') -Argument $taskArgs -WorkingDirectory $Root
    $every    = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes)
    $logon    = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
    $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 30) `
                  -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName 'MDHub AutoDeploy' -Description 'Deploys dawood-myob/MyMDEditor main to cortexa.appitome.au after CI passes. See web/deploy/README.md' `
        -Action $action -Trigger @($every, $logon) -Settings $settings -Principal $principal -Force | Out-Null
    Write-Host "Scheduled task 'MDHub AutoDeploy' registered (every $IntervalMinutes min + at logon)."
}
