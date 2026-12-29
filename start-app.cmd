@echo off
rem Double-click to run the app (web + worker) in its own window, independent of the Claude app.
rem Uses Node 22 (see scripts\find-node22.cmd). Close this window (or press Ctrl+C) to stop the app.
chcp 65001 >nul
title Content Platform
cd /d "%~dp0"

rem Already running? Then just open it (a second copy would start on another port with a second worker).
netstat -ano | findstr /r /c:"127\.0\.0\.1:3000 .*LISTENING" >nul
if not errorlevel 1 (
  echo App đang chạy rồi: http://localhost:3000
  start "" http://localhost:3000
  timeout /t 5 >nul
  exit /b 0
)

call "%~dp0scripts\find-node22.cmd"
if errorlevel 1 (
  pause
  exit /b 1
)

echo Content Platform
echo Node:
node --version
echo Đang khởi động... trình duyệt sẽ mở http://localhost:3000 sau khoảng 40 giây.
echo Giữ cửa sổ này mở để app và lịch đăng bài chạy. Đóng cửa sổ (hoặc Ctrl+C) để dừng.
echo.
start "" /min cmd /c "timeout /t 40 >nul & start "" http://localhost:3000"
call npm run dev
echo.
echo App đã dừng.
pause
