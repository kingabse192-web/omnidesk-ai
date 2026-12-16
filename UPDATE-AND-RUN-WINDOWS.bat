@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title OmniDesk AI - Update and Run

echo ==========================================
echo   OmniDesk AI - Update and Run (Windows)
echo ==========================================
echo Folder: %CD%
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was not found in PATH.
  echo Install Node.js 20+ from https://nodejs.org/ then try again.
  echo.
  pause
  exit /b 1
)

echo [OK] Node:
node -v
echo [OK] npm:
call npm -v
echo.

REM --- Optional git update (only if this folder is a git repo) ---
if exist ".git\" (
  where git >nul 2>nul
  if errorlevel 1 (
    echo [WARN] Git repo detected but git is not installed. Skipping update pull.
  ) else (
    echo [*] Checking for updates (git pull --ff-only)...
    call git pull --ff-only
    if errorlevel 1 (
      echo.
      echo [WARN] Git update failed. Continuing with local files.
      echo.
    ) else (
      echo [OK] Git update check complete.
    )
  )
) else (
  echo [INFO] No git repo detected. Skipping git update.
)
echo.

REM --- Install dependencies when needed ---
if not exist "node_modules\" (
  echo [*] Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo [WARN] npm install failed. Retrying with --legacy-peer-deps...
    call npm install --legacy-peer-deps
    if errorlevel 1 (
      echo.
      echo [ERROR] npm install failed.
      pause
      exit /b 1
    )
  )
) else (
  echo [*] Checking dependencies (npm install)...
  call npm install
  if errorlevel 1 (
    echo [WARN] npm install failed. Retrying with --legacy-peer-deps...
    call npm install --legacy-peer-deps
    if errorlevel 1 (
      echo.
      echo [ERROR] npm install failed.
      pause
      exit /b 1
    )
  )
)

echo.
echo [*] Starting OmniDesk AI...
echo     (This window stays open to show logs/errors.)
echo.
call npm run electron:dev
set EXITCODE=%ERRORLEVEL%

echo.
if not "%EXITCODE%"=="0" (
  echo [ERROR] OmniDesk AI exited with code %EXITCODE%.
) else (
  echo [INFO] OmniDesk AI process exited.
)
echo.
pause
exit /b %EXITCODE%
