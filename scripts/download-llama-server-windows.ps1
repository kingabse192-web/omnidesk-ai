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

Write-Host "[*] Downloading release assets..." -ForegroundColor Cyan

# Collect any zip or exe asset from the release; prefer ones that look like a server/windows build.
$matched = $null
if ($release -and $release.assets) {
  foreach ($a in $release.assets) {
    $lower = $a.name.ToLower()
    if ($lower -match '\.(zip|7z|exe)$') {
      # Prefer assets that mention server or windows
      if ($lower -like '*server*' -or $lower -like '*win*' -or $lower -like '*windows*') { $matched = $a; break }
      # If no server/window asset, keep the first zip/exe we see
      if (-not $matched) { $matched = $a }
    }
  }
}

if (-not $matched) {
  Write-Error "No zip or exe asset found in the release."
  Write-Host "Please download llama-server.exe manually and place it at:" -ForegroundColor Yellow
  Write-Host "  $binExe" -ForegroundColor Yellow
  Write-Host "Get it from: https://github.com/$Repo/releases" -ForegroundColor Yellow
  exit 1
}

if ($matched -ne $null) {
  Write-Host "[*] Downloading: $($matched.name)" -ForegroundColor Cyan
} else {
  Write-Host "[*] Downloading first zip/exe asset: $($matched.name)" -ForegroundColor Cyan
}
$tmpZip = Join-Path $env:TEMP "$($matched.name).zip"
try {
  Invoke-WebRequest -Uri $matched.browser_download_url -OutFile $tmpZip -TimeoutSec 180
} catch {
  Write-Error "Failed to download $($matched.name)."
  exit 1
}

Write-Host "[*] Extracting llama-server.exe..." -ForegroundColor Cyan
$extractDir = Join-Path $env:TEMP "llama-extract"
if (Test-Path $extractDir) { Remove-Item -Recurse -Force $extractDir }
try {
  Expand-Archive -Path $tmpZip -DestinationPath $extractDir -Force
} catch {
  Write-Error "Failed to extract archive."
  exit 1
}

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
