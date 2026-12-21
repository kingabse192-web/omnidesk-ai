@echo off
setlocal enabledelayedexpansion
title OmniDesk AI — Windows Launcher

echo =====================================================================
echo                     OmniDesk AI Windows Launcher
echo =====================================================================
echo.

cd /d "%~dp0"

:: --- GitHub update check (runs every launch) ---
if exist "%~dp0CHECK-FOR-UPDATES-WINDOWS.bat" (
  call "%~dp0CHECK-FOR-UPDATES-WINDOWS.bat"
  if errorlevel 2 exit /b 2
)

:: Check Node.js
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Node.js is not found in your system PATH.
    echo Please install Node.js (v18 or v20 LTS) from https://nodejs.org/
    pause
    exit /b 1
)

:: Check Python
where python >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Python is not found in your system PATH.
    echo Please install Python 3.10+ from https://www.python.org/
    echo NOTE: Ensure "Add Python to PATH" is checked during installation.
    pause
    exit /b 1
)

:: Check dependencies
if not exist "node_modules" (
    echo [*] First-time setup detected: Installing npm dependencies...
    call npm install
    if %errorlevel% neq 0 (
        echo [ERROR] npm install failed. Review the output above.
        pause
        exit /b 1
    )
    echo [+] npm dependencies installed successfully.
    echo.
)

:MENU
echo Please select an operation mode:
echo.
echo   [1] Start Full System (Desktop Companion + Web Application)  [RECOMMENDED]
echo   [2] Start Desktop Companion Only (Port 8765)
echo   [3] Start Web Application Only (Port 3000)
echo   [4] Run System & Hardware Diagnostics (diagnose_windows.py)
echo   [5] Build and Launch Native Electron Desktop Window
echo   [6] Exit
echo.
set /p "CHOICE=Enter choice (1-6): "

if "%CHOICE%"=="1" goto START_FULL
if "%CHOICE%"=="2" goto START_COMPANION
if "%CHOICE%"=="3" goto START_WEB
if "%CHOICE%"=="4" goto RUN_DIAGNOSTICS
if "%CHOICE%"=="5" goto START_ELECTRON
if "%CHOICE%"=="6" exit /b 0

echo Invalid selection. Please choose 1-6.
echo.
goto MENU

:START_FULL
echo.
echo [*] Launching Desktop Companion in a dedicated console window...
start "OmniDesk AI — Desktop Companion" cmd /k "cd local-agent && call start.bat"

echo [*] Waiting 3 seconds for Companion initialization...
timeout /t 3 /nobreak >nul

echo [*] Starting OmniDesk Application on http://localhost:3000...
start "" "http://localhost:3000"
call npm run dev
goto END

:START_COMPANION
echo.
echo [*] Starting Desktop Companion directly...
cd local-agent
call start.bat
cd ..
goto END

:START_WEB
echo.
echo [*] Starting OmniDesk Web Application...
start "" "http://localhost:3000"
call npm run dev
goto END

:RUN_DIAGNOSTICS
echo.
echo [*] Running OmniDesk AI Windows System Diagnostics...
python diagnose_windows.py
echo.
pause
goto MENU

:START_ELECTRON
echo.
echo [*] Building React UI, Node backend, and Electron bundles...
call npm run build && call npm run build:server && call npm run build:electron
if %errorlevel% neq 0 (
    echo [ERROR] Build failed. Review errors above.
    pause
    goto MENU
)
echo [*] Launching Desktop Companion in background...
start "OmniDesk AI — Desktop Companion" cmd /k "cd local-agent && call start.bat"
timeout /t 3 /nobreak >nul
echo [*] Launching Electron Native Window (OMNIDESK_EXTERNAL_COMPANION=1)...
set "OMNIDESK_EXTERNAL_COMPANION=1"
call npx electron dist-electron/main.cjs
goto END

:END
