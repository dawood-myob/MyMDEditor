<#
.SYNOPSIS
  MDHub pull-based continuous deployment agent (Windows + Docker Desktop).

.DESCRIPTION
  Run every couple of minutes by the "MDHub AutoDeploy" scheduled task
  (see install-autodeploy.ps1). Each run:
    1. git fetch the deploy clone ($Root\src) - an isolated clone, never your dev folder.
    2. Exit quietly if origin/main is already deployed (or already failed).
    3. If the new commits do not touch web/, just record the new SHA (no rebuild).
    4. Wait until the "MDHub CI" GitHub Actions workflow has succeeded for that SHA
       (skipped only for commits that predate the workflow).
    5. Back up the mdhub-data volume, tag the running image as mdhub:rollback,
       check out the commit and run `docker compose up -d --build`.
    6. Health-check the container and http://localhost:3040/api/health.
       On failure: restore the previous code + image, restart it, and remember
       the bad SHA so it is not retried until a newer commit arrives.

  Nothing reaches into this PC from outside: the agent only makes outbound calls
  to GitHub, so it works behind the Cloudflare Tunnel unchanged.

.PARAMETER SkipCiGate
  Deploy without waiting for CI (manual emergency use).
.PARAMETER Force
  Redeploy origin/main even if it is already deployed or previously failed.
#>
[CmdletBinding()]
param(
    [string]$Root        = 'C:\docker\mdhub',
    [string]$Repo        = 'dawood-myob/MyMDEditor',
    [string]$Branch      = 'main',
    [string]$Workflow    = 'mdhub-ci.yml',
    [string]$HealthUrl   = 'http://localhost:3040/api/health',
    [string]$Container   = 'mdhub',
    [string]$Image       = 'mdhub:latest',
    [string]$DataVolume  = 'mdhub-data',
    [int]   $KeepBackups = 10,
    [int]   $HealthTimeoutSec = 180,
    [switch]$SkipCiGate,
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
$src      = Join-Path $Root 'src'
$web      = Join-Path $src  'web'
$stateDir = Join-Path $Root 'state'
$backups  = Join-Path $Root 'backups'
$logFile  = Join-Path $stateDir 'autodeploy.log'
$deployedFile = Join-Path $stateDir 'deployed.sha'
$failedFile   = Join-Path $stateDir 'failed.sha'
$pendingFile  = Join-Path $stateDir 'pending.sha'
foreach ($d in @($stateDir, $backups)) { if (-not (Test-Path $d)) { New-Item -ItemType Directory -Path $d | Out-Null } }

function Write-Log([string]$msg, [string]$level = 'INFO') {
    $line = '{0} [{1}] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $level, $msg
    Add-Content -Path $logFile -Value $line -Encoding UTF8
    Write-Host $line
    # keep the log from growing forever
    if ((Get-Item $logFile).Length -gt 2MB) {
        Get-Content $logFile -Tail 4000 | Set-Content "$logFile.tmp" -Encoding UTF8
        Move-Item "$logFile.tmp" $logFile -Force
    }
}

# Run a native command; returns its output, throws on non-zero exit.
# (PowerShell 5.1 turns native stderr into errors under 'Stop', so relax it here.)
function Invoke-Native([string]$exe, [string[]]$arguments, [switch]$AllowFail) {
    $old = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try {
        $out = & $exe @arguments 2>&1 | ForEach-Object { "$_" }
        $code = $LASTEXITCODE
    } finally { $ErrorActionPreference = $old }
    if ($code -ne 0 -and -not $AllowFail) {
        throw "$exe $($arguments -join ' ') failed (exit $code): $(($out | Select-Object -Last 15) -join "`n")"
    }
    return ,$out
}
function Invoke-Git([string[]]$a, [switch]$AllowFail) { Invoke-Native 'git.exe' (@('-C', $src) + $a) -AllowFail:$AllowFail }
function Read-State([string]$f) { if (Test-Path $f) { (Get-Content $f -Raw).Trim() } else { '' } }

function Get-CiConclusion([string]$sha) {
    $uri = "https://api.github.com/repos/$Repo/actions/workflows/$Workflow/runs?head_sha=$sha&event=push&per_page=5"
    $headers = @{ 'User-Agent' = 'mdhub-autodeploy'; 'Accept' = 'application/vnd.github+json' }
    if ($env:MDHUB_GITHUB_TOKEN) { $headers['Authorization'] = "Bearer $($env:MDHUB_GITHUB_TOKEN)" }
    $resp = Invoke-RestMethod -Uri $uri -Headers $headers -TimeoutSec 30
    $run = $resp.workflow_runs | Sort-Object { [datetime]$_.created_at } -Descending | Select-Object -First 1
    if (-not $run) { return 'missing' }
    if ($run.status -ne 'completed') { return 'running' }
    return [string]$run.conclusion   # success | failure | cancelled | ...
}

function Wait-Healthy {
    $deadline = (Get-Date).AddSeconds($HealthTimeoutSec)
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 5
        $state = (Invoke-Native 'docker' @('inspect', '--format', '{{.State.Status}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}', $Container) -AllowFail) -join ''
        if ($state -like 'running|healthy*') {
            try {
                $r = Invoke-WebRequest -Uri $HealthUrl -UseBasicParsing -TimeoutSec 10
                if ($r.StatusCode -eq 200) { return $true }
            } catch { }
        }
        if ($state -like 'exited*' -or $state -like '*unhealthy') { return $false }
    }
    return $false
}

function Invoke-Compose([string[]]$extra) {
    Invoke-Native 'docker' (@('compose', '--project-directory', $web, '-f', (Join-Path $web 'docker-compose.yml'), 'up', '-d') + $extra) | Out-Null
}

# ---- single instance -------------------------------------------------------
$mutex = New-Object System.Threading.Mutex($false, 'Local\MDHubAutoDeploy')
if (-not $mutex.WaitOne(0)) { Write-Host 'Another deploy is running; exiting.'; exit 0 }

try {
    if (-not (Test-Path (Join-Path $src '.git'))) { throw "Deploy clone not found at $src - run install-autodeploy.ps1 first." }

    Invoke-Git @('fetch', '--quiet', 'origin', $Branch) | Out-Null
    $target   = ((Invoke-Git @('rev-parse', "origin/$Branch")) -join '').Trim()
    $deployed = Read-State $deployedFile
    $failed   = Read-State $failedFile
    $short    = $target.Substring(0, 7)

    if (-not $Force) {
        if ($target -eq $deployed) { exit 0 }
        if ($target -eq $failed)   { exit 0 }   # wait for a newer commit
    }

    # Only rebuild when something under web/ changed.
    if ($deployed -and -not $Force) {
        $changed = Invoke-Git @('diff', '--name-only', $deployed, $target, '--', 'web/') -AllowFail
        if (-not ($changed | Where-Object { $_ })) {
            Invoke-Git @('reset', '--quiet', '--hard', $target) | Out-Null
            Set-Content $deployedFile $target
            Write-Log "$short has no changes under web/; recorded without redeploying."
            exit 0
        }
    }

    # ---- CI gate -----------------------------------------------------------
    $hasWorkflow = $true
    Invoke-Git @('cat-file', '-e', "${target}:.github/workflows/$Workflow") -AllowFail | Out-Null
    if ($LASTEXITCODE -ne 0) { $hasWorkflow = $false }
    if ($SkipCiGate) {
        Write-Log "$short CI gate skipped by -SkipCiGate." 'WARN'
    } elseif ($hasWorkflow) {
        $ci = Get-CiConclusion $target
        if ($ci -in @('missing', 'running', 'queued')) {
            if ((Read-State $pendingFile) -ne "wait-$target") { Write-Log "$short waiting for CI ($ci)."; Set-Content $pendingFile "wait-$target" }
            exit 0
        }
        if ($ci -ne 'success') {
            # Not marked as failed: a re-run of the workflow on GitHub can still turn this green,
            # so keep re-checking (log only once per SHA).
            if ((Read-State $pendingFile) -ne "ci-$ci-$target") {
                Write-Log "$short CI finished with '$ci'; not deploying. Re-run the workflow on GitHub or push a fix." 'WARN'
                Set-Content $pendingFile "ci-$ci-$target"
            }
            exit 0
        }
        Write-Log "$short CI passed."
    } else {
        Write-Log "$short predates $Workflow; deploying without CI gate." 'WARN'
    }

    $subject = ((Invoke-Git @('log', '-1', '--format=%s', $target)) -join '').Trim()
    Write-Log "Deploying $short '$subject' (previous: $(if ($deployed) { $deployed.Substring(0,7) } else { 'none' }))."

    # ---- backup data volume -----------------------------------------------
    $ts = Get-Date -Format 'yyyyMMdd-HHmmss'
    Invoke-Native 'docker' @('run', '--rm', '-v', "${DataVolume}:/data:ro", '-v', "${backups}:/backup", 'alpine', 'tar', 'czf', "/backup/$DataVolume-$ts-pre-$short.tgz", '-C', '/data', '.') | Out-Null
    Get-ChildItem $backups -Filter "$DataVolume-*.tgz" | Sort-Object LastWriteTime -Descending | Select-Object -Skip $KeepBackups | Remove-Item -Force
    Write-Log "Backed up $DataVolume to backups\$DataVolume-$ts-pre-$short.tgz"

    # ---- keep current image for rollback ----------------------------------
    $haveRollback = $false
    Invoke-Native 'docker' @('image', 'inspect', $Image) -AllowFail | Out-Null
    if ($LASTEXITCODE -eq 0) { Invoke-Native 'docker' @('tag', $Image, 'mdhub:rollback') | Out-Null; $haveRollback = $true }

    # ---- deploy ------------------------------------------------------------
    $ok = $false
    try {
        Invoke-Git @('reset', '--quiet', '--hard', $target) | Out-Null
        Invoke-Compose @('--build', '--remove-orphans')
        $ok = Wait-Healthy
        if (-not $ok) { Write-Log "$short did not become healthy within $HealthTimeoutSec s." 'ERROR' }
    } catch {
        Write-Log "$short deploy failed: $($_.Exception.Message)" 'ERROR'
    }

    if ($ok) {
        Set-Content $deployedFile $target
        Remove-Item $failedFile, $pendingFile -ErrorAction SilentlyContinue
        # drop superseded, now-untagged mdhub images (only ones built by this compose project)
        Invoke-Native 'docker' @('image', 'prune', '-f', '--filter', 'label=com.docker.compose.project=mdhub') -AllowFail | Out-Null
        Write-Log "Deployed $short successfully; $HealthUrl is healthy."
        exit 0
    }

    # ---- rollback ----------------------------------------------------------
    Set-Content $failedFile $target
    $logs = (Invoke-Native 'docker' @('logs', '--tail', '30', $Container) -AllowFail) -join "`n"
    Write-Log "Container logs:`n$logs" 'ERROR'
    if ($deployed) { Invoke-Git @('reset', '--quiet', '--hard', $deployed) -AllowFail | Out-Null }
    if ($haveRollback) {
        Invoke-Native 'docker' @('tag', 'mdhub:rollback', $Image) | Out-Null
        Invoke-Compose @('--no-build')
        if (Wait-Healthy) { Write-Log "Rolled back to $(if ($deployed) { $deployed.Substring(0,7) } else { 'previous image' }); site is healthy again." 'WARN' }
        else { Write-Log 'Rollback did not become healthy - manual attention needed.' 'ERROR' }
    } else {
        Write-Log 'No previous image to roll back to - manual attention needed.' 'ERROR'
    }
    exit 1
}
catch {
    Write-Log "Agent error: $($_.Exception.Message)" 'ERROR'
    exit 1
}
finally {
    $mutex.ReleaseMutex()
    $mutex.Dispose()
}
