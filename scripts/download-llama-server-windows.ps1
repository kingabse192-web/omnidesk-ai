<#
.SYNOPSIS
  Downloads llama-server.exe (llama.cpp) into bin/ so OmniDesk AI can run local GGUF models.
#>
param(
  [string]$OutDir = (Join-Path (Split-Path -Parent $PSScriptRoot) "bin"),
  [string]$Repo = "ggerganov/llama.cpp",
  [switch]$Force
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }

$binExe = Join-Path $OutDir "llama-server.exe"
if (Test-Path $binExe) { if (-not $Force) {
  Write-Host "[OK] llama-server.exe already present at $binExe" -ForegroundColor Green
  exit 0
}}

Write-Host "[*] Querying GitHub for latest llama.cpp release ($Repo)..." -ForegroundColor Cyan
$apiUrl = "https://api.github.com/repos/$Repo/releases/latest"
try {
  $release = Invoke-RestMethod -Uri $apiUrl -Headers @{ "User-Agent" = "OmniDeskAI-Downloader" } -TimeoutSec 20
  $tag = $release.tag_name
  Write-Host "[*] Latest release: $tag" -ForegroundColor Green
} catch {
  Write-Warning "Could not query GitHub API ($($_.Exception.Message))."
  Write-Host "Please download llama-server.exe manually and place it at:" -ForegroundColor Yellow
  Write-Host "  $binExe" -ForegroundColor Yellow
  Write-Host "Get it from: https://github.com/$Repo/releases" -ForegroundColor Yellow
  exit 1
}

# Pick the best Windows asset (zip/exe).
$asset = $null
if ($release -and $release.assets) {
  $candidates = $release.assets | Where-Object { $_.name -match 'win' -and ($_.name -match '\.(zip|7z|exe)$') } | Sort-Object { 
    if ($_.name -like '*server*') { 3 } 
    elseif ($_.name -match 'x64|x86_64|amd64') { 2 } 
    else { 1 } 
  } -Descending
  if ($candidates) { $asset = $candidates[0] }
}

if (-not $asset) {
  Write-Warning "No matching Windows asset found in release metadata."
  Write-Host "Please download llama-server.exe manually and place it at:" -ForegroundColor Yellow
  Write-Host "  $binExe" -ForegroundColor Yellow
  Write-Host "Get it from: https://github.com/$Repo/releases" -ForegroundColor Yellow
  exit 1
}

Write-Host "[*] Downloading: $($asset.name)" -ForegroundColor Cyan
$tmpZip = Join-Path $env:TEMP "llama-server-$tag.zip"
Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $tmpZip -TimeoutSec 120

Write-Host "[*] Extracting llama-server.exe..." -ForegroundColor Cyan
$extractDir = Join-Path $env:TEMP "llama-extract"
if (Test-Path $extractDir) { Remove-Item -Recurse -Force $extractDir }
Expand-Archive -Path $tmpZip -DestinationPath $extractDir -Force

$found = Get-ChildItem -Path $extractDir -Recurse -Filter "llama-server.exe" | Select-Object -First 1
if (-not $found) {
  Write-Error "llama-server.exe not found inside the downloaded archive."
  exit 1
}

Copy-Item -Path $found.FullName -Destination $binExe -Force
Write-Host "[OK] llama-server.exe installed to $binExe" -ForegroundColor Green
Write-Host ""
Write-Host "Next: Restart OmniDesk AI (RUN-ON-WINDOWS.bat), then in GGUF Models -> llama-server Setup set:" -ForegroundColor Cyan
Write-Host "  Binary path: $binExe" -ForegroundColor Cyan
Write-Host "Then select your .gguf model and click Load / Load Weights." -ForegroundColor Cyan
