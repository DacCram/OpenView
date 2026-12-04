<#
  Start OpenView locally: API on :8000 (uvicorn --reload) and web on :5173 (vite).
  Usage:  powershell -ExecutionPolicy Bypass -File .\start-local.ps1
  Ctrl+C (or closing the script) stops both processes. Logs: .local-logs\
#>
$ErrorActionPreference = 'Stop'
$Root   = $PSScriptRoot
$ApiDir = Join-Path $Root 'apps\api'
$WebDir = Join-Path $Root 'apps\web'
$LogDir = Join-Path $Root '.local-logs'
$Venv   = Join-Path $ApiDir '.venv'
$Py     = Join-Path $Venv 'Scripts\python.exe'
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

function Stop-Tree([int]$ProcId) {
    if ($ProcId -gt 0) { & taskkill.exe /PID $ProcId /T /F 2>&1 | Out-Null }
}

# --- .env ---
$envFile = Join-Path $Root '.env'
if (-not (Test-Path $envFile)) {
    Copy-Item (Join-Path $Root '.env.example') $envFile
    Write-Host 'Created .env from .env.example (all keys optional).'
}

# --- API venv + deps ---
if (-not (Test-Path $Py)) {
    Write-Host 'Creating apps/api/.venv ...'
    $made = $false
    if (Get-Command py -ErrorAction SilentlyContinue) {
        try { & py -3.12 -m venv $Venv 2>$null; $made = ($LASTEXITCODE -eq 0) } catch { $made = $false }
    }
    if (-not $made) { & python -m venv $Venv }
    if (-not (Test-Path $Py)) { throw 'Failed to create virtualenv (is Python 3.12+ installed?)' }
}
Write-Host 'Installing API requirements (runtime + dev/test) ...'
& $Py -m pip install --disable-pip-version-check -q -r (Join-Path $ApiDir 'requirements-dev.txt')
if ($LASTEXITCODE -ne 0) { throw 'pip install failed' }

# --- Web deps ---
if (-not (Test-Path (Join-Path $WebDir 'node_modules'))) {
    Write-Host 'Installing web dependencies (npm install) ...'
    Push-Location $WebDir
    try { & npm.cmd install; if ($LASTEXITCODE -ne 0) { throw 'npm install failed' } } finally { Pop-Location }
}

$api = $null; $web = $null
try {
    Write-Host 'Starting API on http://localhost:8000 ...'
    $api = Start-Process -FilePath $Py -WorkingDirectory $ApiDir -PassThru -WindowStyle Hidden `
        -ArgumentList @('-m', 'uvicorn', 'openview.main:app', '--host', '127.0.0.1', '--port', '8000', '--reload') `
        -RedirectStandardOutput (Join-Path $LogDir 'api.out.log') -RedirectStandardError (Join-Path $LogDir 'api.err.log')

    Write-Host 'Starting web on http://localhost:5173 ...'
    $web = Start-Process -FilePath 'npm.cmd' -WorkingDirectory $WebDir -PassThru -WindowStyle Hidden `
        -ArgumentList @('run', 'dev', '--', '--host', '127.0.0.1', '--port', '5173', '--strictPort') `
        -RedirectStandardOutput (Join-Path $LogDir 'web.out.log') -RedirectStandardError (Join-Path $LogDir 'web.err.log')

    # --- wait for /api/health ---
    $ready = $false
    for ($i = 0; $i -lt 90; $i++) {
        if ($api.HasExited) { throw "API exited early; see $LogDir\api.err.log" }
        try {
            $r = Invoke-WebRequest -Uri 'http://127.0.0.1:8000/api/health' -UseBasicParsing -TimeoutSec 2
            if ($r.StatusCode -eq 200) { $ready = $true; break }
        } catch { }
        Start-Sleep -Seconds 1
    }
    if (-not $ready) { throw "API did not become healthy in 90s; see $LogDir\api.err.log" }

    Write-Host ''
    Write-Host 'OpenView is running:  http://localhost:5173' -ForegroundColor Green
    Write-Host "API health:           http://localhost:8000/api/health   (logs in $LogDir)"
    Write-Host 'Press Ctrl+C to stop both.'
    while ($true) {
        if ($api.HasExited) { throw "API process exited; see $LogDir\api.err.log" }
        if ($web.HasExited) { throw "Web process exited; see $LogDir\web.err.log" }
        Start-Sleep -Seconds 1
    }
}
finally {
    Write-Host ''
    Write-Host 'Stopping OpenView ...'
    if ($web) { Stop-Tree $web.Id }
    if ($api) { Stop-Tree $api.Id }
}
