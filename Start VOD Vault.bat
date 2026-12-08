@echo off
rem Opens VOD Vault as a desktop app. (The Desktop icon does the same thing.)
cd /d "%~dp0"
if exist "node_modules\electron\dist\electron.exe" (
  start "" "node_modules\electron\dist\electron.exe" "%~dp0."
) else (
  echo Electron not installed - opening in your browser instead.
  node server.js --open
  pause
)
