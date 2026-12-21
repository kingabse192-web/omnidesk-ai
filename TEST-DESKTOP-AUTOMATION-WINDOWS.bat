@echo off
cd /d "%~dp0"
echo Running real desktop automation test (requires local-agent running)...
powershell -ExecutionPolicy Bypass -File "%~dp0TEST-DESKTOP-AUTOMATION-WINDOWS.ps1"
echo.
pause
