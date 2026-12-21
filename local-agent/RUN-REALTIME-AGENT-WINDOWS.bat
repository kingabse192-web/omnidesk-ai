@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

:: --- GitHub update check (runs every launch) ---
if exist "%~dp0..\CHECK-FOR-UPDATES-WINDOWS.bat" (
  call "%~dp0..\CHECK-FOR-UPDATES-WINDOWS.bat"
  if errorlevel 2 exit /b 2
) else if exist "%~dp0CHECK-FOR-UPDATES-WINDOWS.bat" (
  call "%~dp0CHECK-FOR-UPDATES-WINDOWS.bat"
  if errorlevel 2 exit /b 2
)

echo =====================================================================
echo   OmniDesk AI - Real-Time Screen Capture ^> Action Loop (Windows)
echo =====================================================================
echo.

where python >nul 2>nul
if %errorlevel% neq 0 (
  echo [ERROR] Python not found. Install Python 3.10+ and retry.
  pause
  exit /b 1
)

if not exist "venv" (
  echo [*] Creating venv...
  python -m venv venv
)

call venv\Scripts\activate.bat
python -m pip install --quiet --upgrade pip
pip install -r requirements.txt

echo.
echo Safety: Press ESC twice to emergency-stop. Move mouse manually to take control.
echo.
set /p GOAL=Enter goal (or leave blank to type inside app): 

if "%GOAL%"=="" (
  python realtime\screen_capture_action_loop.py --provider llamacpp --endpoint http://127.0.0.1:8089/v1/chat/completions --model local-vision
) else (
  python realtime\screen_capture_action_loop.py --provider llamacpp --endpoint http://127.0.0.1:8089/v1/chat/completions --model local-vision --goal "%GOAL%"
)

echo.
pause
