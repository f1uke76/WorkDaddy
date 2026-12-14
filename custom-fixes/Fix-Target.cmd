@echo off
setlocal
cd /d "%~dp0"
if not exist "%~dp0scripts\runtime\node\node.exe" (
  echo [ERROR] bundled node runtime not found.
  pause
  exit /b 1
)
"%~dp0scripts\runtime\node\node.exe" "%~dp0fix-target.js"
echo.
pause
