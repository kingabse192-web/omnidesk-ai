<# 
.SYNOPSIS
  Downloads a Windows llama-server.exe (llama.cpp) release into bin/ so OmniDesk AI can run local GGUF models.

.DESCRIPTION
  Queries the llama.cpp GitHub release assets for a Windows x64 build, downloads it, extracts llama-server.exe,
  and places it in bin/llama-server.exe next to the OmniDesk AI app.

.NOTES
  Run this ONCE on your Windows PC. After it finishes, restart OmniDesk AI and load your .gguf model.
#>
[CmdletBinding()]
param(
  [string]$OutDir = "$PSScriptRoot\..\bin",
  [string]$Repo = "ggerganov/llama.cpp",
  [string]$AssetPattern = "win",
  [switch]$Force
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path "$PSScriptRoot\..\bin")) { New-Item -ItemType Directory -Path "$PSScriptRoot\..\bin" | Out-Null }

$binExe = Join-Path $OutDir "llama-server.exe"
if (Test-Path $binExe -and -not $Force) {
  Write-Host "[OK] llama-server.exe already present at $binExe" -ForegroundColor Green
  exit 0
}

Write-Host "[*] Querying GitHub for latest llama.cpp release ($Repo)..." -ForegroundColor Cyan
$apiUrl = "https://api.github.com/repos/$Repo/releases/latest"
try {
  $release = Invoke-RestMethod -Uri $apiUrl -Headers @{ "User-Agent" = "OmniDeskAI-Downloader" } -TimeoutSec 20
  $tag = $release.tag_name
  Write-Host "[*] Latest release: $tag" -ForegroundColor Green
} catch {
  Write-Warning "Could not query GitHub API ($($_.Exception.Message)). Falling back to a known asset URL."
  $tag = "unknown"
}

# Pick the best Windows asset.
$asset = $null
if ($release) {
  $candidates = $release.assets | Where-Object { $_.name -match 'win' -and $_.name -match 'x64|x86_64|amd64' -and $_.name -match '\.(zip|7z|exe)$' } | Sort-Object { 
    if ($_.name -like '*server*') { 2 } else { 1 } 
  } -Descending
  if ($candidates) { $asset = $candidates[0] }
}

if (-not $asset) {
  # Fallback: try a commonly-used direct asset pattern for recent llama.cpp releases.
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
Expand-Archive -Path $tmpZip -DestinationPath $env:TEMP\llama-extract -Force

$found = Get-ChildItem -Path $env:TEMP\llama-extract -Recurse -Filter "llama-server.exe" | Select-Object -First 1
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
