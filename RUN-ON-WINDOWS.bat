@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title OmniDesk AI Launcher

echo ==========================================
echo   OmniDesk AI - Windows Launcher
echo ==========================================
echo Folder: %CD%
echo.

REM --- GitHub update check (runs every launch) ---
if exist "%~dp0CHECK-FOR-UPDATES-WINDOWS.bat" (
  call "%~dp0CHECK-FOR-UPDATES-WINDOWS.bat"
  if errorlevel 2 exit /b 2
)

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

REM --- llama-server.exe check (required to run GGUF models) ---
if not exist "bin\llama-server.exe" (
  echo [WARN] bin\llama-server.exe not found.
  echo      GGUF models cannot load/run without llama-server.exe (llama.cpp).
  echo.
  call "%~dp0DOWNLOAD-LLAMA-SERVER-WINDOWS.bat"
  if not exist "bin\llama-server.exe" (
    echo.
    echo [WARN] Continuing without llama-server.exe. GGUF chat will show "binary not found".
    echo      To fix: run DOWNLOAD-LLAMA-SERVER-WINDOWS.bat, or place llama-server.exe in bin\
    echo.
  )
) else (
  echo [OK] llama-server.exe found at bin\llama-server.exe
)

if not exist "node_modules\" (
  echo [*] Installing dependencies (first run, this can take a few minutes)...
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
echo [*] Starting OmniDesk AI (Electron dev build)...
echo     (This window will stay open to show logs/errors.)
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
