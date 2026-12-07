@echo off
setlocal
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Node.js 22 or later is needed. Install Node.js, then run this file again.
  pause
  exit /b 1
)
node "%~dp0serve.mjs" --open
if errorlevel 1 (
  pause
  exit /b 1
)
