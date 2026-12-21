@echo off
setlocal enabledelayedexpansion

echo =====================================================================
echo       OmniDesk AI — Windows Desktop Companion Launcher
echo =====================================================================
echo.

cd /d "%~dp0"

:: --- GitHub update check (runs every launch) ---
if exist "%~dp0..\CHECK-FOR-UPDATES-WINDOWS.bat" (
  call "%~dp0..\CHECK-FOR-UPDATES-WINDOWS.bat"
  if errorlevel 2 exit /b 2
) else if exist "%~dp0CHECK-FOR-UPDATES-WINDOWS.bat" (
  call "%~dp0CHECK-FOR-UPDATES-WINDOWS.bat"
  if errorlevel 2 exit /b 2
)

:: 1. Verify Python Installation
where python >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Python 3.10+ was not found in your system PATH.
    echo Please install Python 3.10 or newer from https://www.python.org/
    echo NOTE: Ensure "Add Python to PATH" is checked during installation.
    echo.
    pause
    exit /b 1
)

python -c "import sys; exit(0 if sys.version_info >= (3, 10) else 1)" >nul 2>nul
if %errorlevel% neq 0 (
    echo [WARNING] Python version detected is older than 3.10.
    echo OmniDesk AI Companion operates best on Python 3.10 or 3.11+.
    echo.
)

:: 2. Setup Virtual Environment
if not exist "venv" (
    echo [*] Creating isolated Python virtual environment (venv)...
    python -m venv venv
    if %errorlevel% neq 0 (
        echo [ERROR] Failed to create virtual environment. Check Python permissions.
        pause
        exit /b 1
    )
    echo [+] Virtual environment created.
)

echo [*] Activating virtual environment...
call venv\Scripts\activate.bat
if %errorlevel% neq 0 (
    echo [ERROR] Failed to activate venv.
    pause
    exit /b 1
)

:: 3. Install / Verify Requirements
echo [*] Checking Python dependencies...
python -m pip install --quiet --upgrade pip
pip install -r requirements.txt
if %errorlevel% neq 0 (
    echo [ERROR] Failed to install required Python packages.
    echo Review the error output above and check your network connection.
    pause
    exit /b 1
)
echo [+] All desktop dependencies verified.

:: 4. Verify Local Ports
netstat -ano | findstr ":8765" | findstr "LISTENING" >nul 2>nul
if %errorlevel% equ 0 (
    curl -s http://127.0.0.1:8765/health | findstr "ok" >nul 2>nul
    if !errorlevel! equ 0 (
        echo [INFO] OmniDesk Desktop Companion is already running and healthy on 127.0.0.1:8765.
        echo        Keeping existing instance active.
        exit /b 0
    )
    echo [WARNING] Port 8765 is already in use by another process.
    echo If another service occupies 8765, stop it before starting the companion.
    pause
    exit /b 1
)

if "%LLAMA_SERVER_PORT%"=="" set LLAMA_SERVER_PORT=8089
if "%OMNIDESK_DATA_DIR%"=="" set OMNIDESK_DATA_DIR=%APPDATA%\OmniDesk AI

:: 5. Check Optional llama-server.exe
where llama-server.exe >nul 2>nul
if %errorlevel% neq 0 (
    if not exist "..\bin\llama-server.exe" if not exist "llama-server.exe" (
        echo [INFO] llama-server.exe not detected in PATH.
        echo        Local CPU/GPU GGUF models will use port %LLAMA_SERVER_PORT% once llama.cpp binaries are placed in bin\llama-server.exe:
        echo        https://github.com/ggerganov/llama.cpp/releases
        echo.
    )
)

:: 6. Launch Companion
echo.
echo =====================================================================
echo [*] Starting OmniDesk Companion on http://127.0.0.1:8765
echo [*] Managed Data Dir: %OMNIDESK_DATA_DIR%
echo [*] Local llama-server Target Port: %LLAMA_SERVER_PORT%
echo [*] Token Authentication: Synced via companion.secret / OMNIDESK_COMPANION_TOKEN
echo [*] Bound strictly to loopback interface 127.0.0.1
echo [*] Press CTRL+C at any time to gracefully stop the companion.
echo =====================================================================
echo.

python -m uvicorn main:app --host 127.0.0.1 --port 8765 --log-level info

if %errorlevel% neq 0 (
    echo.
    echo [ERROR] Desktop companion terminated with error code %errorlevel%.
    pause
)
