@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0.."

echo =====================================================================
echo   OmniDesk AI - Download llama-server.exe (Windows)
echo =====================================================================
echo.

where powershell >nul 2>nul
if %errorlevel% neq 0 (
  echo [ERROR] PowerShell not found.
  pause
  exit /b 1
)

echo [*] This will download llama-server.exe (llama.cpp) from GitHub into bin\
echo     so OmniDesk AI can run your local .gguf models.
echo.
set /p CONFIRM="Proceed? (Y/N): "
if /i not "%CONFIRM%"=="Y" (
  echo Cancelled. You can place llama-server.exe in bin\ manually.
  pause
  exit /b 0
)

powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\download-llama-server-windows.ps1"
if %errorlevel% neq 0 (
  echo.
  echo [ERROR] Download failed. See output above.
  echo You can also download llama-server.exe manually from:
  echo   https://github.com/ggerganov/llama.cpp/releases
  echo Place it at: bin\llama-server.exe
  pause
  exit /b 1
)

echo.
echo [DONE] You can now run RUN-ON-WINDOWS.bat and load your GGUF model.
pause
