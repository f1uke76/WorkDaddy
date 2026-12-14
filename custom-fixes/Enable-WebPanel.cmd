@echo off
chcp 65001 >nul
title WorkDaddy Web Panel - allow TCP 47832

net session >nul 2>&1
if %errorlevel% neq 0 (
  echo Requesting administrator privileges...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

echo Adding inbound firewall rule for TCP 47832 ...
powershell -NoProfile -Command "New-NetFirewallRule -DisplayName 'WorkDaddy Web Panel 47832' -Direction Inbound -Protocol TCP -LocalPort 47832 -Action Allow -Profile Any -ErrorAction SilentlyContinue"
if %errorlevel% equ 0 (
  echo.
  echo Done. The web panel is now reachable from other devices.
) else (
  echo.
  echo Failed to add rule. Check Windows Defender Firewall settings.
)
echo.
pause
