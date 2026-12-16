@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title OmniDesk AI - Build Installer

echo ==========================================
echo   OmniDesk AI - Build Windows Installer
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

if not exist "node_modules\" (
  echo [*] Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo.
    echo [WARN] npm install failed. Retrying with --legacy-peer-deps...
    call npm install --legacy-peer-deps
    if errorlevel 1 (
      echo.
      echo [ERROR] npm install failed.
      echo.
      pause
      exit /b 1
    )
  )
)

echo.
echo [*] Building Windows installer...
call npm run package:win
set EXITCODE=%ERRORLEVEL%

echo.
if not "%EXITCODE%"=="0" (
  echo [ERROR] Build failed with code %EXITCODE%.
) else (
  echo [OK] Installer built. Check the release\ folder.
)
echo.
pause
exit /b %EXITCODE%
