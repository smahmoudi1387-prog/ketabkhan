param(
  [switch]$BuildOnly,
  [switch]$NoBuild
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$DesktopDir = Join-Path $RepoRoot "desktop"
$DevExe = Join-Path $DesktopDir "target\debug\KetabkhanPro.exe"

if (-not $NoBuild) {
  Write-Host "[Ketabkhan Dev] Building lightweight WebView2 dev binary..." -ForegroundColor Cyan
  Push-Location $DesktopDir
  try {
    cargo build
    if ($LASTEXITCODE -ne 0) { throw "cargo build failed with exit code $LASTEXITCODE" }
  } finally {
    Pop-Location
  }
}

if (-not (Test-Path $DevExe)) {
  throw "Dev executable not found at $DevExe. Run without -NoBuild first."
}

if ($BuildOnly) {
  Write-Host "[Ketabkhan Dev] Build complete: $DevExe" -ForegroundColor Green
  exit 0
}

Write-Host "[Ketabkhan Dev] Launching with Live Reload + DevTools (F12)..." -ForegroundColor Green
Write-Host "  Web Dir: $RepoRoot" -ForegroundColor DarkGray
Write-Host "  Edit index.html / style.css / schedule.js / ai.js / app.js and save to reload live!" -ForegroundColor DarkGray
& $DevExe --dev --web-dir $RepoRoot
