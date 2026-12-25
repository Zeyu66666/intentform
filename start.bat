@echo off
chcp 65001 >nul
setlocal
title 意卷 IntentForm 一键启动

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [启动失败] 未检测到 Node.js。
  echo 请先安装 Node.js 24 LTS 后重新双击运行：https://nodejs.org/
  echo.
  pause
  exit /b 1
)

node "%~dp0scripts\start.mjs" %*
set "EXIT_CODE=%ERRORLEVEL%"

if not "%EXIT_CODE%"=="0" (
  echo.
  echo 服务未能正常启动，请参考上方提示排查后重试。
  pause
)
exit /b %EXIT_CODE%
