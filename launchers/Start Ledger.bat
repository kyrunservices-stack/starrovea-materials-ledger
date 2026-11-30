@echo off
rem Windows: double-click to start the ledger on this computer (local mode).
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the LTS version from https://nodejs.org and try again.
  pause
  exit /b 1
)
if "%PORT%"=="" set PORT=8080
start "" "http://localhost:%PORT%"
node server.js
pause
