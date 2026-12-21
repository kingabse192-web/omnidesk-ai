@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"

set "REPO=kingabse192-web/omnidesk-ai"
set "VERSION_FILE=.omni_version"

echo.
echo [Update Check] Checking GitHub for latest version...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference='Stop';" ^
  "try {" ^
  "  $repo='%REPO%';" ^
  "  $r = Invoke-RestMethod -Uri ('https://api.github.com/repos/' + $repo + '/releases/latest') -Headers @{ 'User-Agent'='OmniDeskAI-Updater' } -TimeoutSec 8;" ^
  "  $latest = [string]$r.tag_name;" ^
  "  $local = '';" ^
  "  if (Test-Path '%VERSION_FILE%') { $local = (Get-Content '%VERSION_FILE%' -Raw).Trim() }" ^
  "  if (-not $local -and (Test-Path 'package.json')) { try { $pj = Get-Content 'package.json' -Raw | ConvertFrom-Json; $local = [string]$pj.version } catch {} }" ^
  "  Write-Host ('[Update Check] Latest GitHub release: ' + $latest);" ^
  "  if ($local) { Write-Host ('[Update Check] Local version:        ' + $local); }" ^
  "  if ($latest -and $local -and ($latest -ne $local)) {" ^
  "    Write-Host '';" ^
  "    Write-Host '==========================================' -ForegroundColor Yellow;" ^
  "    Write-Host ('  UPDATE AVAILABLE: ' + $local + ' -> ' + $latest) -ForegroundColor Yellow;" ^
  "    Write-Host '==========================================' -ForegroundColor Yellow;" ^
  "    Write-Host 'Run UPDATE-AND-RUN-WINDOWS.bat to update (git pull), or download the latest release.' -ForegroundColor Yellow;" ^
  "    Write-Host ('Release: https://github.com/' + $repo + '/releases/latest');" ^
  "    exit 2;" ^
  "  } elseif ($latest) {" ^
  "    Write-Host '[Update Check] You are up to date.' -ForegroundColor Green;" ^
  "    exit 0;" ^
  "  } else {" ^
  "    Write-Host '[Update Check] Could not determine latest release.';" ^
  "    exit 1;" ^
  "  }" ^
  "} catch {" ^
  "  Write-Host ('[Update Check] Skipped (no internet / GitHub unreachable): ' + $_.Exception.Message) -ForegroundColor DarkGray;" ^
  "  exit 1;" ^
  "}"

set "UPDATE_EXIT=%ERRORLEVEL%"
if "%UPDATE_EXIT%"=="2" (
  echo.
  choice /C YN /N /M "Continue with current version anyway? [Y/N]: "
  if errorlevel 2 (
    echo.
    echo Update cancelled startup. Use UPDATE-AND-RUN-WINDOWS.bat or pull latest from GitHub.
    pause
    exit /b 2
  )
)
echo.
exit /b 0
