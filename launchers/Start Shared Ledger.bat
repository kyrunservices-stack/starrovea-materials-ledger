@echo off
rem Windows: double-click to run ONE shared ledger for several operators.
rem Everyone on the same network opens http://<this-computer's-IP>:8080
rem and enters the access code you choose below.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the LTS version from https://nodejs.org and try again.
  pause
  exit /b 1
)
set /p LEDGER_PASSCODE=Choose an access code (at least 8 characters):
if "%PORT%"=="" set PORT=8080
echo Other operators on this network open http://THIS-COMPUTER-IP:%PORT%  (find the IP with: ipconfig)
start "" "http://localhost:%PORT%"
node server.js
pause
