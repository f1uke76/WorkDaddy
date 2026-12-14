@echo off
chcp 65001 >nul
title WorkDaddy - start service stack
setlocal
set "BASE=%~dp0"
set "BASE=%BASE:~0,-1%"

echo ============================================================
echo  WorkDaddy 服务栈启动
echo ============================================================
echo  daemon   127.0.0.1:47832   ^(上游原版, 不对外开放^)
echo  bridge   0.0.0.0:47833     ^(旁路控制, 鉴权+转发^)
echo  relay    GitHub Issues 中转
echo ------------------------------------------------------------

if not exist "%BASE%\scripts\runtime\node\node.exe" (
  echo [ERROR] 缺少内置 node: %BASE%\scripts\runtime\node\node.exe
  pause
  exit /b 1
)

start "" "%SystemRoot%\System32\wscript.exe" "%BASE%\stack-start.vbs"
echo 已提交启动，等待服务就绪 ...
echo.

rem 最多等 25 秒，期间轮询两个端口
set /a tries=0
:wait
set /a tries+=1
call :probe >nul 2>&1
if %errorlevel%==3 goto ready
if %tries% geq 25 goto timeout
ping -n 2 127.0.0.1 >nul
goto wait

:ready
echo [OK] daemon 47832 / bridge 47833 均已在监听
goto report

:timeout
echo [WARN] 25 秒内未全部就绪，最近状态：

:report
echo.
call :probe
echo.
echo 本机面板 : http://127.0.0.1:47833/m/
echo 手机面板 : http://^<本机IP^>:47833/m/
echo 日志     : %APPDATA%\WorkDaddy\stack-supervisor.log
echo          %APPDATA%\WorkDaddy\control-bridge.log
echo.
pause
exit /b 0

:probe
set "D=down"
set "B=down"
curl -s -o nul -m 2 "http://127.0.0.1:47832/" && set "D=up"
curl -s -o nul -m 2 "http://127.0.0.1:47833/bridge/health" && set "B=up"
echo   daemon 47832 : %D%
echo   bridge 47833 : %B%
if "%D%%B%"=="upup" exit /b 3
exit /b 0
