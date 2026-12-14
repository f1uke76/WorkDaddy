@echo off
chcp 65001 >nul
title WorkDaddy Web Panel - allow TCP 47833 (control-bridge)

net session >nul 2>&1
if %errorlevel% neq 0 (
  echo Requesting administrator privileges...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

echo.
echo WorkDaddy now uses a separate control-bridge on TCP 47833.
echo The daemon stays on 127.0.0.1:47832 and is NOT exposed to LAN.
echo.
echo Adding inbound firewall rule for TCP 47833 ...
powershell -NoProfile -Command "New-NetFirewallRule -DisplayName 'WorkDaddy Control Bridge 47833' -Direction Inbound -Protocol TCP -LocalPort 47833 -Action Allow -Profile Any -ErrorAction SilentlyContinue"
echo.
echo Optional: remove the old 47832 rule with:
echo   Remove-NetFirewallRule -DisplayName 'WorkDaddy Web Panel 47832'
echo.
echo Done. Phone / LAN can open  http://^<this-PC-IP^>:47833/m/
echo.
pause
