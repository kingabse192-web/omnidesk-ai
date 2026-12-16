@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title OmniDesk AI - Diagnose

echo ==========================================
echo   OmniDesk AI - Windows Diagnose
echo ==========================================
echo Folder: %CD%
echo.
echo --- System ---
ver
echo.
echo --- Node ---
where node
node -v
echo.
echo --- NPM ---
where npm
call npm -v
echo.
echo --- Python (optional, for companion) ---
where python
python --version
echo.
echo --- Project files ---
if exist package.json (echo [OK] package.json) else (echo [MISSING] package.json)
if exist server.ts (echo [OK] server.ts) else (echo [MISSING] server.ts)
if exist electron\main.ts (echo [OK] electron\main.ts) else (echo [MISSING] electron\main.ts)
if exist local-agent\start.bat (echo [OK] local-agent\start.bat) else (echo [MISSING] local-agent\start.bat)
if exist node_modules\ (echo [OK] node_modules exists) else (echo [INFO] node_modules missing - first run will install)
echo.
echo Done.
pause
exit /b 0
