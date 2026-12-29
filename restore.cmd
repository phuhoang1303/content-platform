@echo off
rem Emergency restore of a backup while the app is stopped (when the app does not open).
rem Normal restores: Cai dat > Sao luu inside the app.
chcp 65001 >nul
title Khoi phuc du lieu
cd /d "%~dp0"
call "%~dp0scripts\find-node22.cmd"
if errorlevel 1 (
  pause
  exit /b 1
)
call npx tsx --env-file-if-exists=.env.local scripts/restore.ts
echo.
pause
