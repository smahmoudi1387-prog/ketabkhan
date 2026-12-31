param(
  [string]$Version = "1.0.0",
  [switch]$SkipRustBuild
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$DesktopDir = Join-Path $RepoRoot "desktop"
$DistDir = Join-Path $RepoRoot "dist"
$StageDir = Join-Path $DistDir "stage"
$StageWebDir = Join-Path $StageDir "web"
$ReleaseExe = Join-Path $DesktopDir "target\release\KetabkhanPro.exe"
$IconPath = Join-Path $DesktopDir "assets\icon.ico"
$WxsPath = Join-Path $DesktopDir "installer\KetabkhanPro.wxs"
$OutMsi = Join-Path $DistDir "KetabkhanPro-$Version-x64.msi"

function Find-WixExe {
  $candidates = @(
    "B:\dev-tools\wix4\tool\tools\net6.0\any\wix.exe",
    (Join-Path $env:USERPROFILE ".dotnet\tools\wix.exe")
  )
  foreach ($c in $candidates) {
    if (Test-Path $c) { return $c }
  }
  $cmd = Get-Command wix -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  throw "WiX 4 (wix.exe) not found. Install via: dotnet tool install --global wix"
}

if (-not $SkipRustBuild) {
  Write-Host "[1/3] Building release desktop binary (KetabkhanPro.exe)..." -ForegroundColor Cyan
  Push-Location $DesktopDir
  try {
    cargo build --release
    if ($LASTEXITCODE -ne 0) { throw "cargo build --release failed ($LASTEXITCODE)" }
  } finally {
    Pop-Location
  }
}

if (-not (Test-Path $ReleaseExe)) {
  throw "Release binary not found at $ReleaseExe"
}

Write-Host "[2/3] Staging application and web assets..." -ForegroundColor Cyan
if (Test-Path $StageDir) { Remove-Item -Recurse -Force $StageDir }
New-Item -ItemType Directory -Force -Path $StageWebDir | Out-Null

Copy-Item $ReleaseExe (Join-Path $StageDir "KetabkhanPro.exe")
foreach ($asset in @("index.html", "style.css", "schedule.js", "ai.js", "sync.js", "app.js")) {
  Copy-Item (Join-Path $RepoRoot $asset) (Join-Path $StageWebDir $asset)
}

Write-Host "[3/3] Packaging Windows MSI installer with WiX 4..." -ForegroundColor Cyan
$WixExe = Find-WixExe
if (Test-Path $OutMsi) { Remove-Item -Force $OutMsi }

& $WixExe build $WxsPath `
  -arch x64 `
  -d "ProductVersion=$Version" `
  -d "StageDir=$StageDir" `
  -d "IconPath=$IconPath" `
  -o $OutMsi

if ($LASTEXITCODE -ne 0) {
  throw "WiX 4 build failed with exit code $LASTEXITCODE"
}

$sizeMb = [Math]::Round((Get-Item $OutMsi).Length / 1MB, 2)
Write-Host ""
Write-Host "MSI built successfully!" -ForegroundColor Green
Write-Host "  File: $OutMsi ($sizeMb MB)" -ForegroundColor Green
